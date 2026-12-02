<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Application\UserOnboarding;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\AdditionalPackage;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\UserInvitation;
use Apollo\Identity\Domain\WorkProfile;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;

final readonly class UserOnboardingController
{
    public function __construct(private UserOnboarding $onboarding) {}

    public function invite(Request $request): JsonResponse
    {
        return $this->inviteProfile($request, false);
    }

    public function inviteSupport(Request $request): JsonResponse
    {
        return $this->inviteProfile($request, true);
    }

    private function inviteProfile(Request $request, bool $technical): JsonResponse
    {
        $allowed = ['operation_id', 'name', 'email', 'profile', 'reason', 'branch_id', 'ends_at', 'additional_package'];
        if ($technical) {
            $allowed[] = 'support_ticket';
        }
        if ($request->query() !== [] || array_diff(array_keys($request->all()), $allowed) !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }
        $uuid = '/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D';
        $input = $request->validate([
            'operation_id'   => ['required', 'string', 'regex:'.$uuid], 'name' => ['required', 'string', 'max:255'],
            'email'          => ['required', 'string', 'email:rfc', 'max:254'],
            'profile'        => ['required', Rule::in(array_map(fn (WorkProfile $profile): string => $profile->value,
                array_filter(WorkProfile::cases(), fn (WorkProfile $profile): bool => ($profile === WorkProfile::TechnicalSupport) === $technical)))],
            'reason'         => ['required', 'string', 'max:500'],
            'support_ticket' => ['required_if:profile,technical-support', 'nullable', 'string', 'regex:/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,119}$/D'],
            'branch_id'      => ['nullable', 'string', 'regex:/^[a-z0-9][a-z0-9-]{2,63}$/D'],
            'ends_at'        => ['nullable', 'date_format:Y-m-d\TH:i:sP'], 'additional_package' => ['nullable', Rule::enum(AdditionalPackage::class)],
        ]);
        try {
            $operatorId = config('apollo.operator_id');
            $actorId = $request->header('X-Apollo-Membership');
            if (! is_string($operatorId) || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
                ! is_string($actorId) || ! preg_match($uuid, $actorId)) {
                throw new AccessDenied;
            }
            $invitation = new UserInvitation($input['operation_id'], trim($input['name']), strtolower(trim($input['email'])),
                WorkProfile::from($input['profile']), trim($input['reason']), $input['branch_id'] ?? null,
                empty($input['ends_at']) ? null : (new DateTimeImmutable($input['ends_at']))->setTimezone(new DateTimeZone('UTC')),
                empty($input['additional_package']) ? null : AdditionalPackage::from($input['additional_package']),
                $input['support_ticket'] ?? null);
            $result = $this->onboarding->invite((int) $request->user('web')->getAuthIdentifier(), $operatorId, $actorId, $invitation);

            return response()->json(['data' => $result])->header('Cache-Control', 'no-store');
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (MembershipConflict) {
            return response()->json(['error' => ['code' => 'identity_conflict']], 409);
        } catch (InvalidArgumentException) {
            return response()->json(['error' => ['code' => 'invalid_invitation']], 422);
        }
    }
}
