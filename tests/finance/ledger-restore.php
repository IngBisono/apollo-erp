<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;

(static function () use ($entries, $treasury, $receivables, $payablesQuery, $evidence, $frozen, $post, $uuid, $sale): void {
    $start = hrtime(true);
    $aging = static function ($accounts): array {
        $pages = [];
        do {
            $pages[] = $page = $accounts->aging([], count($pages) + 1);
        } while ($page['has_more']);

        return $pages;
    };
    $snapshot = static function () use ($entries, $treasury, $receivables, $payablesQuery, $aging, $evidence): array {
        $result = [
            'row counts'    => $evidence(),
            'trial balance' => $entries->trialBalance('2031-01-01', '2032-12-31'),
            'boxes'         => $treasury->boxes(),
            'receivables'   => $aging($receivables),
            'payables'      => $aging($payablesQuery),
        ];
        foreach (['invoice' => 'invoice_id, credit_notes', 'credit_note' => 'note_id', 'receipt' => 'receipt_id, revision'] as $kind => $key) {
            $result[$kind] = DB::table("apollo_finance_{$kind}_documents")
                ->selectRaw("operator_id, $key, encode(sha256(pdf), 'hex') AS digest")
                ->orderByRaw("operator_id, $key")->get()->map(static fn (stdClass $row): array => (array) $row)->all();
            check($result[$kind] !== [], "Missing $kind PDF fixture");
        }

        return $result;
    };
    $before = $snapshot();
    check($before['trial balance']['balanced'] && $before['trial balance']['rows'] !== [] && $before['boxes'] !== []
        && $before['receivables'][0]['data'] !== [] && $before['payables'][0]['data'] !== [], 'Populated finance reports required');

    // Use an existing sales series in an open month. A credit sale touches no closed cash box.
    $series = DB::selectOne(<<<'SQL'
        SELECT p.month, max(split_part(e.number, '/', 3)::integer) AS last_number
        FROM apollo_finance_periods p JOIN apollo_finance_entries e
          ON e.operator_id = p.operator_id AND e.number LIKE 'VEN/' || left(p.month, 4) || '/%'
        WHERE p.operator_id = ? AND p.status = 'open'
        GROUP BY p.month ORDER BY p.month DESC LIMIT 1
        SQL, [OPERATOR]);
    check($series !== null, 'An open month with a numbered sales journal is required');

    // Match Platform's backup-control.php: keep ACLs and apply the generated SQL atomically.
    // Run each step separately under -e so a failed dump or conversion cannot hide behind psql.
    $restore = new Process(['docker', 'exec', '-i', (string) getenv('APOLLO_TEST_CONTAINER'), 'sh', '-e']);
    $restore->setInput(str_replace("\r", '', <<<'SH'
        export PGUSER=postgres
        work=$(mktemp -d)
        trap 'rm -f "$work/ledger.dump" "$work/ledger.sql"; rmdir "$work"' EXIT
        pg_dump --no-password --format=custom --lock-wait-timeout=5s --dbname=apollo_session_test > "$work/ledger.dump"
        createdb --no-password --template=template0 apollo_finance_restore
        pg_restore --no-password --no-owner --file=- < "$work/ledger.dump" > "$work/ledger.sql"
        psql --no-psqlrc --no-password --quiet --single-transaction --set=ON_ERROR_STOP=1 --dbname=apollo_finance_restore < "$work/ledger.sql"
        SH));
    $restore->mustRun();

    // Reconnect in place: the stores above hold the original Laravel connection object.
    $key = 'database.connections.'.DB::getDefaultConnection().'.database';
    $source = config($key);
    try {
        config([$key => 'apollo_finance_restore']);
        DB::reconnect()->setDatabaseName('apollo_finance_restore');
        check(DB::scalar('SELECT current_database()') === 'apollo_finance_restore', 'Expected the restored database');
        foreach ($snapshot() as $section => $actual) {
            check($actual === $before[$section], "Restore changed $section");
        }

        // Exercise the triggers as owner so permission failures cannot mask a missing guard.
        $entry = DB::table('apollo_finance_entries')->where('operator_id', OPERATOR)->where('journal', 'sales')->firstOrFail();
        $move = DB::table('accounts_account_moves')->where('id', $entry->move_id);
        $record = DB::table('apollo_finance_entries')->where('id', $entry->id);
        $rewrite = static fn () => $move->update(['state' => 'draft']);
        $frozen($rewrite);
        $frozen(fn () => $move->delete());
        $frozen(fn () => $record->update(['number' => 'CHANGED']));
        $frozen(fn () => $record->delete());

        // Negative control: losing the trigger must make the same immutability assertion fail.
        DB::beginTransaction();
        try {
            DB::statement('DROP TRIGGER apollo_finance_moves_freeze ON accounts_account_moves');
            $frozen($rewrite);
            throw new LogicException('Missing move trigger went unnoticed');
        } catch (RuntimeException $error) {
            check($error->getMessage() === 'A sealed record changed', $error->getMessage());
        } finally {
            DB::rollBack();
        }
        $frozen($rewrite);

        // Roles belong to the cluster. The archive must restore their grants without a second GRANT.
        DB::statement('SET ROLE apollo_finance_runtime');
        check(DB::scalar("SELECT current_user = 'apollo_finance_runtime' AND NOT has_table_privilege('apollo_finance_entries', 'UPDATE,DELETE')"),
            'Runtime cannot rewrite entries');
        $next = $post->post($uuid(), $sale($series->month.'-01', 'DOP', '10.00'));
        $prefix = 'VEN/'.substr($series->month, 0, 4).'/';
        check(str_starts_with($next['number'], $prefix) && (int) substr($next['number'], strlen($prefix)) === $series->last_number + 1
            && $entries->find($next['id'])['number'] === $next['number'], 'Runtime posts and reads the next sale');
    } finally {
        config([$key => $source]);
        DB::reconnect()->setDatabaseName($source);
    }
    printf("Finance ledger restore and missing trigger control verified (%.2fs)\n", (hrtime(true) - $start) / 1e9);
})();
