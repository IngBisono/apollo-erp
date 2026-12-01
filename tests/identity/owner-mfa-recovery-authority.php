<?php

declare(strict_types=1);

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Infrastructure\LocalOwnerMfaRecoveryAuthority;
use Apollo\Platform\Contracts\LocalOwnerPolicyAuthority;
use Apollo\Platform\Contracts\RegisteredOwnerPolicy;
use Apollo\Platform\Contracts\VerifiedLocalOwnerPolicy;

require_once __DIR__.'/support.php';
$loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');

// This double proves only adapter mapping/revalidation, never OS or registry authority.
$policy = new class implements LocalOwnerPolicyAuthority
{
    public int $calls = 0;

    public ?Throwable $failure = null;

    public RegisteredOwnerPolicy $registration;

    public function current(): VerifiedLocalOwnerPolicy
    {
        $this->calls++;
        if ($this->failure !== null) {
            throw $this->failure;
        }

        return new VerifiedLocalOwnerPolicy($this->registration, 'synthetic-policy', 'synthetic-delivery');
    }
};
$registration = static fn (string $operator = 'operator-owner', string $principal = 'unix:1000') => new RegisteredOwnerPolicy($operator, '12345678-1234-1234-1234-123456789abc', $principal,
    'Synthetic owner', str_repeat('a', 64), '22345678-1234-1234-1234-123456789abc');
$policy->registration = $registration();
$authority = new LocalOwnerMfaRecoveryAuthority($policy);
$actor = $authority->current();
check($actor->operatorId === 'operator-owner' && $actor->installationId === $policy->registration->installationId &&
    $actor->principalId === 'unix:1000' && $actor->ownerReference === 'Synthetic owner', 'Map only verified registration provenance');
$policy->registration = $registration('operator-changed', 'windows:S-1-5-21-1-2-3-1000');
$policy->registration = new RegisteredOwnerPolicy($policy->registration->operatorId,
    '32345678-1234-1234-1234-123456789abc', $policy->registration->principalId,
    'Changed synthetic owner', str_repeat('b', 64), '42345678-1234-1234-1234-123456789abc');
$next = $authority->current();
check($next->operatorId === 'operator-changed' && $next->principalId === $policy->registration->principalId &&
    $next->installationId === $policy->registration->installationId && $next->ownerReference === 'Changed synthetic owner' &&
    $policy->calls === 2, 'No cached actor: caller can detect an authority change under lock');
$policy->failure = new RuntimeException('SYNTHETIC-PRIVATE-POLICY-DIAGNOSTIC');
try {
    $authority->current();
    throw new LogicException('Missing policy must deny');
} catch (AccessDenied $error) {
    check($error->getMessage() === 'Acceso no autorizado.' && $error->getPrevious() === null,
        'No native diagnostic or previous exception exposed');
}
$policy->failure = new Error('SYNTHETIC-PRIVATE-NATIVE-ERROR');
fails(fn () => $authority->current(), AccessDenied::class);
$policy->failure = null;
foreach ([['bad operator', 'unix:1000'], ['operator-owner', 'unix:01'], ['operator-owner', 'windows:invalid']] as [$operator, $principal]) {
    $policy->registration = $registration($operator, $principal);
    fails(fn () => $authority->current(), AccessDenied::class);
}
check($policy->calls === 7, 'Every attempt freshly consumes the Platform authority');

echo "Apollo owner recovery authority adapter verified\n";
