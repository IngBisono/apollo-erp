<?php

declare(strict_types=1);

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;

// Disposable HTTP test entry point. Never serve upstream UI, files or production.
if (PHP_SAPI !== 'cli-server' || getenv('APP_ENV') !== 'testing' || getenv('APOLLO_AUTH_TEST_ENABLED') !== '1') {
    http_response_code(404);
    exit;
}
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$catalog = is_string($path) && preg_match('~^/api/apollo/v1/catalog/(?:zones|places)(?:/[a-f0-9-]{36}(?:/history)?)?/?$~D', $path);
$excursions = is_string($path) && preg_match('~^/api/apollo/v1/excursions(?:/[a-f0-9-]{36}(?:/(?:history|availability|pickup|pickups(?:/[a-f0-9-]{36}(?:/history)?)?))?)?/?$~D', $path);
$parties = is_string($path) && preg_match('~^/api/apollo/v1/parties/(?:agencies/[a-f0-9-]{36}/contacts|agencies|suppliers)(?:/[a-f0-9-]{36}(?:/history)?)?/?$~D', $path);
$rates = is_string($path) && preg_match('~^/api/apollo/v1/rates/(?:supplier-)?(?:transfers|excursions)(?:/(?:options|[a-f0-9-]{36}(?:/history)?))?/?$~D', $path);
$reservations = is_string($path) && preg_match('~^/api/apollo/v1/reservations(?:/(?:representatives|voucher-settings(?:/history)?|calendar(?:/[0-9]{4}-[0-9]{2}-[0-9]{2})?|[a-f0-9-]{36}(?:/(?:history|voucher(?:/issues(?:/[a-f0-9-]{36}/pdf)?)?|operational-status|suspend|reactivate|cancel|restore))?))?/?$~D', $path);
$operations = is_string($path) && preg_match('~^/api/apollo/v1/operations/(?:services(?:/[a-f0-9-]{36}(?:/(?:events|costs|cost-options))?)?|service-costs|suppliers|(?:drivers|vehicles)(?:/[a-f0-9-]{36}(?:/history)?)?|unplanned-services(?:/[a-f0-9-]{36}/regularization(?:-events)?)?|missions/[a-f0-9-]{36}/(?:resources|assignment|transitions|route-review|no-show))/?$~D', $path);
$finance = is_string($path) && preg_match('~^/api/apollo/v1/finance/(?:exchange-rates(?:/[a-f0-9-]{36}(?:/(?:history|approval))?)?|entries(?:/export|/[a-f0-9-]{36})?|trial-balance|income-statement|balance-sheet|cash-flow|periods(?:/[a-f0-9-]{36}/(?:history|closure|reopening))?|approvals(?:/[a-f0-9-]{36}/decision)?|billable-services|invoices(?:/(?:preview|exceptions|[a-f0-9-]{36}(?:/pdf)?))?|credit-notes(?:/[a-f0-9-]{36}(?:/pdf)?)?|receipt-branches|direct-sales|reservations|receipts(?:/[a-f0-9-]{36}(?:/(?:reversal|applications|pdf))?)?|(?:receipt|supplier)-applications(?:/[a-f0-9-]{36}/release)?|invoice-balances|customer-statement|receivables-aging|payment-terms(?:/history)?|deposits(?:/[a-f0-9-]{36}(?:/reversal)?)?|expenses(?:/[a-f0-9-]{36}(?:/void)?)?|cash-closings(?:/[a-f0-9-]{36}(?:/(?:difference|reopening))?)?|treasury-(?:boxes|movements)|supplier-payments(?:/(?:pending-cash|[a-f0-9-]{36}(?:/(?:reversal|applications))?))?|approvals/[a-f0-9-]{36}/supplier-applications|payable-services|supplier-invoices(?:/(?:exceptions|[a-f0-9-]{36}(?:/void)?))?|supplier-invoice-balances|payables-aging|supplier-statement|bank-reconciliations(?:/[a-f0-9-]{36}(?:/(?:movements|closure|discard|reopening))?)?)/?$~D', $path);
if (! $catalog && ! $excursions && ! $parties && ! $rates && ! $reservations && ! $operations && ! $finance && (! is_string($path) || ! preg_match('~^/api/apollo/v1/(?:session(?:/(?:login|logout|revoke-others|mfa/(?:enroll|confirm|recovery/(?:start|confirm))|password/(?:request|reset)))?|identity(?:/(?:context|areas/[a-z]+|security-events|users/(?:invite|[0-9]+/mfa-recovery)|mfa-recovery/authorizations|memberships(?:/[a-f0-9-]{36}(?:/history)?)?|support(?:/(?:users/invite|memberships(?:/[a-f0-9-]{36}(?:/history)?)?))?))?)/?$~D', $path))) {
    http_response_code(404);
    exit;
}
// The authorization contract bounds decoded fields. JSON escaping can use six
// bytes per reason byte and two per reference byte, plus the command envelope.
// Invoices and credit notes take lists of chosen services, up to the limit of their controllers.
$serviceLists = $finance && preg_match('~/finance/(?:invoices(?:/preview)?|credit-notes|supplier-payments|payment-terms)/?$~D', $path);
$bodyLimit = rtrim((string) $path, '/') === '/api/apollo/v1/reservations/voucher-settings' ? 6800000 : ($reservations || $excursions ? 131072 : ($serviceLists ? 100000 : ($operations ? 65536 : ($catalog || rtrim($path, '/') === '/api/apollo/v1/identity/mfa-recovery/authorizations' ? 16384 : 4096))));
if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $bodyLimit) {
    http_response_code(413);
    exit;
}
try {
    $app = require __DIR__.'/bootstrap.php';
    // The built-in PHP server does not always expose process variables in $_SERVER.
    $storage = getenv('LARAVEL_STORAGE_PATH', true);
    if ($storage !== false) {
        $app->useStoragePath($storage);
    }
    $kernel = $app->make(Kernel::class);
    $request = Request::capture();
    $dispatchMembership = getenv('APOLLO_PARTIES_TEST_DISPATCH_MEMBERSHIP', true);
    if ($parties && $dispatchMembership !== false && $request->headers->all('X-Apollo-Membership') === [$dispatchMembership]) {
        // Keep session authorization and restrict this synthetic actor to one capability.
        $app->extend(OperatorAccess::class, static fn (OperatorAccess $access): OperatorAccess => new class($access) implements OperatorAccess
        {
            public function __construct(private readonly OperatorAccess $access) {}

            public function authorizeAny(array $capabilities): AuthorizedActor
            {
                if (! in_array('operations.dispatch', $capabilities, true)) {
                    throw new AccessDenied;
                }

                $actor = $this->access->authorizeAny(['operations.dispatch']);

                return new AuthorizedActor($actor->userId, $actor->membershipId, $actor->operatorId, $actor->branchId, ['operations.dispatch']);
            }
        });
    }
    if ($operations) {
        $app->extend(OperatorAccess::class, static fn (OperatorAccess $access): OperatorAccess => new class($access) implements OperatorAccess
        {
            public function __construct(private readonly OperatorAccess $access) {}

            public function authorizeAny(array $capabilities): AuthorizedActor
            {
                $actor = $this->access->authorizeAny($capabilities);
                if (! str_starts_with($actor->membershipId, '00000000-')) {
                    return $actor;
                }
                if (! in_array('operations.view', $capabilities, true)) {
                    throw new AccessDenied;
                }

                return new AuthorizedActor($actor->userId, $actor->membershipId, $actor->operatorId, $actor->branchId, ['operations.view']);
            }
        });
    }
    $response = $kernel->handle($request);
    $response->send();
    $kernel->terminate($request, $response);
} catch (Throwable $error) {
    error_log('Apollo session test bootstrap failed: '.$error::class);
    http_response_code(503);
    header('Content-Type: application/json');
    echo '{"error":{"code":"unavailable"}}';
}
