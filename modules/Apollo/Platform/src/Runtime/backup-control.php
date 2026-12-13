<?php

declare(strict_types=1);

use Apollo\Identity\Application\RevokeRestoredAccess;
use Apollo\Identity\Infrastructure\PostgresRestoredAccessStore;
use Apollo\Platform\Runtime\BackupProcess;
use Apollo\Platform\Runtime\PostgresRestoredQueue;
use Apollo\Platform\Runtime\RestoreActivation;
use Apollo\Platform\Runtime\RestorePublication;
use Apollo\Platform\Runtime\RuntimeBootstrap;
use Dotenv\Dotenv;

// Private, short-lived control plane only. HTTP/workers never receive this role.
$operation = null;
$committing = false;
try {
    if (PHP_SAPI !== 'cli' || getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $operation = $argv[1] ?? '';
    $expected = match ($operation) {
        'inspect-source', 'inspect-target', 'inspect-adoption', 'dump', 'pending-activation' => 3,
        'verify-target', 'activate'                                                          => 4,
        'publication-status', 'verify-publication'                                           => 6,
        'restore'                                                                            => isset($argv[6]) ? 7 : 6,
        default                                                                              => 0,
    };
    if (count($argv) !== $expected) {
        throw new RuntimeException;
    }
    $restoreId = match ($operation) {
        'restore'                                                               => $argv[4],
        'verify-target', 'activate', 'publication-status', 'verify-publication' => $argv[3],
        default                                                                 => '',
    };
    $snapshotId = match ($operation) {
        'restore'                                  => $argv[5],
        'publication-status', 'verify-publication' => $argv[4],
        default                                    => '',
    };
    $uuid = '/\A[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\z/';
    if (($expected > 3 && ! preg_match($uuid, $restoreId)) ||
        ($expected >= 6 && ! preg_match($uuid, $snapshotId))) {
        throw new RuntimeException;
    }
    $root = dirname(__DIR__, 5);
    $loader = require $root.'/apps/core/vendor/autoload.php';
    $loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');
    $loader->addPsr4('Apollo\\Identity\\', $root.'/modules/Apollo/Identity/src');
    $publication = match ($operation) {
        'restore'                                  => isset($argv[6]) ? RestorePublication::fromJson($argv[6]) : null,
        'publication-status', 'verify-publication' => RestorePublication::fromJson($argv[5]),
        default                                    => null,
    };
    $descriptor = json_decode((string) getenv('APOLLO_RUNTIME_CONTEXT'), true, flags: JSON_THROW_ON_ERROR);
    $file = $argv[2];
    $info = lstat($file);
    if (! is_array($info) || ! is_file($file) || is_link($file) || $info['nlink'] !== 1 ||
        $info['size'] > 16384 || realpath($file) !== $file || (PHP_OS_FAMILY !== 'Windows' && ($info['mode'] & 0077) !== 0)) {
        throw new RuntimeException;
    }
    $control = json_decode((string) file_get_contents($file), true, flags: JSON_THROW_ON_ERROR);
    $keys = array_keys($control);
    sort($keys);
    if ($keys !== ['host', 'password', 'port', 'sslmode', 'username'] ||
        ! is_string($control['host']) || ! preg_match('/\A[A-Za-z0-9._:-]{1,253}\z/', $control['host']) ||
        ! is_string($control['username']) || ! preg_match('/\A[A-Za-z_][A-Za-z0-9_$]{0,62}\z/', $control['username']) ||
        ! is_string($control['password']) || $control['password'] === '' || ! is_int($control['port']) ||
        $control['port'] < 1 || $control['port'] > 65535 ||
        ! in_array($control['sslmode'], ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'], true)) {
        throw new RuntimeException;
    }
    $environmentPath = $descriptor['runtime_root'].'/environment/.env.apollo';
    $adoption = $operation === 'inspect-adoption' ? RuntimeBootstrap::readEnvironment($environmentPath) : null;
    $runtime = $adoption['values'] ?? Dotenv::parse((string) file_get_contents($environmentPath));
    $appKey = isset($runtime['APP_KEY']) && str_starts_with($runtime['APP_KEY'], 'base64:')
        ? base64_decode(substr($runtime['APP_KEY'], 7), true) : false;
    $role = $runtime['DB_USERNAME'] ?? '';
    if (! is_string($appKey) || strlen($appKey) !== 32 || ! preg_match('/\A[A-Za-z_][A-Za-z0-9_$]{0,62}\z/', $role) ||
        $runtime['DB_HOST'] !== $control['host'] || (int) $runtime['DB_PORT'] !== $control['port'] ||
        $role === $control['username'] || ($runtime['DB_SSLMODE'] ?? 'prefer') !== $control['sslmode']) {
        throw new RuntimeException;
    }
    $connection = new PDO('pgsql:host='.$control['host'].';port='.$control['port'].';dbname='.$descriptor['database_name'].';sslmode='.$control['sslmode'],
        $control['username'], $control['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 5]);
    $connection->exec("SET statement_timeout = '15s'; SET lock_timeout = '5s'");
    $connection->beginTransaction();
    // Serialize the actual dump/restore against Apollo migrations and peer control operations.
    $connection->query('SELECT pg_advisory_xact_lock(1095782476)');
    $owner = $connection->query('SELECT current_database() AS db, current_user = pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = current_database()')->fetch(PDO::FETCH_ASSOC);
    if ($owner !== ['db' => $descriptor['database_name'], 'owner' => true]) {
        throw new RuntimeException;
    }
    $policy = $connection->prepare(<<<'SQL'
        SELECT NOT r.rolcanlogin AS offline,
            NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls) AS restricted,
            NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid) AS ungrouped,
            NOT has_database_privilege(r.oid, current_database(), 'CREATE') AS no_create,
            NOT has_database_privilege(r.oid, current_database(), 'TEMPORARY') AS no_temporary,
            has_database_privilege(r.oid, current_database(), 'CONNECT') AS runtime_connect,
            NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datallowconn AND d.datname<>current_database()
                AND has_database_privilege(r.oid, d.oid, 'CONNECT')) AS no_foreign_connect,
            NOT EXISTS (SELECT 1 FROM pg_database d CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl, acldefault('d',d.datdba))) a
                WHERE d.datname=current_database() AND a.privilege_type='CONNECT'
                    AND ((a.grantee<>d.datdba AND a.grantee<>r.oid) OR (a.grantee=r.oid AND a.is_grantable))) AS exclusive_access,
            NOT EXISTS (SELECT 1 FROM pg_stat_activity a
                WHERE (a.datname=current_database() OR a.usename=r.rolname) AND a.pid<>pg_backend_pid()) AS no_other_connections
        FROM pg_roles r WHERE r.rolname = ?
        SQL);
    $policy->execute([$role]);
    $values = $policy->fetch(PDO::FETCH_ASSOC);
    // A backend that a previous control process or a killed dump left behind leaves
    // pg_stat_activity a moment after its socket closed. That is the only condition that
    // settles by itself, so it alone is re-read for a bounded time; a connection that
    // stays open still rejects the operation.
    if (is_array($values) && $values['no_other_connections'] === false &&
        count(array_filter($values, static fn ($value) => $value === false)) === 1) {
        $others = $connection->prepare(<<<'SQL'
            SELECT NOT EXISTS (SELECT 1 FROM pg_stat_activity a
                WHERE (a.datname=current_database() OR a.usename=?) AND a.pid<>pg_backend_pid())
            SQL);
        for ($attempt = 0; $attempt < 40 && $values['no_other_connections'] === false; $attempt++) {
            // The activity view is read once per transaction unless the snapshot is dropped.
            $connection->query('SELECT pg_stat_clear_snapshot()')->closeCursor();
            usleep(100000);
            $others->execute([$role]);
            $values['no_other_connections'] = $others->fetchColumn();
            $others->closeCursor();
        }
    }
    if (! is_array($values) || count($values) !== 9 || in_array(false, $values, true)) {
        throw new RuntimeException;
    }
    $target = in_array($operation, ['inspect-target', 'restore'], true);
    $check = static function (PDO $connection) use ($descriptor, $target): void {
        if ($target) {
            $nonempty = $connection->query(<<<'SQL'
                SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','information_schema') AND left(nspname, 3) <> 'pg_')
                    OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public')
                    OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')
                    OR EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public') AS nonempty
                SQL)->fetchColumn();
            if ($nonempty !== false) {
                throw new RuntimeException;
            }
        } else {
            $rows = $connection->query('SELECT schema_version, operator_id, installation_id::text, database_name::text FROM apollo_platform.installation_binding LIMIT 2')->fetchAll(PDO::FETCH_ASSOC);
            if ($rows !== [['schema_version' => 1, 'operator_id' => $descriptor['operator_id'],
                'installation_id'            => $descriptor['installation_id'], 'database_name' => $descriptor['database_name']]]) {
                throw new RuntimeException;
            }
        }
    };
    $check($connection);
    $keyFingerprint = hash('sha256', $appKey);
    if ($adoption !== null) {
        $pendingRestore = RestoreActivation::pending($connection);
        if ($pendingRestore) {
            throw new RuntimeException;
        }
        $schemaPolicy = $connection->prepare(<<<'SQL'
            SELECT NOT pg_catalog.has_schema_privilege(r.oid, 'public', 'CREATE') AS no_public_create,
                NOT pg_catalog.has_schema_privilege(r.oid, 'apollo_platform', 'CREATE') AS no_binding_create,
                pg_catalog.has_schema_privilege(r.oid, 'apollo_platform', 'USAGE') AS binding_usage
            FROM pg_catalog.pg_roles r WHERE r.rolname = ?
            SQL);
        $schemaPolicy->execute([$role]);
        $schemaValues = $schemaPolicy->fetch(PDO::FETCH_ASSOC);
        if ($schemaValues !== ['no_public_create' => true, 'no_binding_create' => true, 'binding_usage' => true]) {
            throw new RuntimeException;
        }
        $bindingTable = $connection->prepare(<<<'SQL'
            SELECT c.relkind = 'r' AND c.relowner <> r.oid AS protected_table,
                pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT') AS binding_select,
                NOT pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                    AND NOT pg_catalog.has_any_column_privilege(r.oid, c.oid, 'INSERT,UPDATE,REFERENCES') AS read_only,
                (pg_catalog.to_regclass('apollo_platform.restore_activations') IS NULL OR
                    pg_catalog.has_column_privilege(r.oid, pg_catalog.to_regclass('apollo_platform.restore_activations'), 'activated_at', 'SELECT')) AS restore_select
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_catalog.pg_roles r ON r.rolname = ?
            WHERE n.nspname = 'apollo_platform' AND c.relname = 'installation_binding'
            SQL);
        $bindingTable->execute([$role]);
        $tableValues = $bindingTable->fetch(PDO::FETCH_ASSOC);
        if ($tableValues !== ['protected_table' => true, 'binding_select' => true, 'read_only' => true, 'restore_select' => true]) {
            throw new RuntimeException;
        }
        echo json_encode(['runtime_role' => $role, 'app_key_fingerprint' => $keyFingerprint,
            'environment_fingerprint'    => $adoption['fingerprint']], JSON_THROW_ON_ERROR);
    } elseif (in_array($operation, ['inspect-source', 'inspect-target'], true)) {
        echo json_encode(['runtime_role' => $role, 'app_key_fingerprint' => $keyFingerprint], JSON_THROW_ON_ERROR);
    } elseif ($operation === 'pending-activation') {
        echo RestoreActivation::pending($connection) ? "pending\n" : "clear\n";
    } elseif ($operation === 'publication-status') {
        if ($publication === null) {
            throw new RuntimeException;
        }
        echo RestoreActivation::publicationStatus($connection, $restoreId, $snapshotId, $keyFingerprint, $publication)."\n";
    } elseif (in_array($operation, ['verify-target', 'verify-publication', 'activate'], true)) {
        if ($operation === 'verify-target') {
            RestoreActivation::verify($connection, $restoreId, $keyFingerprint);
        } elseif ($operation === 'verify-publication') {
            if ($publication === null) {
                throw new RuntimeException;
            }
            RestoreActivation::verifyPublication($connection, $restoreId, $snapshotId, $keyFingerprint, $publication);
        } else {
            $identity = new RevokeRestoredAccess(new PostgresRestoredAccessStore($connection));
            $activation = new RestoreActivation($connection, $identity, new PostgresRestoredQueue($connection));
            $activation->prepare($restoreId, $keyFingerprint);
            $quarantine = $connection->prepare("SELECT (NOT has_table_privilege(?, 'apollo_platform.restored_job_quarantine', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                AND NOT has_any_column_privilege(?, 'apollo_platform.restored_job_quarantine', 'SELECT,INSERT,UPDATE,REFERENCES'))::int");
            $quarantine->execute([$role, $role]);
            if ($quarantine->fetchColumn() !== 1) {
                throw new RuntimeException;
            }
        }
        $committing = true;
        if (! $connection->commit()) {
            throw new RuntimeException;
        }
        echo "Apollo offline backup control completed.\n";
        exit(0);
    } else {
        $restore = $operation === 'restore';
        $command = [$restore ? 'pg_restore' : 'pg_dump', '--no-password'];
        if ($restore) {
            $archive = $argv[3];
            $archiveInfo = lstat($archive);
            if (! is_array($archiveInfo) || ! is_file($archive) || is_link($archive) ||
                $archiveInfo['nlink'] !== 1 || realpath($archive) !== $archive || $archiveInfo['size'] < 5) {
                throw new RuntimeException;
            }
            // Convert first, then psql wraps the complete SQL plus postconditions
            // in one transaction. A failed identity/privilege check cannot commit.
            array_push($command, '--no-owner', '--file=-');
        } else {
            if (RestoreActivation::pending($connection)) {
                throw new RuntimeException;
            }
            array_push($command, '--format=custom', '--lock-wait-timeout=5s', '--dbname='.$descriptor['database_name']);
        }
        $environment = getenv();
        foreach (array_keys($environment) as $name) {
            if (str_starts_with(strtoupper($name), 'PG')) {
                unset($environment[$name]);
            }
        }
        $environment = array_replace($environment, ['PGHOST' => $control['host'], 'PGPORT' => (string) $control['port'],
            'PGDATABASE'                                     => $descriptor['database_name'], 'PGUSER' => $control['username'], 'PGPASSWORD' => $control['password'],
            'PGSSLMODE'                                      => $control['sslmode'], 'PGCONNECT_TIMEOUT' => '5',
            'PGOPTIONS'                                      => '-c statement_timeout=120000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=15000']);
        $prefix = [];
        $container = getenv('APOLLO_BACKUP_POSTGRES_CONTAINER');
        if ($container !== false) {
            if (! preg_match('/\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}\z/', $container) || $control['host'] !== '127.0.0.1') {
                throw new RuntimeException;
            }
            $endpoint = BackupProcess::run(['docker', 'port', $container, '5432/tcp'], $environment);
            if (trim($endpoint) !== '127.0.0.1:'.$control['port']) {
                throw new RuntimeException;
            }
            $environment['PGPORT'] = '5432';
            $prefix = ['docker', 'exec', '--interactive'];
            foreach (['PGHOST', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGPASSWORD', 'PGSSLMODE', 'PGCONNECT_TIMEOUT', 'PGOPTIONS'] as $name) {
                array_push($prefix, '-e', $name);
            }
            $prefix[] = $container;
        }
        $version = BackupProcess::run([...$prefix, $restore ? 'pg_restore' : 'pg_dump', '--version'], $environment);
        if (! preg_match('/\Apg_(?:dump|restore) \(PostgreSQL\) 16\.[0-9]+[^\r\n]*\r?\n\z/', $version)) {
            throw new RuntimeException;
        }
        if ($restore) {
            $sqlFile = tempnam(dirname($archive), '.apollo-restore-sql-');
            $sqlInfo = is_string($sqlFile) ? lstat($sqlFile) : false;
            try {
                foreach ([$sqlFile] as $temporary) {
                    if (! is_array($sqlInfo) || $sqlInfo['nlink'] !== 1 || ! is_string($temporary) || dirname($temporary) !== dirname($archive) || realpath($temporary) !== $temporary || is_link($temporary)) {
                        throw new RuntimeException;
                    }
                    if (! chmod($temporary, 0600)) {
                        throw new RuntimeException;
                    }
                }
                // Docker processes cannot see host paths: use their stdin/stdout pipes.
                $output = fopen($sqlFile, 'wb');
                if ($output === false) {
                    throw new RuntimeException;
                }
                try {
                    BackupProcess::run([...$prefix, ...$command], $environment, $archive, $output);
                } finally {
                    fclose($output);
                }
                $operator = $connection->quote($descriptor['operator_id']);
                $installation = $connection->quote($descriptor['installation_id']);
                $database = $connection->quote($descriptor['database_name']);
                $runtimeRole = $connection->quote($role);
                $assertion = 'DO $apollo_backup$ BEGIN IF current_database() <> '.$database.
                    ' OR (SELECT count(*) FROM apollo_platform.installation_binding) <> 1'.
                    ' OR NOT EXISTS (SELECT 1 FROM apollo_platform.installation_binding WHERE singleton AND schema_version=1'.
                    ' AND operator_id='.$operator.' AND installation_id='.$installation.'::uuid AND database_name=current_database())'.
                    ' OR NOT has_table_privilege('.$runtimeRole.', \'apollo_platform.installation_binding\', \'SELECT\')'.
                    ' OR has_table_privilege('.$runtimeRole.', \'apollo_platform.installation_binding\', \'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER\')'.
                    ' OR has_any_column_privilege('.$runtimeRole.', \'apollo_platform.installation_binding\', \'INSERT,UPDATE,REFERENCES\')'.
                    ' OR has_schema_privilege('.$runtimeRole.', \'public\', \'CREATE\')'.
                    ' OR has_schema_privilege('.$runtimeRole.', \'apollo_platform\', \'CREATE\')'.
                    ' THEN RAISE EXCEPTION \'Recovery postconditions failed.\'; END IF; END $apollo_backup$;';
                // One input stream contains pg_restore output followed by the trusted
                // postcondition. No paths or credentials need enter the container.
                $registration = RestoreActivation::registrationSql($connection, $restoreId, $snapshotId, $keyFingerprint, $role, $publication);
                $postconditions = "\n".$assertion."\n".$registration."\n";
                if (file_put_contents($sqlFile, $postconditions, FILE_APPEND) !== strlen($postconditions)) {
                    throw new RuntimeException;
                }
                BackupProcess::run([...$prefix, 'psql', '--no-psqlrc', '--no-password', '--quiet', '--single-transaction',
                    '--set=ON_ERROR_STOP=1', '--dbname='.$descriptor['database_name']], $environment, $sqlFile);
            } finally {
                foreach ([$sqlFile] as $temporary) {
                    if (is_string($temporary) && dirname($temporary) === dirname($archive)) {
                        clearstatcache(true, $temporary);
                        $current = lstat($temporary);
                        if (! is_array($sqlInfo) || ! is_array($current) || $current['ino'] !== $sqlInfo['ino'] ||
                            $current['dev'] !== $sqlInfo['dev'] || $current['nlink'] !== 1 || ! is_file($temporary) || is_link($temporary)) {
                            throw new RuntimeException;
                        }
                        if (! unlink($temporary)) {
                            throw new RuntimeException;
                        }
                    }
                }
            }
        } else {
            BackupProcess::run([...$prefix, ...$command], $environment, null, STDOUT);
        }
    }
    $connection->rollBack();
    if ($operation === 'restore') {
        echo "Apollo offline backup control completed.\n";
    }
} catch (Throwable) {
    if ($operation === 'activate' && ! $committing) {
        try {
            if (isset($connection) && $connection->inTransaction() && ! $connection->rollBack()) {
                throw new RuntimeException;
            }
            echo "Apollo offline activation rejected.\n";
            exit(0);
        } catch (Throwable) {
            // Loss of the transaction outcome is handled as uncertainty by the caller.
        }
    }
    fwrite(STDERR, "Apollo offline backup control unavailable.\n");
    exit(1);
}
