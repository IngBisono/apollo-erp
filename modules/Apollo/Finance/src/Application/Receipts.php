<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\ReceiptDraft;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Reservations\Contracts\BillableServices;
use InvalidArgumentException;

/** Money received from customers. It waits as an advance until somebody applies it: nothing is applied on its own. */
final readonly class Receipts
{
    private const WRITE = ['finance.treasury'];

    public function __construct(
        private FinanceOperations $operations,
        private ReceiptStore $store,
        private PostEntry $ledger,
        private Approvals $approvals,
        private AgencyDirectory $agencies,
        private BillableServices $services,
        private ActorNames $actors,
        private FinanceClock $clock,
    ) {}

    public function register(string $operationId, ReceiptDraft $draft): array
    {
        return $this->operations->run(FinanceOperation::create($operationId, ReceiptReversal::ENTITY, 'registered', $draft->fields()), self::WRITE,
            function (AuthorizedActor $actor) use ($operationId, $draft): array {
                if ($actor->branchId !== null && $actor->branchId !== $draft->branchId) {
                    throw new AccessDenied;
                }
                if ($draft->date->value > $this->clock->today()->value) {
                    throw new InvalidArgumentException('Money cannot be received in the future.');
                }
                $name = $this->customer($actor, $draft);
                $box = ReceiptDraft::box($draft->method, $draft->currency);
                $entry = $this->ledger->post(FinanceOperation::derived($operationId, 'entry', 'posted', $operationId, 1, [])->operationId,
                    new EntryDraft($box, $draft->date, $draft->currency, mb_substr('Cobro de '.$name, 0, 200), [
                        EntryLine::debit($box, $draft->amount, mb_substr($draft->reference ?? $name, 0, 200)),
                        EntryLine::credit(ReceiptDraft::ADVANCES, $draft->amount, mb_substr($name, 0, 200)),
                    ], $draft->branchId));
                $this->store->save($actor->operatorId, ['id' => $operationId, 'entry_id' => $entry['id'], ...$draft->fields(), 'customer_name' => $name,
                    'registered_by_user_id'                  => $actor->userId, 'registered_at' => gmdate('c')]);

                $receipt = $this->store->find($actor->operatorId, null, $operationId) ?? throw new FinanceConflict;

                // A new receipt has no reversal: only the detail talks about it.
                return [null, array_diff_key($receipt, ['reversal' => true])];
            }, operatorWide: false);
    }

    /** @return list<array{branch_id: string}> Where the money can enter. */
    public function branches(): array
    {
        $actor = $this->operations->reader();

        return array_map(static fn (string $branch): array => ['branch_id' => $branch], $this->store->branches($actor->operatorId, $actor->branchId));
    }

    /** @return array{reservation_id: string, reservation_code: string, holder_name: string, branch_id: ?string} */
    public function directSale(string $code): array
    {
        $actor = $this->operations->reader(self::WRITE);

        return $this->services->directSale($actor->operatorId, $actor->branchId, $code) ?? throw new FinanceNotFound;
    }

    /** Only asks for it: another person decides. */
    public function requestReversal(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, ReceiptReversal::KIND, $id, $expectedRevision, $reason, self::WRITE, operatorWide: false);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        if ($actor->branchId !== null && ($filters['branch_id'] ?? $actor->branchId) !== $actor->branchId) {
            throw new AccessDenied;
        }
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);
        $result['data'] = $this->named($result['data']);

        return $result;
    }

    public function find(string $id): array
    {
        $actor = $this->operations->reader();

        return $this->named([$this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound])[0];
    }

    private function customer(AuthorizedActor $actor, ReceiptDraft $draft): string
    {
        if ($draft->agencyId !== null) {
            // Money owed by an agency that is no longer active is still received.
            $name = ($this->agencies->agency($actor->operatorId, $draft->agencyId) ?? throw new FinanceNotFound)['name'] ?? '';

            return trim($name) !== '' ? $name : throw new FinanceConflict('The agency has no name.');
        }
        $owner = $this->services->customer($actor->operatorId, $actor->branchId, (string) $draft->reservationId) ?? throw new FinanceNotFound;

        return $owner['agency_id'] === null ? $owner['holder_name'] : throw new FinanceConflict('The reservation belongs to an agency.');
    }

    /** @param list<array<string, mixed>> $receipts @return list<array<string, mixed>> */
    private function named(array $receipts): array
    {
        $names = $this->actors->lookup(array_values(array_unique(array_filter([...array_column($receipts, 'registered_by_user_id'),
            ...array_column(array_filter(array_column($receipts, 'reversal')), 'requested_by_user_id'), ...array_column(array_filter(array_column($receipts, 'reversal')), 'decided_by_user_id')]))));

        return array_map(static fn (array $receipt): array => [...$receipt, 'registered_by_name' => $names[$receipt['registered_by_user_id']] ?? null,
            'reversal'                                                                           => $receipt['reversal'] === null ? null : [...$receipt['reversal'], 'requested_by_name' => $names[$receipt['reversal']['requested_by_user_id']] ?? null,
                'decided_by_name'                                                                                                                                                        => $names[$receipt['reversal']['decided_by_user_id']] ?? null]], $receipts);
    }
}
