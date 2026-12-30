<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\SupplierInvoiceDraft;
use Apollo\Finance\Domain\SupplierInvoiceRequest;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Parties\Contracts\SupplierDirectory;
use InvalidArgumentException;

/**
 * What the suppliers charge. An invoice that is what was agreed becomes a debt at once; any other waits for a second
 * person. It takes its services as they are that moment: what Operations changes later is an exception, not a block.
 */
final readonly class SupplierInvoices
{
    private const WRITE = ['finance.payable'];

    /** Fields that only the readings carry. */
    private const REQUESTS = ['approval', 'void'];

    public function __construct(
        private FinanceOperations $operations,
        private SupplierInvoiceStore $store,
        private PayableServices $services,
        private SupplierDirectory $suppliers,
        private SupplierDebt $debt,
        private Approvals $approvals,
        private TreasuryRecords $records,
        private ExchangeRateStore $rates,
        private PeriodStore $periods,
        private EntryStore $entries,
        private FinanceClock $clock,
    ) {}

    public function register(string $operationId, SupplierInvoiceRequest $request): array
    {
        $operation = FinanceOperation::create($operationId, SupplierDebt::ENTITY, 'registered', $request->fields());

        return $this->operations->run($operation, self::WRITE, function (AuthorizedActor $actor) use ($operationId, $request): array {
            $operator = $actor->operatorId;
            if ($request->date->value > $this->clock->today()->value) {
                throw new InvalidArgumentException('An invoice cannot come from the future.');
            }
            $supplier = $this->suppliers->supplier($operator, $request->supplierId) ?? throw new FinanceNotFound;
            $services = $this->payable($actor, $request);
            $draft = new SupplierInvoiceDraft($request, $services);
            $described = array_column($this->services->described($operator, $services), null, 'service_id');
            $this->store->save($operator, [
                'id'               => $operationId, 'supplier_id' => $request->supplierId, 'supplier_name' => $supplier['name'] ?? throw new FinanceConflict('The supplier has no name.'),
                'number'           => $request->number, 'number_key' => $request->number === null ? null : SupplierInvoiceRequest::key($request->number), 'branch_id' => $draft->branchId,
                'currency'         => $request->currency, 'invoice_date' => $request->date->value, 'service_count' => count($draft->lines),
                'committed_amount' => Cents::format($draft->committed), 'base_amount' => Cents::format($draft->base), 'tax_amount' => Cents::format($draft->tax),
                'total_amount'     => $request->total, 'needs_approval' => $draft->needsApproval, 'registered_by_user_id' => $actor->userId, 'registered_at' => gmdate('c'),
            ], array_map(static fn (array $line): array => [...$line, 'reservation_code' => $described[$line['service_id']]['reservation_code'],
                'description'                                                            => $described[$line['service_id']]['description']], $draft->lines));
            if ($draft->needsApproval) {
                $this->approvals->request(FinanceOperation::derived($operationId, 'approval', 'requested', $operationId, 1, [])->operationId,
                    SupplierInvoiceApproval::KIND, $operationId, 1, (string) $request->reason, self::WRITE, operatorWide: false);
            } else {
                $this->debt->post($actor, $operationId, $this->store->find($operator, null, $operationId) ?? throw new FinanceConflict, null);
            }

            return [null, array_diff_key($this->store->find($operator, null, $operationId) ?? throw new FinanceConflict, array_flip(self::REQUESTS))];
        }, operatorWide: false);
    }

    /** Only asks for it: another person decides. */
    public function requestVoid(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, SupplierInvoiceVoid::KIND, $id, $expectedRevision, SupplierInvoiceRequest::reason($reason), self::WRITE, operatorWide: false);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);

        return [...$result, 'data' => $this->records->named($result['data'], 'registered_by', self::REQUESTS)];
    }

    public function find(string $id): array
    {
        $actor = $this->operations->reader();
        $operator = $actor->operatorId;
        $invoice = $this->store->find($operator, $actor->branchId, $id) ?? throw new FinanceNotFound;
        $lines = $this->store->lines($operator, $id);
        $changes = in_array($invoice['status'], ['pending', 'registered'], true)
            ? $this->services->changes($operator, $actor->branchId, array_map(static fn (array $line): array => [...$line, 'supplier_id' => $invoice['supplier']['id'], 'currency' => $invoice['currency']], $lines)) : [];

        return [...$this->records->named([$invoice], 'registered_by', self::REQUESTS)[0], 'obstacles' => $invoice['status'] === 'pending' ? $this->obstacles($operator, $invoice) : [],
            'lines'                                                                                   => array_map(static fn (array $line): array => [...$line, 'changes' => $changes[$line['service_id']] ?? []], $lines)];
    }

    /**
     * The services of the request, as long as they are the ones that the person was reading.
     *
     * @return list<array<string, mixed>>
     */
    private function payable(AuthorizedActor $actor, SupplierInvoiceRequest $request): array
    {
        $asked = array_column($request->lines, null, 'service_id');
        $services = $this->services->chosen($actor->operatorId, $actor->branchId, array_keys($asked));
        foreach ($services as $service) {
            $line = $asked[$service['service_id']];
            if (! SupplierInvoiceDraft::isPerformed($service) || $service['supplier_id'] !== $request->supplierId || SupplierInvoiceDraft::obstacle($service) !== null
                || $service['cost']['revision'] !== $line['cost_revision'] || ($service['execution_status'] === 'no_show') !== $line['no_show']) {
                throw new FinanceConflict('A service is not the one of the list.', FinanceConflict::SERVICE_CHANGED);
            }
        }

        return $services;
    }

    /** Why approving it now would be a conflict. @return list<string> */
    private function obstacles(string $operator, array $invoice): array
    {
        return array_keys(array_filter([
            'rate_missing'           => $invoice['currency'] !== EntryDraft::LOCAL_CURRENCY && ($this->rates->approvedOn($operator, $invoice['invoice_date'])['rate'] ?? null) === null,
            'period_not_open'        => ! $this->periods->holdOpen($operator, AccountingMonth::of(BusinessDate::on($invoice['invoice_date']))->value),
            'branch_not_provisioned' => $invoice['branch_id'] !== null && ! $this->entries->hasBranch($operator, $invoice['branch_id']),
            'ledger_not_provisioned' => $this->entries->company($operator) === null,
        ]));
    }
}
