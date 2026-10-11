<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use Illuminate\Http\JsonResponse;
use Symfony\Component\HttpFoundation\Response;

final class RuntimeFailureResponse
{
    public static function sanitize(Response $response): JsonResponse
    {
        $status = $response->getStatusCode();
        $code = $status === 503 ? 'service_unavailable' : 'server_error';
        $message = $status === 503 ? 'El servicio no está disponible temporalmente.' : 'No fue posible completar la solicitud.';
        $failure = new JsonResponse(['error' => ['code' => $code, 'message' => $message]], $status);
        $trace = $response->headers->get('X-Apollo-Trace');
        // Correlation is useful, but an arbitrary response header is not a
        // trusted vehicle for exception text, caller IDs or personal data.
        if (is_string($trace) && preg_match('/\A[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\z/', $trace)) {
            $failure->headers->set('X-Apollo-Trace', $trace);
        }

        return $failure;
    }
}
