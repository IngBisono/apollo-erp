<?php

declare(strict_types=1);

use Apollo\Platform\Contracts\LocalOwnerPolicyAuthority;
use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Contracts\RegisteredOwnerPolicy;
use Apollo\Platform\Owner\LocalOwnerPolicy;
use Apollo\Platform\Owner\NativeOwnerPolicyReader;

$loader = require dirname(__DIR__, 2).'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', dirname(__DIR__, 2).'/modules/Apollo/Platform/src');

// These doubles prove orchestration and validation, not identity or ACL of an OS.
final class SyntheticOwnerRegistry implements OwnerPolicyRegistry
{
    public int $reads = 0;

    public bool $fail = false;

    public ?RegisteredOwnerPolicy $next = null;

    public function __construct(public RegisteredOwnerPolicy $registration) {}

    public function current(): RegisteredOwnerPolicy
    {
        $this->reads++;
        if ($this->fail) {
            throw new RuntimeException('Synthetic registry unavailable');
        }

        return $this->reads > 1 && $this->next !== null ? $this->next : $this->registration;
    }
}

final class SyntheticNativeOwnerReader implements NativeOwnerPolicyReader
{
    public int $reads = 0;

    public bool $fail = false;

    /** @param array<string, mixed> $result */
    public function __construct(public array $result) {}

    public function read(string $principalId, string $absolutePolicyFile): array
    {
        $this->reads++;
        if ($this->fail) {
            throw new RuntimeException('Synthetic native unavailable');
        }

        return $this->result;
    }
}

function policyExpect(bool $value, string $message): void
{
    if (! $value) {
        throw new RuntimeException($message);
    }
}

function policyDenied(Closure $action): void
{
    try {
        $action();
    } catch (RuntimeException $error) {
        policyExpect($error->getMessage() === 'Local owner policy unavailable.', 'Denial must be finite and redacted');

        return;
    }
    throw new RuntimeException('Expected local owner denial');
}

function syntheticOwnerPolicy(?string $bytes = null): array
{
    $data = ['schema_version' => 1, 'operator_id' => 'operator-owner',
        'installation_id'     => '035bb633-46b0-4632-9ba1-cdf302431d37',
        'principal_id'        => 'unix:1000', 'owner_reference' => 'synthetic-owner'];
    $bytes ??= json_encode($data, JSON_THROW_ON_ERROR)."\n";
    $file = PHP_OS_FAMILY === 'Windows' ? 'C:\\apollo-synthetic-owner\\owner-policy.json' : '/apollo-synthetic-owner/owner-policy.json';
    $directory = dirname($file).DIRECTORY_SEPARATOR.'delivery';
    $registration = new RegisteredOwnerPolicy($data['operator_id'], $data['installation_id'], $data['principal_id'],
        $data['owner_reference'], hash('sha256', $bytes), 'e9d92662-24c0-4c5e-a4dc-42ff2aee5128');
    $registry = new SyntheticOwnerRegistry($registration);
    $native = new SyntheticNativeOwnerReader(['principal_id' => $data['principal_id'], 'policy_file' => $file,
        'delivery_directory'                                 => $directory, 'policy_bytes' => $bytes]);

    return [$registry, $native, $file, $data];
}

[$registry, $native, $file] = syntheticOwnerPolicy();
$authority = new LocalOwnerPolicy($registry, $file, $native);
policyExpect($authority instanceof LocalOwnerPolicyAuthority, 'Published authority contract required');
$verified = $authority->current();
policyExpect($verified->registration === $registry->registration && $verified->policyFile === $file &&
    $verified->deliveryDirectory === dirname($file).DIRECTORY_SEPARATOR.'delivery', 'Verified context must match actual read');
policyExpect($registry->reads === 2 && $native->reads === 1, 'Registry must bracket native verification');
$authority->current();
policyExpect($registry->reads === 4 && $native->reads === 2, 'Authority must not reuse old attestation');

foreach (['', '[]', '{', str_repeat('x', 16385), "\xff"] as $bytes) {
    [$registry, $native, $file] = syntheticOwnerPolicy($bytes);
    policyDenied(fn () => (new LocalOwnerPolicy($registry, $file, $native))->current());
}
[, , , $original] = syntheticOwnerPolicy();
foreach (['schema_version' => true, 'operator_id' => 'operator-foreign',
    'installation_id'      => '035bb633-46b0-4632-9ba1-cdf302431d38', 'principal_id' => 'unix:1001',
    'owner_reference'      => '01', 'unexpected' => 'no'] as $key => $value) {
    $data = [...$original, $key => $value];
    [$registry, $native, $file] = syntheticOwnerPolicy(json_encode($data, JSON_THROW_ON_ERROR));
    policyDenied(fn () => (new LocalOwnerPolicy($registry, $file, $native))->current());
}
foreach (array_keys($original) as $key) {
    $data = $original;
    unset($data[$key]);
    [$registry, $native, $file] = syntheticOwnerPolicy(json_encode($data, JSON_THROW_ON_ERROR));
    policyDenied(fn () => (new LocalOwnerPolicy($registry, $file, $native))->current());
}
foreach (['principal_id' => 'unix:1001', 'policy_file' => $file.'.other',
    'delivery_directory' => dirname($file).DIRECTORY_SEPARATOR.'public', 'policy_bytes' => '{}',
    'unknown'            => 'value'] as $key => $value) {
    [$registry, $native, $file] = syntheticOwnerPolicy();
    $native->result[$key] = $value;
    policyDenied(fn () => (new LocalOwnerPolicy($registry, $file, $native))->current());
}
foreach (['operatorId', 'installationId', 'principalId', 'ownerReference', 'policySha256', 'registrationId'] as $field) {
    [$registry, $native, $file] = syntheticOwnerPolicy();
    $values = get_object_vars($registry->registration);
    $values[$field] .= '-changed';
    $registry->next = new RegisteredOwnerPolicy(...$values);
    policyDenied(fn () => (new LocalOwnerPolicy($registry, $file, $native))->current());
}
foreach ([null, 1, [], false, "\xff"] as $invalidNativeValue) {
    [$registry, $native, $file] = syntheticOwnerPolicy();
    $native->result['policy_bytes'] = $invalidNativeValue;
    policyDenied(fn () => (new LocalOwnerPolicy($registry, $file, $native))->current());
}
foreach (['registry', 'native'] as $failure) {
    [$registry, $native, $file] = syntheticOwnerPolicy();
    ${$failure}->fail = true;
    policyDenied(fn () => (new LocalOwnerPolicy($registry, $file, $native))->current());
}
foreach (['owner-policy.json', 'https://example.invalid/owner-policy.json', 'php://memory', $file."\0", dirname($file).DIRECTORY_SEPARATOR.'..'.DIRECTORY_SEPARATOR.'owner-policy.json'] as $invalid) {
    [$registry, $native] = syntheticOwnerPolicy();
    policyDenied(fn () => (new LocalOwnerPolicy($registry, $invalid, $native))->current());
    policyExpect($native->reads === 0, 'Ambiguous/nonlocal paths must not reach a reader');
}
echo "Apollo local owner policy unit verified\n";
