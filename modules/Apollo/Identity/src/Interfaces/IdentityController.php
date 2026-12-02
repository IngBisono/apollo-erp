<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\ResourceScope;
use Apollo\Identity\Domain\WorkProfile;
use DateTimeImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class IdentityController
{
    public function __construct(private IdentityAccess $access) {}

    public function show(Request $request): JsonResponse
    {
        return $this->showProfile($request, false);
    }

    public function showSupport(Request $request): JsonResponse
    {
        return $this->showProfile($request, true);
    }

    private function showProfile(Request $request, bool $technical): JsonResponse
    {
        return $this->respond(function () use ($request, $technical): array {
            $operatorId = $this->operatorId();
            $userId = (int) $request->user('web')->getAuthIdentifier();
            $memberships = $this->access->memberships($userId, $operatorId, new DateTimeImmutable);
            $memberships = array_values(array_filter($memberships,
                fn (Membership $membership): bool => ($membership->profile === WorkProfile::TechnicalSupport) === $technical));
            if ($memberships === []) {
                throw new AccessDenied;
            }

            return ['user_id' => $userId, 'operator_id' => $operatorId,
                'memberships' => array_map(function (Membership $membership) use ($technical): array {
                    $projection = $this->projection($membership);

                    return $technical ? [...$projection, 'support_ticket' => $membership->supportTicket, 'ends_at' => $membership->endsAt?->format('c')] : $projection;
                }, $memberships)];
        });
    }

    public function context(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $membership = $this->access->select((int) $request->user('web')->getAuthIdentifier(),
                $this->operatorId(), $this->membershipId($request), new DateTimeImmutable);
            if ($membership->profile === WorkProfile::TechnicalSupport) {
                throw new AccessDenied;
            }

            return $this->projection($membership);
        });
    }

    public function area(Request $request, string $area): JsonResponse
    {
        $capability = match ($area) {
            'reservations'   => Capability::ReservationsView,
            'operations'     => Capability::OperationsView,
            'sales'          => Capability::SalesView,
            'finance'        => Capability::FinanceView,
            'administration' => Capability::AdministrationView,
            default          => null,
        };
        if ($capability === null) {
            return $this->error(404, 'not_found', 'Recurso no encontrado.');
        }

        return $this->respond(function () use ($request, $area, $capability): array {
            $operatorId = $this->operatorId();
            $userId = (int) $request->user('web')->getAuthIdentifier();
            $membership = $this->access->select($userId, $operatorId, $this->membershipId($request), new DateTimeImmutable);
            $this->access->authorize($userId, $operatorId, $membership->id, $capability,
                new ResourceScope($operatorId, $membership->branchId, $membership->userId), new DateTimeImmutable);

            // This is an authorized navigation projection, not a business module or record query.
            return ['area' => $area, 'membership_id' => $membership->id,
                'scope'    => $this->scope($membership)];
        });
    }

    private function operatorId(): string
    {
        $value = config('apollo.operator_id');
        if (! is_string($value) || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $value)) {
            throw new AccessDenied;
        }

        return $value;
    }

    private function membershipId(Request $request): string
    {
        $value = $request->header('X-Apollo-Membership');
        if (! is_string($value) || ! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $value)) {
            throw new AccessDenied;
        }

        return $value;
    }

    private function projection(Membership $membership): array
    {
        return ['id'       => $membership->id, 'profile' => $membership->profile->value,
            'label'        => $membership->profile->label(), 'package_version' => $membership->packageVersion,
            'revision'     => $membership->revision, 'additional_package' => $membership->additionalPackage?->value,
            'capabilities' => array_map(fn (Capability $capability): string => $capability->value,
                array_values(array_filter($membership->capabilities(), fn (Capability $capability): bool => $membership->profile === WorkProfile::TechnicalSupport || $capability !== Capability::TechnicalDiagnosticsView))),
            'scope' => $this->scope($membership)];
    }

    private function scope(Membership $membership): array
    {
        return ['operator_id'  => $membership->operatorId, 'branch_id' => $membership->branchId,
            'assigned_user_id' => $membership->profile->value === 'sales' ? $membership->userId : null];
    }

    private function respond(callable $operation): JsonResponse
    {
        try {
            return response()->json(['data' => $operation()])->header('Cache-Control', 'no-store');
        } catch (AccessDenied) {
            return $this->error(403, 'access_denied', 'Acceso no autorizado.');
        }
    }

    private function error(int $status, string $code, string $message): JsonResponse
    {
        return response()->json(['error' => ['code' => $code, 'message' => $message]], $status)
            ->header('Cache-Control', 'no-store');
    }
}
