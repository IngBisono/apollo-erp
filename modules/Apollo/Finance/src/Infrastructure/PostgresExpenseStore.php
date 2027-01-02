<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\ExpenseStore;
use Apollo\Finance\Application\ExpenseVoid;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Domain\FinanceText;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use stdClass;

final readonly class PostgresExpenseStore implements ExpenseStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function save(string $operator, array $expense): void
    {
        $merchantKey = $expense['merchant'] === null ? null : FinanceText::key($expense['merchant']);
        $receiptKey = $expense['receipt_number'] === null ? null : FinanceText::key($expense['receipt_number']);
        try {
            $this->database->table('apollo_finance_expenses')->insert([
                'operator_id' => $operator,
                ...$expense,
                'merchant_key'       => $merchantKey,
                'receipt_number_key' => $receiptKey,
            ]);
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('That expense receipt is already registered.', FinanceConflict::EXPENSE_RECEIPT_REPEATED);
        }
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->expenses($operator, $branchId)->where('expense.id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->expenses($operator, $branchId);
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where('expense.expense_date', $comparison, $filters[$bound]);
            }
        }
        foreach (['branch_id', 'category', 'currency', 'method'] as $field) {
            if (isset($filters[$field])) {
                $query->where('expense.'.$field, $filters[$field]);
            }
        }
        if (isset($filters['without_receipt'])) {
            $query->whereNull('expense.receipt_number', not: $filters['without_receipt'] === 'false');
        }
        if (isset($filters['status'])) {
            $query->whereNull('void.expense_id', not: $filters['status'] === 'voided');
        }
        $rows = $query->orderByDesc('expense.expense_date')->orderByDesc('expense.registered_at')->orderBy('expense.id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function void(string $operator, string $id, array $void): void
    {
        try {
            $this->database->table('apollo_finance_expense_voids')->insert(['operator_id' => $operator, 'expense_id' => $id, ...$void]);
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('The expense is already voided.');
        }
    }

    private function expenses(string $operator, ?string $branchId): Builder
    {
        return $this->database->table('apollo_finance_expenses as expense')
            ->join('apollo_finance_entries as entry', static function ($join): void {
                $join->on('entry.operator_id', '=', 'expense.operator_id')->on('entry.id', '=', 'expense.entry_id');
            })
            ->leftJoin('apollo_finance_expense_voids as void', static function ($join): void {
                $join->on('void.operator_id', '=', 'expense.operator_id')->on('void.expense_id', '=', 'expense.id');
            })
            ->leftJoin('apollo_finance_entries as void_entry', static function ($join): void {
                $join->on('void_entry.operator_id', '=', 'void.operator_id')->on('void_entry.id', '=', 'void.entry_id');
            })
            ->where('expense.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('expense.branch_id', $branchId))
            ->select(['expense.*', 'entry.number', 'entry.rate', 'void.entry_id as void_entry_id', 'void.void_date', 'void_entry.number as void_number'])
            ->selectRaw(SecondPersonRequest::select(ExpenseVoid::KIND, 'expense'));
    }

    private function snapshot(stdClass $row): array
    {
        $voided = $row->void_entry_id !== null;

        return [
            'id'                    => $row->id,
            'number'                => $row->number,
            'status'                => $voided ? 'voided' : 'registered',
            'revision'              => $voided ? 2 : 1,
            'entry_id'              => $row->entry_id,
            'branch_id'             => $row->branch_id,
            'method'                => $row->method,
            'currency'              => $row->currency,
            'rate'                  => $row->rate,
            'amount'                => $row->amount,
            'expense_date'          => $row->expense_date,
            'category'              => $row->category,
            'description'           => $row->description,
            'recipient'             => $row->recipient,
            'reservation_id'        => $row->reservation_id,
            'reservation_code'      => $row->reservation_code,
            'merchant'              => $row->merchant,
            'receipt_number'        => $row->receipt_number,
            'no_receipt_reason'     => $row->no_receipt_reason,
            'without_receipt'       => $row->receipt_number === null,
            'registered_by_user_id' => (int) $row->registered_by_user_id,
            'registered_at'         => SecondPersonRequest::utc($row->registered_at),
            'void'                  => SecondPersonRequest::read($row->expense_void, $row->void_entry_id, $row->void_number, $row->void_date),
        ];
    }
}
