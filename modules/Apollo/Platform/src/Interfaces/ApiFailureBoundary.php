<?php

declare(strict_types=1);

namespace Apollo\Platform\Interfaces;

use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class ApiFailureBoundary
{
    private const MESSAGES = [
        'bad_request'                   => 'Solicitud no válida.',
        'unauthenticated'               => 'Inicia sesión para continuar.',
        'access_denied'                 => 'Acceso no autorizado.',
        'not_found'                     => 'Recurso no encontrado.',
        'method_not_allowed'            => 'Método no admitido.',
        'conflict'                      => 'La solicitud entra en conflicto con el estado actual.',
        'catalog_duplicate'             => 'Ya existe un registro de catálogo con ese nombre o código.',
        'party_duplicate'               => 'Ya existe un tercero con ese nombre o identificación fiscal.',
        'rate_overlap'                  => 'Ya existe una tarifa activa que coincide durante esa vigencia.',
        'rate_changed'                  => 'La tarifa seleccionada cambió o ya no está disponible.',
        'rate_available'                => 'Existe al menos una tarifa autorizada para esta ruta.',
        'rate_selection_required'       => 'Debes seleccionar o confirmar de nuevo la tarifa tras los cambios.',
        'supplier_rate_reason_required' => 'No hay tarifa acordada. Indica el motivo para asignar este proveedor.',
        'excursion_unavailable'         => 'La excursión no está disponible para la fecha y las cantidades solicitadas.',
        'service_in_progress'           => 'El servicio operativo ya está en curso o completado y no admite esos cambios.',
        'reservation_cancelled'         => 'La reserva está cancelada y ya no admite cambios.',
        'invalid_status_change'         => 'La acción no es válida para la vigencia actual de la reserva.',
        'reschedule_required'           => 'Cambia la fecha, la hora, la ruta, la excursión o el turno antes de reactivar la reserva.',
        'service_date_past'             => 'Ninguna fecha de servicio puede quedar en el pasado al reactivar la reserva.',
        'invalid_restore_source'        => 'La versión elegida no se puede restaurar: debe ser una revisión anterior de esta reservación.',
        'voucher_unavailable'           => 'La reserva no está vigente y no tiene un voucher válido.',
        'invalid_transition'            => 'La acción operativa no es válida para el estado actual de la misión.',
        'resource_inactive'             => 'El chofer o el vehículo está inactivo.',
        'resource_unavailable'          => 'El chofer o el vehículo no está disponible a la hora del servicio.',
        'license_expired'               => 'La licencia del chofer está vencida en la fecha del servicio.',
        'capacity_exceeded'             => 'Los pasajeros superan la capacidad del vehículo.',
        'resource_overlap'              => 'El chofer o el vehículo tiene otro servicio cercano. Para continuar, acepta el solape e indica un motivo.',
        'route_not_linkable'            => 'La ruta no admite el enlace: su servicio ya está asignado, iniciado, retirado o enlazado.',
        'route_date_mismatch'           => 'La ruta y el servicio no previsto deben tener la misma fecha.',
        'rate_missing'                  => 'Ese día no tiene una tasa de cambio aprobada.',
        'period_not_open'               => 'El mes contable de esa fecha no está abierto.',
        'cash_day_closed'               => 'La caja ya está cerrada en esa fecha.',
        'cash_insufficient'             => 'La caja no tenía ese importe en esa fecha.',
        'not_reconciled'                => 'Queda una diferencia sin explicar entre el extracto y el libro.',
        'invoice_number_repeated'       => 'Ese proveedor ya tiene registrada una factura con ese número.',
        'expense_receipt_repeated'      => 'Ya existe un gasto vigente con ese comercio y número de comprobante.',
        'service_invoiced'              => 'Uno de los servicios ya está en otra factura del proveedor.',
        'service_changed'               => 'Uno de los servicios cambió desde que se consultó. Actualiza la lista.',
        'export_too_large'              => 'Hay demasiadas líneas para exportar de una vez. Elige un rango de fechas menor.',

        'csrf_mismatch'           => 'La sesión de seguridad venció. Actualiza e intenta de nuevo.',
        'validation_failed'       => 'Revisa los datos de la solicitud.',
        'too_many_attempts'       => 'Demasiados intentos. Espera antes de intentar de nuevo.',
        'server_error'            => 'No fue posible completar la solicitud.',
        'service_unavailable'     => 'El servicio no está disponible temporalmente.',
        'already_authenticated'   => 'Ya existe una sesión autenticada.',
        'origin_denied'           => 'Origen de la solicitud no autorizado.',
        'invalid_credentials'     => 'Las credenciales no son válidas.',
        'mfa_required'            => 'Se requiere un código de autenticación válido.',
        'mfa_enrollment_required' => 'Debes configurar la autenticación de dos factores.',
        'enrollment_invalid'      => 'La configuración de autenticación venció o no es válida.',
        'invalid_code'            => 'El código de autenticación no es válido.',
        'membership_conflict'     => 'La membresía cambió. Actualiza antes de continuar.',
        'invalid_membership'      => 'Los datos de la membresía no son válidos.',
        'identity_conflict'       => 'No fue posible crear la identidad con esos datos.',
        'invalid_invitation'      => 'Los datos de la invitación no son válidos.',
        'reset_invalid'           => 'La solicitud de recuperación venció o no es válida.',
    ];

    public function handle(Request $request, Closure $next): Response
    {
        $apollo = $request->is('api/apollo/v1/*');
        if ($apollo) {
            // v1 publishes JSON only. Negotiate before auth/web middleware can
            // resolve an upstream HTML login route absent from the dedicated API.
            $request->headers->set('Accept', 'application/json');
        }
        $response = $next($request);
        if (! $apollo || $response->getStatusCode() < 400) {
            return $response;
        }

        $status = $response->getStatusCode();
        $fallback = match ($status) {
            400 => 'bad_request', 401 => 'unauthenticated', 403 => 'access_denied',
            404 => 'not_found', 405 => 'method_not_allowed', 409 => 'conflict',
            419 => 'csrf_mismatch', 422 => 'validation_failed', 429 => 'too_many_attempts',
            503 => 'service_unavailable', default => 'server_error',
        };
        $body = $response instanceof JsonResponse ? $response->getData(true) : null;
        $error = is_array($body) && is_array($body['error'] ?? null) ? $body['error'] : [];
        $candidate = $error['code'] ?? null;
        // Public codes are allowlisted. Never forward exception text, validation
        // values, unknown codes or debug fields, even when APP_DEBUG is enabled.
        $code = $status < 500 && is_string($candidate) && isset(self::MESSAGES[$candidate]) ? $candidate : $fallback;
        $publicError = ['code' => $code, 'message' => self::MESSAGES[$code]];
        if ($status === 422 && $code === 'validation_failed'
            && $request->is('api/apollo/v1/reservations', 'api/apollo/v1/reservations/*')
            && in_array($error['field'] ?? null, ['type', 'email', 'excursion', 'excursion.shift_id', 'excursion.lodging_id', 'excursion.supplier_id', 'excursion.rate.units'], true)) {
            $publicError['field'] = $error['field'];
        }
        if ($status === 422 && $code === 'validation_failed' && $request->is('api/apollo/v1/reservations/voucher-settings')
            && is_string($error['field'] ?? null)
            && preg_match('/^(?:logo|instructions\.(?:transfer|excursion)|company\.(?:trade_name|legal_name|tax_id|address|phone|email|website))$/D', $error['field']) === 1) {
            $publicError['field'] = $error['field'];
        }
        if ($status === 403 && $candidate === 'shared_partner_change_denied' &&
            $request->is('api/apollo/v1/parties/suppliers', 'api/apollo/v1/parties/suppliers/*')) {
            $publicError['message'] = 'Solo Configuración puede cambiar los datos compartidos de este proveedor. Puedes guardar los servicios sin modificar esos datos.';
        }
        $showsExistingId = ($code === 'catalog_duplicate' && $request->is('api/apollo/v1/catalog/*'))
            || ($code === 'rate_overlap' && $request->is('api/apollo/v1/rates/*'));
        if ($status === 409 && $showsExistingId &&
            is_string($error['existing_id'] ?? null) && preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $error['existing_id'])) {
            $publicError['existing_id'] = $error['existing_id'];
        }
        if ($status === 409 && $code === 'party_duplicate' && $request->is('api/apollo/v1/parties/*') &&
            is_int($error['existing_partner_id'] ?? null) && $error['existing_partner_id'] > 0) {
            $publicError['existing_partner_id'] = $error['existing_partner_id'];
        }
        $failure = new JsonResponse(['error' => $publicError], $status);
        foreach (['Retry-After', 'Allow', 'WWW-Authenticate'] as $header) {
            if ($response->headers->has($header)) {
                $failure->headers->set($header, $response->headers->all($header));
            }
        }
        foreach ($response->headers->getCookies() as $cookie) {
            $failure->headers->setCookie($cookie);
        }
        $failure->headers->set('Cache-Control', 'no-store, private');
        $failure->headers->set('X-Content-Type-Options', 'nosniff');
        $failure->headers->set('Referrer-Policy', 'no-referrer');
        $failure->headers->set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");

        return $failure->prepare($request);
    }
}
