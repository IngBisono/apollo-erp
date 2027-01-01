<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Finance\Domain\Fortnight;
use Apollo\Finance\Domain\InvoiceDraft;
use Apollo\Finance\Domain\InvoiceRequest;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Contracts\BillableServices;
use InvalidArgumentException;

/** Internal invoices. A person always issues them, from what the preview showed, and an issued one never changes. */
final readonly class Invoices
{
    private const ENTITY = 'invoice';

    private const ISSUE = ['finance.invoice'];

    public function __construct(
        private FinanceOperations $operations,
        private InvoiceStore $store,
        private BillableServices $services,
        private EntryStore $entries,
        private ExchangeRateStore $rates,
        private PeriodStore $periods,
        private PostEntry $ledger,
        private ActorNames $actors,
        private PaymentTerms $paymentTerms,
    ) {}

    /** @param array{agency_id?: string, customer?: 'direct', currency?: string, branch_id?: string} $filters */
    public function pending(Fortnight $fortnight, array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $services = $this->services->inPeriod($actor->operatorId, $this->branch($actor, $filters['branch_id'] ?? null),
            $fortnight->from, $fortnight->to, $filters['agency_id'] ?? null);
        $invoiced = array_flip($this->store->invoiced($actor->operatorId, array_column($services, 'service_id')));
        $pending = [];
        foreach ($services as $service) {
            if (isset($invoiced[$service['service_id']]) || (isset($filters['customer']) && $service['agency_id'] !== null)
                // A service without a price has no currency yet, so it shows under any of them.
                || (isset($filters['currency']) && ! in_array($service['currency'], [null, $filters['currency']], true))) {
                continue;
            }
            $pending[] = InvoiceDraft::pending($service, InvoiceDraft::obstacle($service));
        }

        return self::page($pending, $page);
    }

    public function preview(InvoiceRequest $request): array
    {
        $actor = $this->operations->reader(self::ISSUE);

        return $this->present($request, ...$this->propose($actor, $request, $this->select($actor, $request)));
    }

    public function issue(string $operationId, InvoiceRequest $request, string $fingerprint): array
    {
        $operation = FinanceOperation::create($operationId, self::ENTITY, 'issued', [...$request->fields(), 'fingerprint' => $fingerprint]);

        $issued = $this->operations->run($operation, self::ISSUE, function (AuthorizedActor $actor) use ($operationId, $request, $fingerprint): array {
            $held = array_values(array_unique(array_column($this->select($actor, $request), 'reservation_id')));
            $this->services->hold($actor->operatorId, $held);
            // Read again: from here on nobody changes these reservations until the invoice is saved.
            $services = $this->select($actor, $request);
            [$draft, $rate, $term, $obstacles] = $this->propose($actor, $request, $services, holdTerms: true);
            if ($obstacles !== [] || $term === null
                || ! hash_equals($draft->fingerprint($request->date, $term['due_date'], $rate, $term['missing']), $fingerprint)
                || array_diff(array_column($draft->lines, 'reservation_id'), $held) !== []) {
                throw new FinanceConflict('The invoice is not the one of the preview.');
            }
            $total = Cents::format($draft->base + $draft->tax);
            $name = (string) $draft->customer['name'];
            $entry = $this->ledger->post(FinanceOperation::derived($operationId, 'entry', 'posted', $operationId, 1, [])->operationId,
                new EntryDraft('sales', $request->date, (string) $draft->currency, mb_substr('Factura interna: '.$name, 0, 200),
                    [EntryLine::debit('receivable', $total, mb_substr($name, 0, 200)), EntryLine::credit('income', $total, 'Servicios')], $draft->branchId));
            $this->store->save($actor->operatorId, [
                'id'              => $operationId, 'entry_id' => $entry['id'], 'status' => 'issued', 'branch_id' => $draft->branchId,
                'customer_type'   => $draft->customer['type'], 'agency_id' => $draft->customer['agency_id'],
                'reservation_id'  => $draft->customer['reservation_id'], 'customer_name' => $name,
                'currency'        => $draft->currency, 'invoice_date' => $request->date->value, 'due_date' => $term['due_date']->value,
                'fortnight_start' => $request->fortnight?->from,
                'base_amount'     => Cents::format($draft->base), 'tax_amount' => Cents::format($draft->tax), 'total_amount' => $total,
                'notice'          => InvoiceDraft::NOTICE, 'issued_by_user_id' => $actor->userId, 'issued_at' => gmdate('c'),
            ], $draft->lines);

            return [null, [...$this->store->find($actor->operatorId, null, $operationId) ?? throw new FinanceConflict, 'revision' => 1]];
        }, operatorWide: false);

        return array_diff_key($issued, ['revision' => true]);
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
        $invoice = $this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound;

        return [...$this->named([$invoice])[0],
            'lines' => array_map(static fn (array $line): array => array_diff_key($line, ['position' => true, 'credit_note_id' => true]), $this->store->lines($actor->operatorId, $id))];
    }

    /** Invoiced services whose reservation says something else today. The invoice stays as it is. */
    public function exceptions(int $page): array
    {
        $actor = $this->operations->reader();
        $changed = $this->services->changedSince($actor->operatorId, $this->store->invoicedRevisions($actor->operatorId, $actor->branchId));
        $lines = $this->store->linesOfReservations($actor->operatorId, $actor->branchId, $changed);
        $current = array_column($this->services->byIds($actor->operatorId, null, array_column($lines, 'service_id')), null, 'service_id');
        $exceptions = [];
        foreach ($lines as $line) {
            $service = $current[$line['service_id']] ?? null;
            $differences = $service === null ? ['removed'] : self::differences($line, $service);
            if ($differences !== []) {
                $exceptions[] = [
                    ...array_intersect_key($line, array_flip(['invoice_id', 'invoice_number', 'service_id', 'type', 'reservation_id', 'reservation_code'])),
                    'differences' => $differences,
                    'invoiced'    => ['customer_name' => $line['customer_name'], ...self::comparable($line, 'total_amount')],
                    'current'     => $service === null ? null : ['customer_name' => $service['agency_name'] ?? $service['holder_name'], ...self::comparable($service, 'amount')],
                ];
            }
        }

        return self::page($exceptions, $page);
    }

    /** @return list<array<string, mixed>> */
    private function select(AuthorizedActor $actor, InvoiceRequest $request): array
    {
        if ($request->serviceIds !== null) {
            $services = $this->services->byIds($actor->operatorId, $actor->branchId, $request->serviceIds);

            return count($services) === count($request->serviceIds) ? $services : throw new FinanceNotFound;
        }
        $fortnight = $request->fortnight ?? throw new InvalidArgumentException('A fortnight is required.');
        $services = $this->services->inPeriod($actor->operatorId, $this->branch($actor, $request->branchId), $fortnight->from, $fortnight->to, $request->agencyId);

        return array_diff($request->noShowIds, array_column($services, 'service_id')) === [] ? $services : throw new FinanceNotFound;
    }

    /**
     * @param  list<array<string, mixed>>  $services
     * @return array{InvoiceDraft, ?string, ?array{due_date: BusinessDate, days: int, missing: bool}, list<string>}
     */
    private function propose(AuthorizedActor $actor, InvoiceRequest $request, array $services, bool $holdTerms = false): array
    {
        $operator = $actor->operatorId;
        $draft = new InvoiceDraft($request, $services, $this->store->invoiced($operator, array_column($services, 'service_id')));
        $foreign = $draft->currency !== null && $draft->currency !== EntryDraft::LOCAL_CURRENCY;
        $rate = $foreign ? $this->rates->approvedOn($operator, $request->date->value)['rate'] ?? null : null;
        $term = $draft->customer === null
            ? null
            : $this->paymentTerms->resolveForInvoice($operator, $request->date, $draft->customer['agency_id'], $holdTerms);

        return [$draft, $rate, $term, array_keys(array_filter([
            'nothing_to_invoice' => $draft->lines === [],
            // A chosen service that cannot be charged is not dropped behind the back of the person.
            'service_not_billable'   => $request->serviceIds !== null && $draft->excluded !== [],
            'customer_unavailable'   => $draft->customer !== null && ($draft->customer['name'] ?? '') === '',
            'rate_missing'           => $foreign && $rate === null,
            'period_not_open'        => ! $this->periods->holdOpen($operator, AccountingMonth::of($request->date)->value),
            'branch_not_provisioned' => $draft->branchId !== null && ! $this->entries->hasBranch($operator, $draft->branchId),
            'ledger_not_provisioned' => $this->entries->company($operator) === null,
        ]))];
    }

    /**
     * @param  ?array{due_date: BusinessDate, days: int, missing: bool}  $term
     * @param  list<string>  $obstacles
     */
    private function present(InvoiceRequest $request, InvoiceDraft $draft, ?string $rate, ?array $term, array $obstacles): array
    {
        $total = $draft->base + $draft->tax;

        return [
            'customer'             => $draft->customer, 'branch_id' => $draft->branchId, 'currency' => $draft->currency,
            'invoice_date'         => $request->date->value,
            'due_date'             => $term === null ? null : $term['due_date']->value,
            'payment_term_days'    => $term === null ? null : $term['days'],
            'payment_term_missing' => $term !== null && $term['missing'],
            'fortnight_start'      => $request->fortnight?->from,
            'base_amount'          => Cents::format($draft->base), 'tax_amount' => Cents::format($draft->tax), 'total_amount' => Cents::format($total),
            'rate'                 => $rate,
            'total_pesos'          => match (true) {
                $rate !== null                                  => Cents::format((new ExchangeRate($rate))->pesos($total)),
                $draft->currency === EntryDraft::LOCAL_CURRENCY => Cents::format($total),
                default                                         => null,
            },
            'notice'      => InvoiceDraft::NOTICE,
            'lines'       => array_map(static fn (array $line): array => array_diff_key($line, ['reservation_revision' => true]), $draft->lines),
            'excluded'    => $draft->excluded, 'obstacles' => $obstacles,
            'fingerprint' => $obstacles === [] && $term !== null
                ? $draft->fingerprint($request->date, $term['due_date'], $rate, $term['missing'])
                : null,
        ];
    }

    private function branch(AuthorizedActor $actor, ?string $requested): ?string
    {
        if ($actor->branchId !== null && $requested !== null && $requested !== $actor->branchId) {
            throw new AccessDenied;
        }

        return $actor->branchId ?? $requested;
    }

    /** @param array<string, mixed> $line @param array<string, mixed> $service @return list<string> */
    private static function differences(array $line, array $service): array
    {
        return array_keys(array_filter([
            'removed'      => $service['removed'],
            'suspended'    => $service['status'] === 'suspended',
            'cancelled'    => $service['status'] === 'cancelled',
            'customer'     => $line['agency_id'] !== $service['agency_id'],
            'holder'       => $line['holder_name'] !== $service['holder_name'],
            'service_date' => $line['service_date'] !== $service['service_date'],
            'description'  => $line['description'] !== $service['description'],
            'quantity'     => $line['quantity'] !== $service['quantity'],
            'amount'       => $line['currency'] !== $service['currency'] || $line['total_amount'] !== $service['amount'],
        ]));
    }

    /** @param array<string, mixed> $record @return array<string, mixed> */
    private static function comparable(array $record, string $amount): array
    {
        return [...array_intersect_key($record, array_flip(['holder_name', 'service_date', 'description', 'quantity', 'currency'])), 'amount' => $record[$amount]];
    }

    /** @param list<array<string, mixed>> $invoices @return list<array<string, mixed>> */
    private function named(array $invoices): array
    {
        $names = $this->actors->lookup(array_values(array_unique(array_column($invoices, 'issued_by_user_id'))));

        return array_map(static fn (array $invoice): array => [...$invoice, 'issued_by_name' => $names[$invoice['issued_by_user_id']] ?? null], $invoices);
    }

    private static function page(array $rows, int $page): array
    {
        return ['data' => array_slice($rows, ($page - 1) * OperationLog::PAGE_SIZE, OperationLog::PAGE_SIZE), 'page' => $page,
            'has_more' => $page < OperationLog::MAX_PAGE && count($rows) > $page * OperationLog::PAGE_SIZE];
    }
}
