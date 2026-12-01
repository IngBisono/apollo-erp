<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\MfaRecoveryRevocation;
use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Application\OwnerMfaRecovery;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Infrastructure\LocalOwnerMfaRecoveryAuthority;
use Apollo\Identity\Infrastructure\PostgresOwnerMfaRecoveryStore;
use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Owner\LocalOwnerPolicy;
use Apollo\Platform\OwnerDelivery\OwnerRecoveryDelivery;
use Apollo\Platform\Runtime\RuntimeBootstrap;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

// Invoked only by the separate supervised launcher. Never registered in Artisan
// or HTTP. Discard bootstrap noise and do not let framework diagnostics escape.
ini_set('display_errors', '0');
ini_set('log_errors', '0');
$baseLevel = ob_get_level();
ob_start();
$uncertain = false;
$action = $argv[2] ?? null;
try {
    if (PHP_SAPI !== 'cli' || count($argv) !== 3 || ! in_array($argv[2], ['authorize', 'cleanup'], true) ||
        getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $raw = stream_get_contents(STDIN, 16385);
    if (! is_string($raw) || strlen($raw) > 16384 || ! mb_check_encoding($raw, 'UTF-8')) {
        throw new RuntimeException;
    }
    $input = json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
    if (! is_array($input)) {
        throw new RuntimeException;
    }
    if ($argv[2] === 'authorize') {
        $keys = array_keys($input);
        sort($keys);
        if ($keys !== ['evidence_reference', 'expected_revision', 'operation_id', 'personally_verified', 'reason', 'user_id'] ||
            $input['personally_verified'] !== true || ! is_string($input['operation_id']) || ! is_int($input['user_id']) ||
            $input['user_id'] < 1 || $input['user_id'] > 2147483647 || ! is_int($input['expected_revision']) ||
            ! is_string($input['reason']) || ! is_string($input['evidence_reference'])) {
            throw new RuntimeException;
        }
    } elseif ($input !== []) {
        throw new RuntimeException;
    }
    $app = require __DIR__.'/bootstrap.php';
    if (! $app->bound(RuntimeBootstrap::class)) {
        throw new RuntimeException;
    }
    $command = $argv[2] === 'authorize'
        ? new MfaRecoveryAuthorization($input['operation_id'], $input['user_id'], $input['expected_revision'], $input['reason'], $input['evidence_reference'])
        : null;
    $app->make(Kernel::class)->bootstrap();
    $policy = LocalOwnerPolicy::forHost($app->make(OwnerPolicyRegistry::class), $argv[1]);
    $policy->current();
    $delivery = new OwnerRecoveryDelivery($policy);
    if ($command === null) {
        $report = ['status' => 'cleaned', 'removed' => $delivery->cleanup()];
    } else {
        $case = new OwnerMfaRecovery(new LocalOwnerMfaRecoveryAuthority($policy),
            new PostgresOwnerMfaRecoveryStore(DB::connection(), $app->make(MembershipAdministrationStore::class), $app->make(MfaRecoveryStore::class)),
            $app->make(MfaRecoveryRevocation::class));
        // Even a disconnect during COMMIT cannot safely be called a rejection.
        $uncertain = true;
        try {
            $receipt = $case->authorize($command);
        } catch (AccessDenied|MembershipConflict $rejection) {
            $uncertain = false;
            throw $rejection;
        }
        $delivery->publish($command->operationId, $receipt);
        $report = ['status' => $receipt['replayed'] ? 'reconciled' : 'delivered', 'operation_id' => $command->operationId,
            'user_id'       => $receipt['user_id'], 'revision' => $receipt['revision'], 'expires_at' => $receipt['expires_at']];
        unset($receipt);
    }
    while (ob_get_level() > $baseLevel) {
        ob_end_clean();
    }
    fwrite(STDOUT, json_encode($report, JSON_THROW_ON_ERROR)."\n");
    exit(0);
} catch (Throwable) {
    while (ob_get_level() > $baseLevel) {
        ob_end_clean();
    }
    // The supervisor accepts only exit 0 without diagnostics. Carry the
    // adjudicated outcome in a bounded report, never in a diagnostic or exit code.
    $status = match ($action) {
        'authorize' => $uncertain ? 'uncertain' : 'rejected',
        'cleanup'   => 'cleanup_failed',
        default     => null,
    };
    if ($status === null) {
        exit(1);
    }
    fwrite(STDOUT, json_encode(['status' => $status], JSON_THROW_ON_ERROR)."\n");
    exit(0);
}
