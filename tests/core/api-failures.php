<?php

declare(strict_types=1);

use Apollo\Platform\Interfaces\ApiFailureBoundary;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Contracts\Http\Kernel as HttpKernel;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Response;

$app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
$app->make(ConsoleKernel::class)->bootstrap();

function check(bool $condition, string $message): void
{
    if (! $condition) {
        throw new RuntimeException($message);
    }
}

$boundary = new ApiFailureBoundary;
$request = Request::create('/api/apollo/v1/session');
$success = new JsonResponse(['data' => ['authenticated' => false, 'csrf_token' => 'synthetic']]);
check($boundary->handle($request, fn () => $success) === $success, 'Successful responses remain unchanged');
$upstream = new JsonResponse(['message' => 'Synthetic upstream response'], 422);
check($boundary->handle(Request::create('/api/apollo/v10/session'), fn () => $upstream) === $upstream, 'Other API versions remain unchanged');
check($boundary->handle(Request::create('/admin'), fn () => $upstream) === $upstream, 'Upstream UI remains unchanged');

foreach ([null, 'text/html', '*/*', 'application/json'] as $accept) {
    $input = Request::create('/api/apollo/v1/identity', server: $accept === null ? [] : ['HTTP_ACCEPT' => $accept]);
    $boundary->handle($input, function (Request $request) use ($success) {
        check($request->expectsJson(), 'Apollo JSON negotiation must precede framework authentication');

        return $success;
    });
}
foreach (['/admin', '/api/apollo/v10/session'] as $path) {
    $input = Request::create($path, server: ['HTTP_ACCEPT' => 'text/html']);
    $boundary->handle($input, function (Request $request) use ($success) {
        check(! $request->expectsJson() && $request->header('Accept') === 'text/html', 'Non-Apollo negotiation remains unchanged');

        return $success;
    });
}

foreach ([400 => 'bad_request', 401 => 'unauthenticated', 403 => 'access_denied', 404 => 'not_found',
    405       => 'method_not_allowed', 409 => 'conflict', 419 => 'csrf_mismatch', 422 => 'validation_failed',
    429       => 'too_many_attempts', 500 => 'server_error', 503 => 'service_unavailable'] as $status => $code) {
    foreach ([new Response('Synthetic private diagnostic', $status),
        new JsonResponse(['message' => 'Synthetic private diagnostic', 'errors' => ['password' => ['Synthetic private diagnostic']],
            'error'                 => ['code' => 'synthetic_private_diagnostic'], 'exception' => 'Synthetic private diagnostic'], $status)] as $original) {
        $original->headers->set('Retry-After', '300');
        $original->headers->set('Allow', 'GET, HEAD');
        $original->headers->set('Content-Length', '999');
        $cookie = Cookie::create('apollo_session', 'synthetic-encrypted-cookie')->withHttpOnly(true)->withSameSite('lax');
        $original->headers->setCookie($cookie);
        $failure = $boundary->handle($request, fn () => $original);
        $body = json_decode($failure->getContent(), true, flags: JSON_THROW_ON_ERROR);
        check($failure->getStatusCode() === $status, 'Failure status is preserved');
        check(array_keys($body) === ['error'] && array_keys($body['error']) === ['code', 'message'], 'Only the public error envelope is exposed');
        check($body['error']['code'] === $code && is_string($body['error']['message']) && $body['error']['message'] !== '', 'Status has a stable code and message');
        check(! str_contains($failure->getContent(), 'Synthetic private diagnostic'), 'Private diagnostics are redacted');
        check($failure->headers->get('Retry-After') === '300' && $failure->headers->get('Allow') === 'GET, HEAD', 'Protocol headers survive normalization');
        check(! $failure->headers->has('Content-Length'), 'Stale content length is discarded');
        check($failure->headers->getCookies() === [$cookie], 'Encrypted cookies and attributes are preserved');
        check($failure->headers->get('Cache-Control') === 'no-store, private', 'Failures are never cached');
        check($failure->headers->get('X-Content-Type-Options') === 'nosniff', 'Failures retain security headers');
    }
}
$known = $boundary->handle($request, fn () => new JsonResponse(['error' => ['code' => 'mfa_required', 'message' => 'Synthetic private diagnostic']], 422));
check($known->getData(true)['error']['code'] === 'mfa_required', 'Existing public machine codes are preserved');
check(! str_contains($known->getContent(), 'Synthetic private diagnostic'), 'Existing raw messages are not forwarded');
$head = $boundary->handle(Request::create('/api/apollo/v1/session', 'HEAD'), fn () => new Response('Synthetic private diagnostic', 500));
check($head->getStatusCode() === 500 && $head->getContent() === '', 'HEAD failures remain bodyless');

// Exercise the registered outer middleware through Laravel itself, not just a
// direct call. Neither unmatched route nor unsupported method needs a database.
$kernel = $app->make(HttpKernel::class);
foreach ([['GET', '/api/apollo/v1/missing', 404, 'not_found'], ['DELETE', '/api/apollo/v1/session', 405, 'method_not_allowed']] as [$method, $path, $status, $code]) {
    $input = Request::create($path, $method, server: ['HTTP_ACCEPT' => 'text/html']);
    $failure = $kernel->handle($input);
    $kernel->terminate($input, $failure);
    check($failure->getStatusCode() === $status, 'Laravel routing failure retains status');
    check(json_decode($failure->getContent(), true, flags: JSON_THROW_ON_ERROR)['error']['code'] === $code, 'Registered boundary normalizes framework HTML failures');
    if ($status === 405) {
        check(str_contains((string) $failure->headers->get('Allow'), 'GET'), 'Laravel method failure preserves Allow');
    }
}
echo "Apollo API failure envelope controls verified\n";
