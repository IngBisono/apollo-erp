<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Contracts\RegisteredOwnerPolicy;
use PDO;
use RuntimeException;
use Throwable;

final class DatabaseOwnerPolicyRegistry implements OwnerPolicyRegistry
{
    /** @param array<string, mixed> $descriptor */
    public function __construct(private readonly PDO $connection, private readonly array $descriptor) {}

    public function current(): RegisteredOwnerPolicy
    {
        try {
            // Never trust a caller-selected policy or a cached installation DTO.
            DatabaseBinding::assert($this->connection, $this->descriptor);
            $table = $this->connection->query(<<<'SQL'
                SELECT c.relkind = 'r' AND c.relowner <> r.oid AS protected_table,
                    pg_catalog.has_table_privilege(current_user, c.oid, 'SELECT') AS readable,
                    NOT pg_catalog.has_table_privilege(current_user, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                        AND NOT pg_catalog.has_any_column_privilege(current_user, c.oid, 'INSERT,UPDATE,REFERENCES') AS read_only
                FROM pg_catalog.pg_class c
                JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                JOIN pg_catalog.pg_roles r ON r.rolname = session_user
                WHERE n.nspname = 'apollo_platform' AND c.relname = 'installation_owner'
                SQL)->fetch(PDO::FETCH_ASSOC);
            if (! is_array($table) || $table['protected_table'] !== true ||
                $table['readable'] !== true || $table['read_only'] !== true) {
                self::fail();
            }
            $rows = $this->connection->query(<<<'SQL'
                SELECT singleton, schema_version, operator_id, installation_id::text, principal_id,
                    owner_reference, policy_sha256, registration_id::text, registration_reference,
                    registered_at IS NOT NULL AND isfinite(registered_at) AS dated
                FROM apollo_platform.installation_owner LIMIT 2
                SQL)->fetchAll(PDO::FETCH_ASSOC);
            if (count($rows) !== 1) {
                self::fail();
            }
            $row = $rows[0];
            if ($row['singleton'] !== true || $row['schema_version'] !== 1 || $row['dated'] !== true ||
                $row['operator_id'] !== $this->descriptor['operator_id'] ||
                $row['installation_id'] !== $this->descriptor['installation_id'] ||
                ! self::principal($row['principal_id']) ||
                ! self::reference($row['owner_reference']) || ! self::reference($row['registration_reference']) ||
                ! is_string($row['policy_sha256']) || ! preg_match('/^[a-f0-9]{64}$/D', $row['policy_sha256']) ||
                ! is_string($row['registration_id']) ||
                ! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $row['registration_id'])) {
                self::fail();
            }

            return new RegisteredOwnerPolicy($row['operator_id'], $row['installation_id'], $row['principal_id'],
                $row['owner_reference'], $row['policy_sha256'], $row['registration_id']);
        } catch (Throwable) {
            self::fail();
        }
    }

    private static function reference(mixed $value): bool
    {
        return is_string($value) && mb_check_encoding($value, 'UTF-8') && $value !== '' &&
            strlen($value) <= 200 && trim($value) === $value && ! preg_match('/[\x00-\x1f\x7f]/', $value);
    }

    private static function principal(mixed $value): bool
    {
        if (! is_string($value)) {
            return false;
        }
        if (preg_match('/^unix:(0|[1-9][0-9]{0,9})$/D', $value, $uid)) {
            return (int) $uid[1] <= 4294967295;
        }
        if (! preg_match('/^windows:S-1-(0|[1-9][0-9]{0,14})((?:-(?:0|[1-9][0-9]{0,9})){1,15})$/D', $value, $sid) ||
            (int) $sid[1] > 281474976710655) {
            return false;
        }
        foreach (explode('-', substr($sid[2], 1)) as $part) {
            if ((int) $part > 4294967295) {
                return false;
            }
        }

        return true;
    }

    private static function fail(): never
    {
        throw new RuntimeException('Installation owner policy unavailable.');
    }
}
