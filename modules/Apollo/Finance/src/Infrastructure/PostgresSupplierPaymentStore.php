<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Application\SupplierPaymentApproval;
use Apollo\Finance\Application\SupplierPaymentReversal;
use Apollo\Finance\Application\SupplierPaymentStore;
use Apollo\Finance\Domain\TreasuryBox;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresSupplierPaymentStore implements SupplierPaymentStore
{
    private const STATUS = "CASE WHEN reversal.entry_id IS NOT NULL THEN 'reversed' WHEN posted.entry_id IS NOT NULL THEN 'posted'
        WHEN decision.status = 'rejected' THEN 'rejected' ELSE 'pending' END";

    public function __construct(private ConnectionInterface $database) {}

    public function hold(string $operator, array $invoiceIds, array $paymentIds): void
    {
        // Append-only tables: the runtime has no UPDATE privilege for SELECT FOR UPDATE.
        foreach (['supplier_invoice' => $invoiceIds, 'supplier_payment' => $paymentIds] as $kind => $ids) {
            sort($ids, SORT_STRING);
            foreach (array_unique($ids) as $id) {
                $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.finance.'.$kind.'.'.$operator.'.'.$id]);
            }
        }
    }

    public function propose(string $operator, array $payment, array $allocations): void
    {
        $this->database->table('apollo_finance_supplier_payments')->insert(['operator_id' => $operator, 'allocation_count' => count($allocations), ...$payment]);
        if ($allocations !== []) {
            $this->database->table('apollo_finance_supplier_allocations')->insert(array_map(static fn (array $line): array => [
                'operator_id' => $operator, 'payment_id' => $payment['id'], ...$line,
            ], $allocations));
        }
    }

    public function post(string $operator, string $id, array $posting): void
    {
        $this->database->table('apollo_finance_supplier_payment_postings')->insert(['operator_id' => $operator, 'payment_id' => $id, ...$posting]);
    }

    public function reverse(string $operator, string $id, array $reversal): void
    {
        $this->database->table('apollo_finance_supplier_payment_reversals')->insert(['operator_id' => $operator, 'payment_id' => $id, ...$reversal]);
    }

    public function apply(string $operator, array $application): void
    {
        $this->database->table('apollo_finance_supplier_applications')->insert(['operator_id' => $operator, ...$application]);
    }

    public function release(string $operator, array $release): void
    {
        $this->database->table('apollo_finance_supplier_releases')->insert(['operator_id' => $operator, ...$release]);
    }

    public function find(string $operator, ?string $branch, string $id): ?array
    {
        $row = $this->payments($operator, $branch)->where('payment.id', $id)->selectRaw(<<<'SQL'
            (SELECT jsonb_agg(jsonb_build_object('invoice_id', a.invoice_id, 'invoice_number', i.number, 'invoice_date', i.invoice_date::text,
                'invoice_total_amount', i.total_amount::text, 'amount', a.amount::text,
                'settled_before', a.settled_before::text, 'entry_id', app.entry_id, 'release_entry_id', r.entry_id) ORDER BY a.invoice_id)
             FROM apollo_finance_supplier_allocations a
             LEFT JOIN apollo_finance_supplier_applications app ON (app.operator_id, app.payment_id, app.invoice_id) = (a.operator_id, a.payment_id, a.invoice_id)
                AND app.approval_id IS NOT NULL
             JOIN apollo_finance_supplier_invoices i ON i.operator_id = a.operator_id AND i.id = a.invoice_id
             LEFT JOIN apollo_finance_supplier_releases r ON r.operator_id = a.operator_id AND r.application_id = app.id
             WHERE a.operator_id = payment.operator_id AND a.payment_id = payment.id) AS allocations
            SQL)->first();

        return $row === null ? null : [...$this->snapshot($row), 'allocations' => json_decode($row->allocations ?? '[]', true, flags: JSON_THROW_ON_ERROR)];
    }

    public function list(string $operator, ?string $branch, array $filters, int $page): array
    {
        $query = $this->payments($operator, $branch);
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where('payment.payment_date', $comparison, $filters[$bound]);
            }
        }
        foreach (['branch_id', 'supplier_id', 'currency'] as $field) {
            if (isset($filters[$field])) {
                $query->where('payment.'.$field, $filters[$field]);
            }
        }
        if (isset($filters['status'])) {
            $query->whereRaw('('.self::STATUS.') = ?', [$filters['status']]);
        }
        $rows = $query->orderByDesc('payment.payment_date')->orderByDesc('payment.registered_at')->orderBy('payment.id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function pendingCash(string $operator, TreasuryBox $box, string $through): bool
    {
        return $this->database->table('apollo_finance_supplier_payments as p')
            ->join('apollo_finance_approvals as a', static function ($join): void {
                $join->on('a.operator_id', '=', 'p.operator_id')->on('a.id', '=', 'p.approval_id');
            })->where(['p.operator_id' => $operator, 'p.branch_id' => $box->branchId, 'p.method' => 'cash', 'p.currency' => $box->currency, 'a.status' => 'pending'])
            ->where('p.payment_date', '<=', $through)->exists();
    }

    private function activeQuery(string $operator, ?string $invoice, ?string $payment): Builder
    {
        return $this->database->table('apollo_finance_supplier_active as a')->where('a.operator_id', $operator)
            ->when($invoice !== null, static fn (Builder $q): Builder => $q->where('a.invoice_id', $invoice))
            ->when($payment !== null, static fn (Builder $q): Builder => $q->where('a.payment_id', $payment));
    }

    public function appliedAmount(string $operator, ?string $invoice, ?string $payment): string
    {
        return (string) $this->activeQuery($operator, $invoice, $payment)->selectRaw('coalesce(sum(amount), 0.00)::text AS applied')->value('applied');
    }

    public function active(string $operator, ?string $invoice, ?string $payment): array
    {
        return $this->activeQuery($operator, $invoice, $payment)
            ->orderBy('a.id')->get(['a.id', 'a.invoice_id', 'a.payment_id', 'a.amount', 'a.application_date', 'a.entry_id'])
            ->map(static fn (stdClass $row): array => (array) $row)->all();
    }

    public function pendingRelease(string $operator, array $ids): bool
    {
        return $ids !== [] && $this->database->table('apollo_finance_approvals')
            ->where(['operator_id' => $operator, 'kind' => 'supplier_application_release', 'status' => 'pending'])
            ->whereIn('subject_id', $ids)->exists();
    }

    public function applications(string $operator, ?string $branch, array $filters, int $page): array
    {
        $query = $this->database->table('apollo_finance_supplier_applications as a')
            ->join('apollo_finance_supplier_invoices as i', static function ($join): void {
                $join->on('i.operator_id', '=', 'a.operator_id')->on('i.id', '=', 'a.invoice_id');
            })
            ->join('apollo_finance_supplier_payments as p', static function ($join): void {
                $join->on('p.operator_id', '=', 'a.operator_id')->on('p.id', '=', 'a.payment_id');
            })
            ->join('apollo_finance_supplier_payment_postings as t', static function ($join): void {
                $join->on('t.operator_id', '=', 'a.operator_id')->on('t.payment_id', '=', 'a.payment_id');
            })
            ->join('apollo_finance_entries as payment', static function ($join): void {
                $join->on('payment.operator_id', '=', 'a.operator_id')->on('payment.id', '=', 't.entry_id');
            })
            ->join('apollo_finance_entries as entry', static function ($join): void {
                $join->on('entry.operator_id', '=', 'a.operator_id')->on('entry.id', '=', 'a.entry_id');
            })
            ->leftJoin('apollo_finance_supplier_releases as r', static function ($join): void {
                $join->on('r.operator_id', '=', 'a.operator_id')->on('r.application_id', '=', 'a.id');
            })
            ->leftJoin('apollo_finance_entries as inverse', static function ($join): void {
                $join->on('inverse.operator_id', '=', 'a.operator_id')->on('inverse.id', '=', 'r.entry_id');
            })
            ->where('a.operator_id', $operator)
            ->when($branch !== null, static fn (Builder $q): Builder => $q->where('p.branch_id', $branch)->where('p.cross_branch', false)->whereRaw('apollo_finance_local_payment(p.operator_id, p.id, p.branch_id)')->where('i.branch_id', $branch))
            ->select(['a.id', 'a.invoice_id', 'i.number as invoice_number', 'i.invoice_date', 'a.payment_id', 'payment.number as payment_number',
                'p.payment_date', 'p.currency', 'a.amount', 'a.application_date', 'a.entry_id', 'entry.number as entry_number', 'a.actor_user_id as applied_by_user_id',
                'a.created_at', 'a.approval_id', 'r.entry_id as inverse_id', 'inverse.number as inverse_number', 'r.release_date'])
            ->selectRaw(<<<'SQL'
                CASE WHEN EXISTS (SELECT 1 FROM apollo_finance_supplier_invoice_voids v WHERE (v.operator_id, v.invoice_id) = (a.operator_id, a.invoice_id))
                    THEN 0.00 ELSE i.total_amount - coalesce((SELECT sum(x.amount) FROM apollo_finance_supplier_active x
                        WHERE (x.operator_id, x.invoice_id) = (a.operator_id, a.invoice_id)), 0) END AS invoice_balance,
                CASE WHEN EXISTS (SELECT 1 FROM apollo_finance_supplier_payment_reversals v WHERE (v.operator_id, v.payment_id) = (a.operator_id, a.payment_id))
                    THEN 0.00 ELSE p.amount - coalesce((SELECT sum(x.amount) FROM apollo_finance_supplier_active x
                        WHERE (x.operator_id, x.payment_id) = (a.operator_id, a.payment_id)), 0) END AS unapplied_amount,
                (SELECT to_jsonb(q) FROM apollo_finance_supplier_release_requests s
                    JOIN apollo_finance_approvals q ON (q.operator_id, q.id) = (s.operator_id, s.approval_id)
                    WHERE (s.operator_id, s.application_id) = (a.operator_id, a.id)
                    ORDER BY q.status = 'rejected', q.requested_at DESC, q.id LIMIT 1) AS request
                SQL);
        foreach (['payment_id', 'invoice_id', 'id'] as $field) {
            if (isset($filters[$field])) {
                $query->where('a.'.$field, $filters[$field]);
            }
        }
        $rows = $query->orderByDesc('a.created_at')->orderByDesc('entry.move_id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map(static function (stdClass $row): array {
            $released = $row->inverse_id !== null;
            $release = SecondPersonRequest::read($row->request, $row->inverse_id, $row->inverse_number, $row->release_date);
            $cause = json_decode($row->request ?? 'null', true, flags: JSON_THROW_ON_ERROR)['kind'] ?? null;

            return ['id'             => $row->id, 'status' => $released ? 'released' : 'applied', 'revision' => $released ? 2 : 1,
                'origin'             => $row->approval_id === null ? 'advance' : 'allocation', 'invoice_id' => $row->invoice_id,
                'invoice_number'     => $row->invoice_number, 'invoice_date' => $row->invoice_date, 'payment_id' => $row->payment_id,
                'payment_number'     => $row->payment_number, 'payment_date' => $row->payment_date, 'currency' => $row->currency,
                'amount'             => $row->amount, 'application_date' => $row->application_date, 'entry_id' => $row->entry_id, 'entry_number' => $row->entry_number,
                'applied_by_user_id' => (int) $row->applied_by_user_id, 'applied_at' => SecondPersonRequest::utc($row->created_at),
                'invoice_balance'    => $row->invoice_balance, 'unapplied_amount' => $row->unapplied_amount,
                'release_kind'       => $cause, 'release' => $release];
        })->all(), $page);
    }

    public function affected(string $operator, string $approvalId): array
    {
        return $this->database->table('apollo_finance_supplier_release_requests as q')
            ->join('apollo_finance_supplier_applications as a', static function ($join): void {
                $join->on('a.operator_id', '=', 'q.operator_id')->on('a.id', '=', 'q.application_id');
            })
            ->join('apollo_finance_supplier_invoices as i', static function ($join): void {
                $join->on('i.operator_id', '=', 'a.operator_id')->on('i.id', '=', 'a.invoice_id');
            })
            ->join('apollo_finance_supplier_payments as p', static function ($join): void {
                $join->on('p.operator_id', '=', 'a.operator_id')->on('p.id', '=', 'a.payment_id');
            })
            ->where('q.operator_id', $operator)->where('q.approval_id', $approvalId)->orderBy('a.id')
            ->get(['a.id', 'a.invoice_id', 'i.number as invoice_number', 'i.invoice_date', 'a.payment_id', 'p.payment_date', 'p.amount as payment_amount',
                'a.amount', 'a.application_date', 'a.entry_id'])
            ->map(static fn (stdClass $row): array => (array) $row)->all();
    }

    private function payments(string $operator, ?string $branch): Builder
    {
        $of = static fn (string $table, string $own, string $other): callable => static function ($join) use ($table, $own, $other): void {
            $join->on($table.'.operator_id', '=', 'payment.operator_id')->on($table.'.'.$own, '=', $other);
        };

        return $this->database->table('apollo_finance_supplier_payments as payment')
            ->leftJoin('apollo_finance_approvals as decision', $of('decision', 'id', 'payment.approval_id'))
            ->leftJoin('apollo_finance_supplier_payment_postings as posted', $of('posted', 'payment_id', 'payment.id'))
            ->leftJoin('apollo_finance_entries as entry', $of('entry', 'id', 'posted.entry_id'))
            ->leftJoin('apollo_finance_supplier_payment_reversals as reversal', $of('reversal', 'payment_id', 'payment.id'))
            ->leftJoin('apollo_finance_entries as inverse', $of('inverse', 'id', 'reversal.entry_id'))
            ->where('payment.operator_id', $operator)
            ->when($branch !== null, static fn (Builder $q): Builder => $q->where('payment.branch_id', $branch)->where('payment.cross_branch', false)->whereRaw('apollo_finance_local_payment(payment.operator_id, payment.id, payment.branch_id)'))
            ->select(['payment.*', 'posted.entry_id', 'entry.number', 'entry.rate', 'reversal.entry_id as inverse_id', 'inverse.number as inverse_number', 'inverse.entry_date as inverse_date'])
            ->selectRaw(self::STATUS.' AS status')
            ->selectRaw(SecondPersonRequest::select(SupplierPaymentApproval::KIND, 'payment'))
            ->selectRaw(SecondPersonRequest::select(SupplierPaymentReversal::KIND, 'payment'));
    }

    private function snapshot(stdClass $row): array
    {
        return [
            'id'                    => $row->id, 'status' => $row->status, 'revision' => 1 + (int) ($row->entry_id !== null) + (int) ($row->inverse_id !== null),
            'supplier'              => ['id' => $row->supplier_id, 'name' => $row->supplier_name], 'branch_id' => $row->branch_id, 'method' => $row->method,
            'payment_date'          => $row->payment_date, 'currency' => $row->currency, 'amount' => $row->amount, 'reference' => $row->reference,
            'approval_id'           => $row->approval_id, 'entry_id' => $row->entry_id, 'entry_number' => $row->number, 'rate' => $row->rate,
            'registered_by_user_id' => (int) $row->registered_by_user_id, 'registered_at' => SecondPersonRequest::utc($row->registered_at),
            'approval'              => SecondPersonRequest::read($row->supplier_payment, $row->entry_id, $row->number, $row->entry_id === null ? null : $row->payment_date),
            'reversal'              => SecondPersonRequest::read($row->supplier_payment_reversal, $row->inverse_id, $row->inverse_number, $row->inverse_date),
        ];
    }
}
