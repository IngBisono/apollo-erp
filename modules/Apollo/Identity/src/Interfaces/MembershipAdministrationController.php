<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Application\MembershipAdministration;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\AdditionalPackage;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\MembershipChange;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\WorkProfile;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;

final readonly class MembershipAdministrationController
{
    public function __construct(private MembershipAdministration $administration) {}

    public function create(Request $request): JsonResponse
    {
        return $this->change($request, null);
    }

    public function revise(Request $request, string $membership): JsonResponse
    {
        return $this->change($request, $membership);
    }

    public function createSupport(Request $request): JsonResponse
    {
        return $this->change($request, null, true);
    }

    public function reviseSupport(Request $request, string $membership): JsonResponse
    {
        return $this->change($request, $membership, true);
    }

    private function change(Request $request, ?string $membershipId, bool $technical = false): JsonResponse
    {
        $allowed = ['operation_id', 'user_id', 'profile', 'package_version', 'additional_package', 'branch_id',
            'active', 'starts_at', 'ends_at', 'expected_revision', 'reason'];
        if ($technical) {
            $allowed[] = 'support_ticket';
        }
        if (array_diff(array_keys($request->all()), $allowed) !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }
        $uuid = 'regex:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D';
        $input = $request->validate([
            'operation_id'       => ['required', 'string', $uuid], 'user_id' => ['required', 'integer', 'min:1'],
            'profile'            => ['required', Rule::in(array_map(fn (WorkProfile $profile): string => $profile->value,
                array_filter(WorkProfile::cases(), fn (WorkProfile $profile): bool => ($profile === WorkProfile::TechnicalSupport) === $technical)))], 'package_version' => ['required', 'integer', 'in:1'],
            'additional_package' => ['nullable', Rule::enum(AdditionalPackage::class)],
            'branch_id'          => ['nullable', 'string', 'regex:/^[a-z0-9][a-z0-9-]{2,63}$/D'],
            'active'             => ['required', 'boolean'], 'starts_at' => ['required', 'date_format:Y-m-d\TH:i:sP'],
            'ends_at'            => ['nullable', 'date_format:Y-m-d\TH:i:sP', 'after:starts_at'],
            'expected_revision'  => ['required', 'integer', 'min:'.($membershipId === null ? '0' : '1'),
                'max:'.($membershipId === null ? '0' : '2147483646')],
            'reason'         => ['required', 'string', 'max:500'],
            'support_ticket' => ['required_if:profile,technical-support', 'nullable', 'string', 'regex:/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,119}$/D'],
        ]);
        try {
            $operatorId = config('apollo.operator_id');
            $actorMembership = $request->header('X-Apollo-Membership');
            if (! is_string($operatorId) || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
                ! is_string($actorMembership) || ! preg_match(substr($uuid, 6), $actorMembership) ||
                ($membershipId !== null && ! preg_match(substr($uuid, 6), $membershipId))) {
                throw new AccessDenied;
            }
            $revision = (int) $input['expected_revision'];
            $utc = new DateTimeZone('UTC');
            $desired = new Membership($membershipId ?? $input['operation_id'], (int) $input['user_id'], $operatorId,
                WorkProfile::from($input['profile']), (int) $input['package_version'], (bool) $input['active'],
                (new DateTimeImmutable($input['starts_at']))->setTimezone($utc),
                empty($input['ends_at']) ? null : (new DateTimeImmutable($input['ends_at']))->setTimezone($utc),
                $input['branch_id'] ?? null, empty($input['additional_package']) ? null : AdditionalPackage::from($input['additional_package']),
                $revision + 1, $input['support_ticket'] ?? null);
            $result = $this->administration->apply((int) $request->user('web')->getAuthIdentifier(), $operatorId, $actorMembership,
                new MembershipChange($input['operation_id'], $desired, $revision, trim($input['reason'])));

            return response()->json(['data' => $result]);
        } catch (MembershipConflict) {
            return response()->json(['error' => ['code' => 'membership_conflict']], 409);
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (InvalidArgumentException) {
            return response()->json(['error' => ['code' => 'invalid_membership']], 422);
        }
    }
}
