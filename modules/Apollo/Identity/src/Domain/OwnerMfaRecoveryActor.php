<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use InvalidArgumentException;

// Validated provenance metadata, never proof of control over an OS principal.
final readonly class OwnerMfaRecoveryActor
{
    public function __construct(
        public string $operatorId,
        public string $installationId,
        public string $principalId,
        public string $ownerReference,
    ) {
        if (! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
            ! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $installationId) ||
            ! self::canonicalPrincipal($principalId) || trim($ownerReference) !== $ownerReference ||
            $ownerReference === '' || strlen($ownerReference) > 200 || preg_match('/[\x00-\x1f\x7f]/', $ownerReference)) {
            throw new InvalidArgumentException('Invalid local owner metadata.');
        }
    }

    public function fingerprint(MfaRecoveryAuthorization $authorization): string
    {
        return hash('sha256', json_encode(['local_owner', $this->operatorId, $this->installationId,
            $this->principalId, $this->ownerReference, $authorization->fingerprint($this->operatorId)], JSON_THROW_ON_ERROR));
    }

    private static function canonicalPrincipal(string $principalId): bool
    {
        if (preg_match('/^unix:(0|[1-9][0-9]{0,9})$/D', $principalId, $uid)) {
            return (int) $uid[1] <= 4294967295;
        }
        if (! preg_match('/^windows:S-1-(0|[1-9][0-9]{0,14})((?:-(?:0|[1-9][0-9]{0,9})){1,15})$/D', $principalId, $sid) ||
            (int) $sid[1] > 281474976710655) {
            return false;
        }

        return array_all(explode('-', substr($sid[2], 1)), fn (string $part): bool => (int) $part <= 4294967295);
    }
}
