<?php

declare(strict_types=1);

namespace Apollo\Operations\Infrastructure;

use Apollo\Reservations\Contracts\OperationalStatusDirectory;
use Illuminate\Database\ConnectionInterface;

final readonly class PostgresOperationalStatusDirectory implements OperationalStatusDirectory
{
    public function __construct(private ConnectionInterface $database) {}

    public function byRouteIds(string $operator, array $routeIds): array
    {
        if ($routeIds === []) {
            return [];
        }

        return $this->queryStatuses($operator, 'service.route_id', $routeIds, 'transfer');
    }

    public function byExcursionReservationIds(string $operator, array $reservationIds): array
    {
        if ($reservationIds === []) {
            return [];
        }

        return $this->queryStatuses($operator, 'service.reservation_id', $reservationIds, 'excursion');
    }

    /**
     * @param  list<string>  $ids
     * @return array<string, array{mission: 'open'|'withdrawn', planning_status: string, execution_status: string}>
     */
    private function queryStatuses(string $operator, string $keyColumn, array $ids, string $serviceType): array
    {
        $rows = $this->database->table('apollo_operations_services as service')
            // A route regularized by an unplanned service is performed by the mission of that service.
            ->leftJoin('apollo_operations_regularizations as link', function ($join): void {
                $join->on('link.operator_id', '=', 'service.operator_id')
                    ->on('link.linked_service_id', '=', 'service.id');
            })
            ->join('apollo_operations_mission_services as assignment', function ($join): void {
                $join->on('assignment.operator_id', '=', 'service.operator_id')
                    ->whereRaw('assignment.service_id = COALESCE(link.service_id, service.id)');
            })
            ->join('apollo_operations_missions as mission', function ($join): void {
                $join->on('mission.operator_id', '=', 'assignment.operator_id')
                    ->on('mission.id', '=', 'assignment.mission_id');
            })
            ->where('service.operator_id', $operator)
            ->where('service.service_type', $serviceType)
            ->whereIn($keyColumn, $ids)
            ->get([$keyColumn.' as key_id', 'mission.closed', 'mission.planning_status', 'mission.execution_status']);

        $statuses = [];
        foreach ($rows as $row) {
            $statuses[(string) $row->key_id] = [
                'mission'          => $row->closed ? 'withdrawn' : 'open',
                'planning_status'  => (string) $row->planning_status,
                'execution_status' => (string) $row->execution_status,
            ];
        }

        return $statuses;
    }
}
