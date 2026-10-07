<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\SecurityEventQueries;
use Apollo\Identity\Application\SecurityEventQueryStore;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;

final readonly class PostgresSecurityEventQueryStore implements SecurityEventQueryStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function events(string $operatorId, int $page): array
    {
        $rows = $this->database->table('apollo_identity_security_events')->where('operator_id', $operatorId)
            ->select(['id', 'user_id', 'event', 'occurred_at'])->orderByDesc('occurred_at')->orderByDesc('id')
            ->offset(($page - 1) * SecurityEventQueries::PAGE_SIZE)->limit(SecurityEventQueries::PAGE_SIZE + 1)->get()->all();
        $data = array_map(fn (object $row): array => ['id' => $row->id, 'user_id' => (int) $row->user_id,
            'event'                                        => $row->event, 'occurred_at' => (new DateTimeImmutable($row->occurred_at))
                ->setTimezone(new DateTimeZone('UTC'))->format('c')], array_slice($rows, 0, SecurityEventQueries::PAGE_SIZE));

        return ['data' => $data, 'page' => $page, 'has_more' => count($rows) > SecurityEventQueries::PAGE_SIZE];
    }
}
