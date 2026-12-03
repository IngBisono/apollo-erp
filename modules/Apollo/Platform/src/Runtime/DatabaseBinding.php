<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use PDO;
use RuntimeException;
use Throwable;

final class DatabaseBinding
{
    /** @param array<string, mixed> $descriptor */
    public static function assert(PDO $connection, array $descriptor): void
    {
        try {
            // Check the actual Laravel PDO, not a manifest or separate probe connection.
            // Neither membership in another role nor principals inheriting this
            // role are permitted: both can carry privileges across operators.
            $role = $connection->query(<<<'SQL'
                SELECT current_database() AS database_name, current_user = session_user AS direct_login,
                    NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls) AS restricted,
                    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid OR m.roleid = r.oid) AS ungrouped,
                    NOT EXISTS (
                        SELECT 1 FROM pg_catalog.pg_database d
                        CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(d.datacl, pg_catalog.acldefault('d', d.datdba))) acl
                        WHERE d.datname = current_database() AND acl.privilege_type = 'CONNECT'
                            AND ((acl.grantee <> d.datdba AND acl.grantee <> r.oid)
                                OR (acl.grantee = r.oid AND acl.is_grantable))
                    ) AS exclusive_access,
                    NOT EXISTS (
                        SELECT 1 FROM pg_catalog.pg_database d
                        WHERE d.datallowconn AND d.datname <> current_database()
                            AND pg_catalog.has_database_privilege(r.oid, d.oid, 'CONNECT')
                    ) AS no_foreign_connect,
                    NOT pg_catalog.has_database_privilege(current_user, current_database(), 'CREATE') AS no_database_create,
                    NOT pg_catalog.has_database_privilege(current_user, current_database(), 'TEMPORARY') AS no_temporary,
                    NOT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE') AS no_public_create,
                    NOT pg_catalog.has_schema_privilege(current_user, 'apollo_platform', 'CREATE') AS no_binding_create
                FROM pg_catalog.pg_roles r WHERE r.rolname = session_user
                SQL)->fetch(PDO::FETCH_ASSOC);
            if (! is_array($role) || $role['database_name'] !== $descriptor['database_name']) {
                self::fail();
            }
            foreach (['direct_login', 'restricted', 'ungrouped', 'exclusive_access', 'no_foreign_connect', 'no_database_create', 'no_temporary', 'no_public_create', 'no_binding_create'] as $field) {
                if ($role[$field] !== true) {
                    self::fail();
                }
            }
            $table = $connection->query(<<<'SQL'
                SELECT c.relkind = 'r' AND c.relowner <> r.oid AS protected_table,
                    NOT pg_catalog.has_table_privilege(current_user, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                        AND NOT pg_catalog.has_any_column_privilege(current_user, c.oid, 'INSERT,UPDATE,REFERENCES') AS read_only
                FROM pg_catalog.pg_class c
                JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                JOIN pg_catalog.pg_roles r ON r.rolname = session_user
                WHERE n.nspname = 'apollo_platform' AND c.relname = 'installation_binding'
                SQL)->fetch(PDO::FETCH_ASSOC);
            if (! is_array($table) || $table['protected_table'] !== true || $table['read_only'] !== true) {
                self::fail();
            }
            $rows = $connection->query('SELECT schema_version, operator_id, installation_id::text, database_name::text FROM apollo_platform.installation_binding LIMIT 2')
                ->fetchAll(PDO::FETCH_ASSOC);
            if (count($rows) !== 1 || $rows[0] !== [
                'schema_version'  => 1, 'operator_id' => $descriptor['operator_id'],
                'installation_id' => $descriptor['installation_id'], 'database_name' => $descriptor['database_name'],
            ]) {
                self::fail();
            }
            // Existing installations have no restore receipt. Once a restore
            // creates one, a pending receipt fences both HTTP and the worker.
            if (RestoreActivation::pending($connection)) {
                self::fail();
            }
        } catch (Throwable) {
            self::fail();
        }
    }

    private static function fail(): never
    {
        throw new RuntimeException('Deployment database unavailable.');
    }
}
