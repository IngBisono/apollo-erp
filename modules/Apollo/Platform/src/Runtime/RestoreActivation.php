<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use Apollo\Identity\Contracts\RestoredAccessRevocation;
use Apollo\Platform\Contracts\RestoredQueueReconciliation;
use PDO;
use RuntimeException;

final readonly class RestoreActivation
{
    public function __construct(
        private PDO $connection,
        private RestoredAccessRevocation $identity,
        private RestoredQueueReconciliation $queue,
    ) {}

    public static function pending(PDO $connection): bool
    {
        $exists = $connection->query("SELECT (to_regclass('apollo_platform.restore_activations') IS NOT NULL)::int")->fetchColumn();
        if ($exists === 0) {
            return false;
        }
        if ($exists === 1) {
            $pending = $connection->query('SELECT EXISTS (SELECT 1 FROM apollo_platform.restore_activations WHERE activated_at IS NULL)::int')->fetchColumn();
            if ($pending === 0 || $pending === 1) {
                return $pending === 1;
            }
        }
        throw new RuntimeException('Restore receipt unavailable.');
    }

    /** SQL appended to the restore transaction before any caller can use the restored database. */
    public static function registrationSql(PDO $connection, string $restoreId, string $snapshotId, string $keyFingerprint, string $role): string
    {
        $values = implode(', ', array_map($connection->quote(...), [$restoreId, $snapshotId, $keyFingerprint]));
        $role = str_replace('"', '""', $role);

        return <<<SQL
            DO \$apollo_activation\$ BEGIN
                IF to_regclass('apollo_platform.restore_activations') IS NULL THEN
                    CREATE TABLE apollo_platform.restore_activations (
                        restore_id uuid PRIMARY KEY,
                        snapshot_id uuid NOT NULL,
                        key_fingerprint text NOT NULL,
                        restored_at timestamptz NOT NULL DEFAULT clock_timestamp(),
                        verified_at timestamptz,
                        activated_at timestamptz,
                        audit jsonb,
                        CHECK ((activated_at IS NULL AND audit IS NULL)
                            OR (activated_at IS NOT NULL AND verified_at IS NOT NULL AND audit IS NOT NULL))
                    );
                    CREATE UNIQUE INDEX apollo_one_pending_restore
                        ON apollo_platform.restore_activations ((true)) WHERE activated_at IS NULL;
                END IF;
            END \$apollo_activation\$;
            REVOKE ALL ON apollo_platform.restore_activations FROM PUBLIC, "$role";
            GRANT SELECT (activated_at) ON apollo_platform.restore_activations TO "$role";
            INSERT INTO apollo_platform.restore_activations (restore_id, snapshot_id, key_fingerprint) VALUES ($values);
            SQL;
    }

    public static function verify(PDO $connection, string $restoreId, string $keyFingerprint): void
    {
        $statement = $connection->prepare('UPDATE apollo_platform.restore_activations SET verified_at = clock_timestamp()
            WHERE restore_id = ? AND key_fingerprint = ? AND verified_at IS NULL');
        $statement->execute([$restoreId, $keyFingerprint]);
        if ($statement->rowCount() !== 1) {
            throw new RuntimeException('Restore receipt unavailable.');
        }
    }

    public function prepare(string $restoreId, string $keyFingerprint): void
    {
        if (! $this->connection->inTransaction()) {
            throw new RuntimeException('Offline activation transaction required.');
        }
        $statement = $this->connection->prepare('SELECT activated_at FROM apollo_platform.restore_activations
            WHERE restore_id = ? AND key_fingerprint = ? AND verified_at IS NOT NULL
                AND (activated_at IS NULL OR NOT EXISTS (
                    SELECT 1 FROM apollo_platform.restore_activations WHERE activated_at IS NULL
                )) FOR UPDATE');
        $statement->execute([$restoreId, $keyFingerprint]);
        $receipt = $statement->fetch(PDO::FETCH_ASSOC);
        if ($receipt === false) {
            throw new RuntimeException('Restore receipt unavailable.');
        }
        if ($receipt['activated_at'] !== null) {
            return;
        }

        $audit = json_encode([
            'revoked_access'   => $this->identity->revoke(),
            'quarantined_jobs' => $this->queue->quarantine($restoreId),
        ], JSON_THROW_ON_ERROR);
        $update = $this->connection->prepare('UPDATE apollo_platform.restore_activations
            SET activated_at = clock_timestamp(), audit = CAST(? AS jsonb) || jsonb_build_object(\'database_actor\', session_user)
            WHERE restore_id = ? AND activated_at IS NULL');
        $update->execute([$audit, $restoreId]);
        if ($update->rowCount() !== 1) {
            throw new RuntimeException('Restore activation unavailable.');
        }
    }
}
