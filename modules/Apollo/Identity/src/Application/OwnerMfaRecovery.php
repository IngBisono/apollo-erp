<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use DateTimeImmutable;
use DateTimeZone;
use SensitiveParameter;

final readonly class OwnerMfaRecovery
{
    public function __construct(private OwnerMfaRecoveryAuthority $authority,
        private OwnerMfaRecoveryStore $store, private MfaRecoveryRevocation $revocation) {}

    /** Private first receipt; the delivery adapter must never log, store insecurely or replay its token.
     * @return array{user_id:int,revision:int,expires_at:string,authorization_token:?string,replayed:bool}
     */
    public function authorize(MfaRecoveryAuthorization $authorization): array
    {
        $actor = $this->authority->current();

        return $this->store->atomic($actor->operatorId, $authorization->targetUserId, function () use ($actor, $authorization): array {
            $current = $this->authority->current();
            if ($current->operatorId !== $actor->operatorId || $current->installationId !== $actor->installationId ||
                $current->principalId !== $actor->principalId || $current->ownerReference !== $actor->ownerReference) {
                throw new AccessDenied;
            }
            $now = new DateTimeImmutable;
            $previous = $this->store->previous($authorization->operationId, $actor->operatorId);
            if ($previous !== null) {
                if (! hash_equals($actor->fingerprint($authorization), $previous['fingerprint']) ||
                    $previous['user_id'] !== $authorization->targetUserId ||
                    $previous['revision'] !== $authorization->expectedRevision + 1) {
                    throw new MembershipConflict;
                }
                $grant = $this->store->grant($previous['user_id'], $actor->operatorId, $previous['revision']);
                if ($grant === null) {
                    throw new MembershipConflict;
                }

                return $this->receipt($grant, null, true);
            }
            if (! $this->store->exclusiveUser($authorization->targetUserId, $actor->operatorId, $now) ||
                ! $this->store->soleAdministrator($authorization->targetUserId, $actor->operatorId, $now)) {
                throw new AccessDenied;
            }
            $before = $this->store->state($authorization->targetUserId);
            if ($before->revision !== $authorization->expectedRevision || $before->revision >= 2147483646) {
                throw new MembershipConflict;
            }
            $state = $before->begin();
            $token = bin2hex(random_bytes(32));
            $grant = MfaRecoveryGrant::issue($state->userId, $actor->operatorId, $state->revision, $token, $now);
            $this->revocation->revoke($state->userId);
            $this->store->saveState($state, $before->revision);
            $this->store->saveGrant($grant, $authorization, $actor);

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
