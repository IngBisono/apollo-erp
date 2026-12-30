<?php

declare(strict_types=1);

use Apollo\Finance\Infrastructure\Aureus\AureusMigrations;
use Dotenv\Dotenv;
use Illuminate\Cache\CacheServiceProvider;
use Illuminate\Config\Repository;
use Illuminate\Database\Capsule\Manager;
use Illuminate\Database\Migrations\DatabaseMigrationRepository;
use Illuminate\Database\Migrations\Migrator;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Filesystem\FilesystemServiceProvider;
use Illuminate\Foundation\Application;
use Illuminate\Support\Facades\Facade;
use Illuminate\Translation\TranslationServiceProvider;

// A separate, short-lived control process. Never boot Aureus providers with the
// provisioning principal or pass its credentials to the HTTP application.
try {
    if (PHP_SAPI !== 'cli' || count($argv) !== 2 || getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $root = dirname(__DIR__, 5);
    require $root.'/apps/core/vendor/autoload.php';
    require $root.'/modules/Apollo/Finance/src/Infrastructure/Aureus/AureusMigrations.php';
    $descriptor = json_decode((string) getenv('APOLLO_RUNTIME_CONTEXT'), true, flags: JSON_THROW_ON_ERROR);
    $file = $argv[1];
    $info = lstat($file);
    if (! is_array($info) || ! is_file($file) || is_link($file) || $info['nlink'] !== 1 ||
        $info['size'] > 16384 || realpath($file) !== $file) {
        throw new RuntimeException;
    }
    $control = json_decode((string) file_get_contents($file), true, flags: JSON_THROW_ON_ERROR);
    $keys = array_keys($control);
    sort($keys);
    if ($keys !== ['host', 'password', 'port', 'sslmode', 'username'] ||
        ! is_string($control['host']) || ! preg_match('/\A[A-Za-z0-9._:-]{1,253}\z/', $control['host']) ||
        ! is_string($control['username']) || ! preg_match('/\A[A-Za-z_][A-Za-z0-9_$]{0,62}\z/', $control['username']) ||
        ! is_string($control['password']) || $control['password'] === '' ||
        ! is_int($control['port']) || $control['port'] < 1 || $control['port'] > 65535 ||
        ! in_array($control['sslmode'], ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'], true)) {
        throw new RuntimeException;
    }
    $runtime = Dotenv::parse((string) file_get_contents($descriptor['runtime_root'].'/environment/.env.apollo'));
    if ($runtime['DB_HOST'] !== $control['host'] || (int) $runtime['DB_PORT'] !== $control['port'] ||
        $runtime['DB_USERNAME'] === $control['username']) {
        throw new RuntimeException;
    }
    // Facades require a Foundation application. This control container is never
    // bootstrapped: no configured Aureus or Apollo providers receive its role.
    $controlApplication = new Application($root.'/apps/core');
    $controlApplication->instance('config', new Repository([
        'app'        => ['locale' => 'es', 'fallback_locale' => 'en'],
        'permission' => require $root.'/apps/core/config/permission.php',
        'cache'      => ['default' => 'database', 'stores' => ['database' => [
            'driver'          => 'database', 'connection' => 'default', 'table' => 'cache',
            'lock_connection' => 'default', 'lock_table' => 'cache_locks',
        ]]],
    ]));
    $capsule = new Manager($controlApplication);
    $capsule->addConnection(['driver' => 'pgsql', 'host' => $control['host'], 'port' => $control['port'],
        'database'                    => $descriptor['database_name'], 'username' => $control['username'],
        'password'                    => $control['password'], 'sslmode' => $control['sslmode'], 'charset' => 'utf8',
        'prefix'                      => '', 'search_path' => 'public']);
    $capsule->setAsGlobal();
    $controlApplication->instance('db', $capsule->getDatabaseManager());
    $controlApplication->bind('db.schema', fn () => $capsule->getConnection()->getSchemaBuilder());
    Facade::setFacadeApplication($controlApplication);
    $controlApplication->register(CacheServiceProvider::class);
    $controlApplication->register(FilesystemServiceProvider::class);
    $controlApplication->register(TranslationServiceProvider::class);
    $connection = $capsule->getConnection();
    $owner = $connection->selectOne('SELECT current_database() AS db, current_user = pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = current_database()');
    $binding = $connection->select('SELECT schema_version, operator_id, installation_id::text, database_name::text FROM apollo_platform.installation_binding LIMIT 2');
    if ($owner->db !== $descriptor['database_name'] || $owner->owner !== true || count($binding) !== 1 ||
        (array) $binding[0] !== ['schema_version' => 1, 'operator_id' => $descriptor['operator_id'],
            'installation_id'                     => $descriptor['installation_id'], 'database_name' => $descriptor['database_name']]) {
        throw new RuntimeException;
    }
    $repository = new DatabaseMigrationRepository($capsule->getDatabaseManager(), 'migrations');
    $migrator = new Migrator($repository, $capsule->getDatabaseManager(), new Filesystem);
    $paths = [
        $root.'/apps/core/database/migrations/0001_01_01_000000_create_users_table.php',
        $root.'/apps/core/database/migrations/0001_01_01_000001_create_cache_table.php',
        $root.'/apps/core/database/migrations/0001_01_01_000002_create_jobs_table.php',
        $root.'/apps/core/database/migrations/2024_11_04_132945_create_permission_tables.php',
        $root.'/apps/core/database/migrations/2024_11_26_053234_add_resource_permission_column_to_users_table.php',
        $root.'/apps/core/plugins/webkul/fields/database/migrations/2024_11_13_052541_create_custom_fields_table.php',
        $root.'/apps/core/plugins/webkul/support/database/migrations/2024_12_06_061927_create_currencies_table.php',
        $root.'/apps/core/plugins/webkul/support/database/migrations/2024_12_10_092657_create_companies_table.php',
        $root.'/apps/core/plugins/webkul/support/database/migrations/2024_12_10_100944_create_user_allowed_companies_table.php',
        $root.'/apps/core/plugins/webkul/partners/database/migrations/2024_12_11_101127_create_partners_titles_table.php',
        $root.'/apps/core/plugins/webkul/partners/database/migrations/2024_12_11_101127_create_partners_industries_table.php',
        $root.'/apps/core/plugins/webkul/partners/database/migrations/2024_12_11_101220_create_partners_partners_table.php',
        $root.'/apps/core/plugins/webkul/chatter/database/migrations/2024_12_11_101222_create_chatter_followers_table.php',
        $root.'/apps/core/plugins/webkul/security/database/migrations/2024_12_10_101127_add_default_company_id_column_to_users_table.php',
        $root.'/apps/core/plugins/webkul/security/database/migrations/2024_12_13_130906_add_partner_id_to_users_table.php',
        $root.'/apps/core/plugins/webkul/security/database/migrations/2025_08_01_073954_alter_users_table.php',
        $root.'/apps/core/plugins/webkul/security/database/migrations/2025_08_21_101646_alter_users_table.php',
        $root.'/apps/core/plugins/webkul/security/database/migrations/2026_01_23_074142_add_multi_factor_auth_columns_in_users_table.php',
        // The ledger tables of AureusERP and what they reference.
        $root.'/apps/core/database/migrations/2022_12_14_083707_create_settings_table.php',
        ...array_map(static fn (string $file): string => $root.'/apps/core/plugins/webkul/support/database/migrations/'.$file.'.php', [
            '2024_12_10_092651_create_countries_table', '2024_12_10_092657_create_states_table', '2024_12_10_101420_create_banks_table',
            '2024_12_12_114620_create_activity_plans_table', '2024_12_12_115256_create_activity_types_table',
            '2025_01_03_105625_create_unit_of_measure_categories_table', '2025_01_03_105627_create_unit_of_measures_table',
            '2025_01_09_111545_create_utm_mediums_table', '2025_01_09_114324_create_utm_sources_table', '2025_01_10_094256_create_utm_stages_table',
            '2025_01_10_094325_create_utm_campaigns_table', '2026_08_03_120000_create_sequences_table']),
        $root.'/apps/core/plugins/webkul/partners/database/migrations/2024_12_11_101420_create_partners_bank_accounts_table.php',
        $root.'/apps/core/plugins/webkul/chatter/database/migrations/2024_12_23_062355_create_chatter_messages_table.php',
        ...AureusMigrations::files($root.'/apps/core'),
        $root.'/modules/Apollo/Identity/database/migrations',
        $root.'/modules/Apollo/Catalog/database/migrations',
        $root.'/modules/Apollo/Parties/database/migrations',
        $root.'/modules/Apollo/Rates/database/migrations',
        $root.'/modules/Apollo/Reservations/database/migrations',
        $root.'/modules/Apollo/Excursions/database/migrations',
        $root.'/modules/Apollo/Operations/database/migrations',
        $root.'/modules/Apollo/Finance/database/migrations',
    ];
    $role = $runtime['DB_USERNAME'];
    if (! preg_match('/\A[A-Za-z_][A-Za-z0-9_$]{0,62}\z/', $role)) {
        throw new RuntimeException;
    }
    $role = '"'.str_replace('"', '""', $role).'"';
    $connection->transaction(function () use ($connection, $repository, $migrator, $paths, $role, $root): void {
        // Concurrent upgrades cannot interleave migrations or publish half a batch.
        $connection->statement("SET LOCAL lock_timeout = '5s'");
        $connection->select('SELECT pg_advisory_xact_lock(1095782476)');
        if (! $repository->repositoryExists()) {
            $repository->createRepository();
        }
        $migrator->run($paths);
        // Grants are explicit and table-scoped, in the same atomic batch.
        // The immutable binding and migration history remain read-only to runtime.
        $tables = ['users', 'password_reset_tokens', 'sessions', 'cache', 'cache_locks', 'jobs', 'job_batches', 'failed_jobs',
            'apollo_identity_memberships', 'apollo_identity_security_events', 'apollo_identity_membership_changes',
            'apollo_identity_mfa_recovery_states', 'apollo_identity_mfa_recovery_grants',
            'apollo_identity_mfa_recovery_challenges',
            'partners_partners', 'chatter_followers'];
        foreach ($tables as $table) {
            $connection->statement('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.'.$table.' TO '.$role);
        }
        $connection->statement('GRANT SELECT, INSERT, UPDATE ON TABLE public.apollo_catalog_zones, public.apollo_catalog_places TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (zone_id, ends_on) ON TABLE public.apollo_catalog_place_zones TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_catalog_changes TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (active, revision, reference_policy, services) ON TABLE public.apollo_parties_profiles TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_parties_changes TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (origin_id, zone_id, mode, vehicle, max_passengers, charge_unit, currency, amount, starts_on, ends_on, agency_id, active, applies_both_directions, child_amount, infant_amount, revision) ON TABLE public.apollo_rates_transfers TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_rates_transfer_changes TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (excursion_id, shift_id, agency_id, charge_unit, currency, amount, child_amount, infant_amount, max_passengers, unit_name, unit_capacity, starts_on, ends_on, active, revision) ON TABLE public.apollo_rates_excursions TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_rates_excursion_changes TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (supplier_id, origin_id, zone_id, mode, vehicle, max_passengers, charge_unit, currency, amount, child_amount, infant_amount, starts_on, ends_on, applies_both_directions, active, revision) ON TABLE public.apollo_rates_supplier_transfers TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (supplier_id, excursion_id, shift_id, charge_unit, currency, amount, child_amount, infant_amount, max_passengers, unit_name, unit_capacity, starts_on, ends_on, active, revision) ON TABLE public.apollo_rates_supplier_excursions TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_rates_supplier_transfer_changes, public.apollo_rates_supplier_excursion_changes TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (holder_name, email, phone, adults, children, infants, language, public_notes, internal_notes, source, agency_id, contact_id, agency_reference, representative_user_id, status, status_reason, revision) ON TABLE public.apollo_reservations TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.apollo_reservation_members TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (position, origin_id, destination_id, kind, mode, scheduled_at, business_date, flight, flight_departure_at, lead_name, adults, children, infants, zone_id, rate_status, rate_id, rate_revision, rate_amount, rate_child_amount, rate_infant_amount, rate_charge_unit, rate_currency, rate_vehicle, rate_max_passengers, total_amount, total_status) ON TABLE public.apollo_reservation_routes TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (excursion_id, excursion_name, service_date, shift_id, shift_name, shift_time, lodging_id, supplier_id, details, pickup_time, pickup_location, pickup_instructions, pickup_configuration_id, pickup_configuration_revision, pickup_configured_time, pickup_configured_location, pickup_time_overridden, pickup_location_overridden, rate_status, rate_id, rate_revision, rate_charge_unit, rate_currency, rate_amount, rate_child_amount, rate_infant_amount, rate_max_passengers, rate_unit_name, rate_unit_capacity, rate_units, rate_lines, total_amount, total_status) ON TABLE public.apollo_reservation_excursions TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (last_number) ON TABLE public.apollo_reservation_sequences TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_reservation_changes TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_reservation_voucher_issues TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_reservation_voucher_requests TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_reservation_voucher_settings TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (name, description, active, duration_minutes, transport_included, children_allowed, infants_allowed, min_passengers, max_passengers, weekdays, seasons, closed_dates, supplier_ids, revision) ON TABLE public.apollo_excursions TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (position, name, departure_time, active) ON TABLE public.apollo_excursion_shifts TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (place_id, shift_id, supplier_id, pickup_time, location, instructions, active, revision) ON TABLE public.apollo_excursion_pickups TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_excursion_changes TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_operations_services, public.apollo_operations_mission_services, public.apollo_operations_mission_stops TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (planning_status, execution_status, route_changed, closed, closed_cause, closed_scheduled_at, assignment_kind, supplier_id, driver_name, vehicle_label, driver_id, vehicle_id, no_show_evidence, revision) ON TABLE public.apollo_operations_missions TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_operations_mission_events, public.apollo_operations_service_costs TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_operations_cost_repeats TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (name, phone, languages, license_expires_on, active, unavailability, revision) ON TABLE public.apollo_operations_drivers TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (name, plate, vehicle_type, passenger_capacity, luggage_capacity, active, unavailability, revision) ON TABLE public.apollo_operations_vehicles TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_operations_fleet_changes TO '.$role);
        $connection->statement('GRANT SELECT, INSERT ON TABLE public.apollo_operations_unplanned_services, public.apollo_operations_regularization_events TO '.$role);
        $connection->statement('GRANT SELECT, INSERT, UPDATE (status, resolution, linked_service_id, revision) ON TABLE public.apollo_operations_regularizations TO '.$role);
        foreach (require $root.'/modules/Apollo/Finance/database/runtime-grants.php' as $grant) {
            $connection->statement('GRANT '.$grant.' TO '.$role);
        }
        foreach (['users_id_seq', 'jobs_id_seq', 'failed_jobs_id_seq', 'partners_partners_id_seq', 'chatter_followers_id_seq'] as $sequence) {
            $connection->statement('GRANT USAGE, SELECT ON SEQUENCE public.'.$sequence.' TO '.$role);
        }
        foreach (['custom_fields', 'currencies', 'companies', 'user_allowed_companies', 'partners_titles', 'partners_industries',
            'roles', 'permissions', 'model_has_roles', 'model_has_permissions', 'role_has_permissions'] as $table) {
            $connection->statement('GRANT SELECT ON TABLE public.'.$table.' TO '.$role);
        }
    });
    echo "Apollo deployment migrations completed.\n";
} catch (Throwable) {
    fwrite(STDERR, "Apollo deployment migrations unavailable.\n");
    exit(1);
}
