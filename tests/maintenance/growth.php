<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryMaintenance;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

try {
    if (PHP_SAPI !== 'cli' || getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $app = require __DIR__.'/../../apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    $database = DB::connection();
    $table = 'apollo_identity_mfa_recovery_challenges';
    if ($database->table($table)->where('operator_id', 'operator-lifecycle')->whereNull('encrypted_secret')->count() < 50000) {
        throw new RuntimeException;
    }
    // Capture the canonical query, not a separately handwritten approximation.
    $queries = $database->pretend(fn () => $app->make(MfaRecoveryMaintenance::class)
        ->run('operator-lifecycle', new DateTimeImmutable));
    if (count($queries) !== 1 || ! str_starts_with($queries[0]['query'], 'update "'.$table.'" ')) {
        throw new RuntimeException;
    }
    $database->beginTransaction();
    try {
        // Laravel's pretend log already substitutes bindings with its SQL grammar.
        $rows = $database->select('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '.$queries[0]['query']);
        $plan = json_decode($rows[0]->{'QUERY PLAN'}, true, flags: JSON_THROW_ON_ERROR)[0]['Plan'];
        $indexes = [];
        $walk = function (array $node) use (&$walk, &$indexes): void {
            if (isset($node['Index Name'])) {
                $indexes[] = $node['Index Name'];
            }
            foreach ($node['Plans'] ?? [] as $child) {
                $walk($child);
            }
        };
        $walk($plan);
        if (array_intersect($indexes, ['apollo_mfa_cleanup_active_expiry', 'apollo_mfa_cleanup_completed']) === [] ||
            ($plan['Shared Hit Blocks'] ?? 0) + ($plan['Shared Read Blocks'] ?? 0) >= 200) {
            throw new RuntimeException;
        }
    } finally {
        // ANALYZE really runs the UPDATE. Never persist this measurement.
        $database->rollBack();
    }
    echo "Apollo indexed maintenance growth verified.\n";
} catch (Throwable) {
    fwrite(STDERR, "Synthetic maintenance growth unavailable.\n");
    exit(1);
}
