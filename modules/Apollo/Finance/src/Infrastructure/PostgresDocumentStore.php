<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\DocumentStore;
use Apollo\Identity\Contracts\AuthorizedActor;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;

final readonly class PostgresDocumentStore implements DocumentStore
{
    public function __construct(private ConnectionInterface $database, private string $table) {}

    public function exists(string $operator, array $key): bool
    {
        return $this->document($operator, $key)->exists();
    }

    public function add(AuthorizedActor $actor, array $key, string $pdf): void
    {
        $columns = implode(', ', array_keys($key));
        $places = implode(', ', array_fill(0, count($key), '?'));
        $this->database->insert(
            "INSERT INTO {$this->table} (operator_id, {$columns}, pdf, created_by_user_id, created_at) VALUES (?, {$places}, decode(?, 'base64'), ?, ?)",
            [$actor->operatorId, ...array_values($key), base64_encode($pdf), $actor->userId, gmdate('c')],
        );
    }

    public function pdf(string $operator, array $key): string
    {
        $row = $this->document($operator, $key)->selectRaw("encode(pdf, 'base64') AS pdf")->firstOrFail();

        return (string) base64_decode((string) $row->pdf);
    }

    /** @param non-empty-array<string, string|int> $key */
    private function document(string $operator, array $key): Builder
    {
        return $this->database->table($this->table)->where(['operator_id' => $operator, ...$key]);
    }
}
