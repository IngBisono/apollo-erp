<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use Apollo\Platform\Contracts\RestoredQueueReconciliation;
use PDO;
use RuntimeException;

final readonly class PostgresRestoredQueue implements RestoredQueueReconciliation
{
    public function __construct(private PDO $connection) {}

    public function quarantine(string $restoreId): array
    {
        if (! $this->connection->inTransaction()) {
            throw new RuntimeException('Offline activation transaction required.');
        }
        $this->connection->exec(<<<'SQL'
            CREATE TABLE IF NOT EXISTS apollo_platform.restored_job_quarantine (
                restore_id uuid NOT NULL REFERENCES apollo_platform.restore_activations (restore_id),
                kind text NOT NULL CHECK (kind IN ('pending', 'reserved', 'failed')),
                job_id bigint NOT NULL,
                original_row jsonb NOT NULL,
                PRIMARY KEY (restore_id, kind, job_id)
            )
            SQL);
        $this->connection->exec('REVOKE ALL ON apollo_platform.restored_job_quarantine FROM PUBLIC');

        $active = $this->connection->prepare(<<<'SQL'
            WITH removed AS (DELETE FROM public.jobs RETURNING *)
            INSERT INTO apollo_platform.restored_job_quarantine
                (restore_id, kind, job_id, original_row)
            SELECT ?, CASE WHEN reserved_at IS NULL THEN 'pending' ELSE 'reserved' END, id, to_jsonb(removed)
            FROM removed
            SQL);
        $active->execute([$restoreId]);

        $failed = $this->connection->prepare(<<<'SQL'
            WITH removed AS (DELETE FROM public.failed_jobs RETURNING *)
            INSERT INTO apollo_platform.restored_job_quarantine
                (restore_id, kind, job_id, original_row)
            SELECT ?, 'failed', id, to_jsonb(removed) FROM removed
            SQL);
        $failed->execute([$restoreId]);

        $grouped = $this->connection->prepare('SELECT kind, count(*) FROM apollo_platform.restored_job_quarantine WHERE restore_id = ? GROUP BY kind');
        $grouped->execute([$restoreId]);

        return array_replace(['pending' => 0, 'reserved' => 0, 'failed' => 0], array_map(intval(...), $grouped->fetchAll(PDO::FETCH_KEY_PAIR)));
    }
}
