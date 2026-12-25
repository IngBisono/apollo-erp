<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\Cents;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Credit notes over whole lines of one invoice. Voiding is crediting every line that is left. */
final readonly class CreditNotes
{
    private const REQUEST = ['finance.invoice'];

    public function __construct(
        private FinanceOperations $operations,
        private CreditNoteStore $store,
        private InvoiceStore $invoices,
        private Approvals $approvals,
        private CreditNoteApproval $approval,
        private EntryStore $entries,
        private PeriodStore $periods,
        private ActorNames $actors,
    ) {}

    /** @param ?list<string> $serviceIds Null for every line that is left. */
    public function request(string $operationId, string $invoiceId, ?array $serviceIds, string $reason): array
    {
        if ($serviceIds !== null) {
            sort($serviceIds);
        }
        $operation = FinanceOperation::create($operationId, CreditNoteApproval::KIND, 'requested',
            ['invoice_id' => $invoiceId, 'service_ids' => $serviceIds, 'reason' => $reason]);
        $requested = $this->operations->run($operation, self::REQUEST, function (AuthorizedActor $actor) use ($operationId, $invoiceId, $serviceIds, $reason): array {
            $operator = $actor->operatorId;
            if ($this->invoices->find($operator, $actor->branchId, $invoiceId) === null) {
                throw new FinanceNotFound;
            }
            $lines = $this->invoices->lines($operator, $invoiceId);
            $left = array_filter($lines, static fn (array $line): bool => $line['credit_note_id'] === null);
            $chosen = $serviceIds === null ? $left : array_filter($lines, static fn (array $line): bool => in_array($line['service_id'], $serviceIds, true));
            if ($serviceIds !== null && count($chosen) !== count($serviceIds)) {
                throw new FinanceNotFound;
            }
            if ($chosen === [] || array_filter(array_column($chosen, 'credit_note_id')) !== []) {
                throw new FinanceConflict('A line is credited only once.');
            }
            $sum = static fn (string $field): string => Cents::format(array_sum(array_map(Cents::parse(...), array_column($chosen, $field))));
            $this->store->request($operator, ['id' => $operationId, 'invoice_id' => $invoiceId, 'voids_invoice' => count($chosen) === count($left),
                'base_amount'                      => $sum('base_amount'), 'tax_amount' => $sum('tax_amount'), 'total_amount' => $sum('total_amount')], array_column($chosen, 'position'));
            $this->approvals->request(FinanceOperation::derived($operationId, 'approval', 'requested', $operationId, 1, [])->operationId,
                CreditNoteApproval::KIND, $operationId, 1, $reason, self::REQUEST, operatorWide: false);

            return [null, [...$this->store->find($operator, null, $operationId) ?? throw new FinanceConflict, 'revision' => 1]];
        }, operatorWide: false);

        return array_diff_key($requested, ['revision' => true]);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);
        $result['data'] = $this->named($result['data']);

        return $result;
    }

    public function find(string $id): array
    {
        $actor = $this->operations->reader();
        $note = $this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound;
        $lines = $this->store->lines($actor->operatorId, $id);

        return [...$this->named([$note])[0], 'obstacles' => $note['status'] === 'pending' ? $this->obstacles($actor->operatorId, $note, $lines) : [],
            'lines'                                      => array_map(static fn (array $line): array => array_diff_key($line, ['position' => true, 'credit_note_id' => true]), $lines)];
    }

    /** Why approving it now would be a conflict. @param list<array<string, mixed>> $lines @return list<string> */
    private function obstacles(string $operator, array $note, array $lines): array
    {
        return array_keys(array_filter([
            'already_credited'        => array_filter(array_column($lines, 'credit_note_id')) !== [],
            'period_not_open'         => ! $this->periods->holdOpen($operator, AccountingMonth::of($this->approval->date($note))->value),
            'journal_not_provisioned' => $this->entries->resolve($operator, null, CreditNoteApproval::JOURNAL, [])['journal_id'] === null,
        ]));
    }

    /** @param list<array<string, mixed>> $notes @return list<array<string, mixed>> */
    private function named(array $notes): array
    {
        $names = $this->actors->lookup(array_values(array_unique(array_filter([...array_column($notes, 'requested_by_user_id'), ...array_column($notes, 'decided_by_user_id')]))));

        return array_map(static fn (array $note): array => [...$note, 'requested_by_name' => $names[$note['requested_by_user_id']] ?? null,
            'decided_by_name'                                                             => $names[$note['decided_by_user_id']] ?? null], $notes);
    }
}
