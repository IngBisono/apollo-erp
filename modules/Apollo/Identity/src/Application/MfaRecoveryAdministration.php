<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use Apollo\Identity\Domain\WorkProfile;
use DateTimeImmutable;
use DateTimeZone;
use SensitiveParameter;

final readonly class MfaRecoveryAdministration
{
    public function __construct(private IdentityAccess $access, private MfaRecoveryStore $store,
        private MfaRecoveryCredentials $credentials) {}

    /** @return array{user_id:int,revision:int,pending:bool} */
    public function status(int $actorUserId, string $operatorId, string $actorMembershipId, int $targetUserId): array
    {
        return $this->store->atomic($operatorId, [$actorUserId, $targetUserId], function () use ($actorUserId, $operatorId, $actorMembershipId, $targetUserId): array {
            $now = new DateTimeImmutable;
            $this->credentials->requireVerifiedApprover($actorUserId, $operatorId);
            $actor = $this->access->select($actorUserId, $operatorId, $actorMembershipId, $now);
            if ($actor->profile !== WorkProfile::Administrator || $actor->branchId !== null ||
                ! in_array(Capability::MembersManage, $actor->capabilities(), true) ||
                ! $this->store->exclusiveUser($targetUserId, $operatorId, $now)) {
                throw new AccessDenied;
            }
            $state = $this->store->state($targetUserId);

            return ['user_id' => $state->userId, 'revision' => $state->revision, 'pending' => $state->pending];
        });
    }

    /** The caller must disclose the token once, personally; never log this result.
     * @return array{user_id:int,revision:int,expires_at:string,authorization_token:?string,replayed:bool}
     */
    public function authorize(int $actorUserId, string $operatorId, string $actorMembershipId,
        MfaRecoveryAuthorization $authorization): array
    {
        return $this->store->atomic($operatorId, [$actorUserId, $authorization->targetUserId], function () use ($actorUserId, $operatorId, $actorMembershipId, $authorization): array {
            $now = new DateTimeImmutable;
            $this->credentials->requireVerifiedApprover($actorUserId, $operatorId);
            $actor = $this->access->select($actorUserId, $operatorId, $actorMembershipId, $now);
            $authorization->requireAllowed($actor, $operatorId, $now);
            $previous = $this->store->previous($authorization->operationId, $operatorId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $actorUserId ||
                    ! hash_equals($previous['fingerprint'], $authorization->fingerprint($operatorId))) {
                    throw new MembershipConflict;
                }
                $grant = $this->store->grant($previous['user_id'], $operatorId, $previous['revision']);
                if ($grant === null) {
                    throw new MembershipConflict;
                }

                return $this->receipt($grant, null, true);
            }
            // Reconciliation returns only this approver's committed receipt.
            // A changed target must still fail eligibility for every new write.
            if (! $this->store->exclusiveUser($authorization->targetUserId, $operatorId, $now)) {
                throw new AccessDenied;
            }
            $before = $this->store->state($authorization->targetUserId);
            // Reserve one more epoch for successful re-enrollment; never issue
            // an authorization whose pending state could not subsequently finish.
            if ($before->revision !== $authorization->expectedRevision || $before->revision >= 2147483646) {
                throw new MembershipConflict;
            }
            $state = $before->begin();
            $token = bin2hex(random_bytes(32));
            $grant = MfaRecoveryGrant::issue($state->userId, $operatorId, $state->revision, $token, $now);
            $this->credentials->revoke($state->userId);
            $this->store->saveState($state, $before->revision);
            $this->store->saveGrant($grant, $authorization, $actorUserId, $actorMembershipId);

            return $this->receipt($grant, $token, false);
        });
    }

    /** @return array{user_id:int,revision:int,expires_at:string,authorization_token:?string,replayed:bool} */
    private function receipt(MfaRecoveryGrant $grant, #[SensitiveParameter] ?string $token, bool $replayed): array
    {
        return ['user_id'         => $grant->targetUserId, 'revision' => $grant->revision,
            'expires_at'          => $grant->expiresAt->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z'),
            'authorization_token' => $token, 'replayed' => $replayed];
    }
}
