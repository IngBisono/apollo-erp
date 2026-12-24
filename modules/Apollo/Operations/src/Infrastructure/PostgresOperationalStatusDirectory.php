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
        $rows = $this->database->table('apollo_operations_services as service')
            ->join('apollo_operations_mission_services as assignment', function ($join): void {
                $join->on('assignment.operator_id', '=', 'service.operator_id')
                    ->on('assignment.service_id', '=', 'service.id');
            })
            ->join('apollo_operations_missions as mission', function ($join): void {
                $join->on('mission.operator_id', '=', 'assignment.operator_id')
                    ->on('mission.id', '=', 'assignment.mission_id');
            })
            ->where('service.operator_id', $operator)
            ->whereIn('service.route_id', $routeIds)
            ->get(['service.route_id', 'mission.closed', 'mission.planning_status', 'mission.execution_status']);

        $statuses = [];
        foreach ($rows as $row) {
            $statuses[(string) $row->route_id] = [
                'mission'          => $row->closed ? 'withdrawn' : 'open',
                'planning_status'  => (string) $row->planning_status,
                'execution_status' => (string) $row->execution_status,
            ];
        }

        return $statuses;
    }
}
