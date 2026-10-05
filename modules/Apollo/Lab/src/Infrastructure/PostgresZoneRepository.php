<?php

declare(strict_types=1);

namespace Apollo\Lab\Infrastructure;

use Apollo\Lab\Application\ZoneRepository;
use Apollo\Lab\Domain\Zone;
use Apollo\Lab\Domain\ZoneConflict;
use Apollo\Lab\Domain\ZoneInput;
use Apollo\Lab\Domain\ZoneNotFound;
use Illuminate\Database\Connection;
use Illuminate\Database\QueryException;
use Illuminate\Support\Str;

final readonly class PostgresZoneRepository implements ZoneRepository
{
    public function __construct(private Connection $database) {}

    public function page(int $page): array
    {
        return $this->database->transaction(function () use ($page): array {
            // The count and rows must describe the same database snapshot.
            $this->database->statement('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
            $rows = $this->database->table('apollo_lab_zones')->orderByDesc('created_at')->orderBy('id')
                ->offset(($page - 1) * 10)->limit(10)->get();

            return [
                'data'  => $rows->map(fn ($row) => new Zone($row->id, $row->code, $row->name, (int) $row->version))->all(),
                'page'  => $page,
                'total' => $this->database->table('apollo_lab_zones')->count(),
            ];
        });
    }

    public function create(ZoneInput $input): Zone
    {
        return $this->save($input);
    }

    public function update(string $id, int $version, ZoneInput $input): Zone
    {
        return $this->save($input, $id, $version);
    }

    private function save(ZoneInput $input, ?string $id = null, int $version = 0): Zone
    {
        try {
            return $this->database->transaction(function () use ($input, $id, $version): Zone {
                $zone = new Zone($id ?? (string) Str::uuid(), $input->code, $input->name, $version + 1);
                $values = ['code' => $zone->code, 'name' => $zone->name, 'version' => $zone->version];
                if ($id === null) {
                    // Serialize creates to enforce the laboratory limit under concurrency.
                    $this->database->statement('LOCK TABLE apollo_lab_zones IN SHARE ROW EXCLUSIVE MODE');
                    if ($this->database->table('apollo_lab_zones')->count() >= 100) {
                        throw new ZoneConflict('El laboratorio admite hasta 100 zonas.');
                    }
                    $this->database->table('apollo_lab_zones')->insert(['id' => $zone->id, ...$values]);
                } else {
                    $changed = $this->database->table('apollo_lab_zones')->where('id', $id)->where('version', $version)->update($values);
                    if ($changed === 0) {
                        if (! $this->database->table('apollo_lab_zones')->where('id', $id)->exists()) {
                            throw new ZoneNotFound('La zona ya no está disponible.');
                        }
                        throw new ZoneConflict('La zona cambió. Actualiza el listado antes de editarla.');
                    }
                }
                $this->database->table('apollo_lab_outbox')->insert([
                    'id'      => (string) Str::uuid(), 'zone_id' => $zone->id, 'version' => $zone->version,
                    'type'    => $id === null ? 'lab.zone.created.v1' : 'lab.zone.updated.v1',
                    'payload' => json_encode($zone->toArray(), JSON_THROW_ON_ERROR),
                ]);

                return $zone;
            });
        } catch (QueryException $exception) {
            if (($exception->errorInfo[0] ?? null) === '23505'
                && str_contains($exception->getMessage(), 'apollo_lab_zones_code_unique')) {
                throw new ZoneConflict('Ya existe una zona con ese código.', previous: $exception);
            }
            throw $exception;
        }
    }
}
