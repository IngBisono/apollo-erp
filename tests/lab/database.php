<?php

declare(strict_types=1);

use Apollo\Lab\Application\Zones;
use Apollo\Lab\Domain\ZoneConflict;
use Apollo\Lab\Domain\ZoneNotFound;
use Apollo\Lab\Infrastructure\PostgresZoneRepository;
use Illuminate\Database\QueryException;

require __DIR__.'/support.php';
require $root.'/apps/apollo/lab-bootstrap.php';
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-lab-'), 'Use the disposable runner');
check($database->getDriverName() === 'pgsql' && $database->getDatabaseName() === 'apollo_lab_test', 'Unexpected database');

$database->unprepared(file_get_contents($root.'/modules/Apollo/Lab/database/schema.sql'));
$zones = new Zones(new PostgresZoneRepository($database));
$zone = $zones->create('DB-DEMO', 'Zona de prueba');
check($database->table('apollo_lab_outbox')->count() === 1, 'Creation records one event');
$updated = $zones->update($zone->id, 1, 'DB-DEMO', 'Zona revisada');
check($updated->version === 2, 'Version increases');
fails(fn () => $zones->update($zone->id, 1, 'DB-DEMO', 'Cambio obsoleto'), ZoneConflict::class);
fails(fn () => $zones->create('DB-DEMO', 'Duplicada'), ZoneConflict::class);
fails(fn () => $zones->update('missing', 1, 'MISSING', 'Ausente'), ZoneNotFound::class);
check($database->table('apollo_lab_outbox')->count() === 2, 'Rejected writes produce no events');

// Force a real database failure after the zone write, then prove the whole transaction rolled back.
$database->statement("ALTER TABLE apollo_lab_outbox ADD CONSTRAINT reject_test_event CHECK (payload->>'name' <> 'Fallo deliberado')");
fails(fn () => $zones->create('FAIL', 'Fallo deliberado'), QueryException::class);
fails(fn () => $zones->update($zone->id, 2, 'DB-DEMO', 'Fallo deliberado'), QueryException::class);
check($database->table('apollo_lab_zones')->count() === 1, 'Failed event rolls back create');
check($database->table('apollo_lab_zones')->value('name') === 'Zona revisada', 'Failed event rolls back update');
check($database->table('apollo_lab_zones')->value('version') === 2, 'Rollback preserves version');
$database->statement('ALTER TABLE apollo_lab_outbox DROP CONSTRAINT reject_test_event');
$event = $database->table('apollo_lab_outbox')->where('version', 2)->first();
check(json_decode($event->payload, true, flags: JSON_THROW_ON_ERROR) === $updated->toArray(), 'Event preserves versioned snapshot');
check($event->type === 'lab.zone.updated.v1', 'Event is versioned');
$database->disconnect();
check((new Zones(new PostgresZoneRepository($database)))->list(1)['data'][0]->name === 'Zona revisada', 'New connection reads persisted state');

$database->table('apollo_lab_outbox')->delete();
$database->table('apollo_lab_zones')->delete();
$zones = new Zones(new PostgresZoneRepository($database));
for ($i = 0; $i < 100; $i++) {
    $zones->create('LIMIT-'.$i, 'Zona límite '.$i);
}
fails(fn () => $zones->create('FULL', 'Fuera de límite'), ZoneConflict::class);
check(count($zones->list(1)['data']) === 10 && $zones->list(1)['total'] === 100, 'Pagination and total');
check(count($zones->list(11)['data']) === 0, 'Empty page');
$database->table('apollo_lab_outbox')->delete();
$database->table('apollo_lab_zones')->delete();
$zones->create('DEMO-ESTE', 'Zona Este · ejemplo');
$zones->create('DEMO-NORTE', 'Zona Norte · ejemplo');
$zones->create('DEMO-CIUDAD', 'Zona Ciudad · ejemplo');
echo "Apollo lab PostgreSQL atomicity verified\n";
