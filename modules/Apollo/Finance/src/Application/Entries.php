<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

/** Read side of the entries: Apollo knows which ones are its own, the ledger knows what they say. */
final readonly class Entries
{
    public function __construct(private FinanceOperations $operations, private EntryStore $entries, private Ledger $ledger) {}

    public function list(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $result = $this->entries->list($actor->operatorId, $actor->branchId, $filters, $page);
        $result['data'] = $this->present($actor->operatorId, $result['data']);

        return $result;
    }

    public function find(string $id): array
    {
        $actor = $this->operations->reader();
        $entry = $this->entries->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound;

        return $this->present($actor->operatorId, [$entry])[0];
    }

    /** @param list<array<string, mixed>> $entries @return list<array<string, mixed>> */
    private function present(string $operator, array $entries): array
    {
        if ($entries === []) {
            return [];
        }
        $moves = $this->ledger->read((int) $this->entries->company($operator), array_column($entries, 'move_id'));
        $roles = $this->entries->accountRoles($operator);

        return array_map(static function (array $entry) use ($moves, $roles): array {
            $move = $moves[$entry['move_id']];
            unset($entry['move_id']);

            return [...$entry, 'description' => $move['description'], 'lines' => array_map(static fn (array $line): array => [
                'account' => ['role' => $roles[$line['account_id']] ?? null, 'code' => $line['account_code'], 'name' => $line['account_name']],
                'label'   => $line['label'], 'debit' => $line['debit'], 'credit' => $line['credit'], 'amount' => $line['amount'],
            ], $move['lines'])];
        }, $entries);
    }
}
