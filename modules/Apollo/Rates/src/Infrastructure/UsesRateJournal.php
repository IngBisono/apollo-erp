<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Illuminate\Database\Query\Builder;
use stdClass;

/** Reads that every rate store answers alike. */
trait UsesRateJournal
{
    private readonly PostgresRateJournal $journal;

    public function atomic(string $operator, string $operationId, callable $work): array
    {
        return $this->journal->atomic($operator, $operationId, $work);
    }

    public function previous(string $operator, string $operationId): ?array
    {
        return $this->journal->previous($operator, $operationId);
    }

    public function history(string $operator, string $id, int $page): array
    {
        return $this->journal->history($operator, $id, $page);
    }

    public function find(string $operator, string $id): ?array
    {
        $row = $this->rates($operator)->where('id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    abstract private function snapshot(stdClass $row): array;

    abstract private function rates(string $operator): Builder;
}
