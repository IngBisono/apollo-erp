<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\OwnerMfaRecoveryAuthority;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\OwnerMfaRecoveryActor;
use Apollo\Platform\Contracts\LocalOwnerPolicyAuthority;
use Throwable;

final readonly class LocalOwnerMfaRecoveryAuthority implements OwnerMfaRecoveryAuthority
{
    public function __construct(private LocalOwnerPolicyAuthority $policy) {}

    public function current(): OwnerMfaRecoveryActor
    {
        try {
            // A completed read is not retained authority: revalidate on every call,
            // including the application's second check under its canonical lock.
            $registration = $this->policy->current()->registration;

            return new OwnerMfaRecoveryActor($registration->operatorId, $registration->installationId,
                $registration->principalId, $registration->ownerReference);
        } catch (Throwable) {
            throw new AccessDenied;
        }
    }
}
