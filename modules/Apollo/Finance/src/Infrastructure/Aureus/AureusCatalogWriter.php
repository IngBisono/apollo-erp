<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure\Aureus;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\LedgerCatalog;
use Apollo\Finance\Domain\EntryDraft;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Webkul\Account\Enums\AccountType;
use Webkul\Account\Enums\JournalType;
use Webkul\Account\Models\Account;
use Webkul\Account\Models\Journal;
use Webkul\Support\Models\Company;
use Webkul\Support\Models\Currency;

/** Creates in AureusERP the accounts and journals that are missing and links them to their Apollo role. */
final readonly class AureusCatalogWriter
{
    private const PROVISIONAL = 'Código provisional: pendiente de revisión del contador.';

    public function __construct(private ConnectionInterface $database) {}

    /** @return array{accounts: int, journals: int} How many were created. */
    public function provision(string $operator, int $companyId, LedgerCatalog $catalog): array
    {
        return $this->database->transaction(function () use ($operator, $companyId, $catalog): array {
            $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.finance.catalog.'.$operator]);
            $company = Company::query()->find($companyId);
            if ($company === null || $company->currency()->value('name') !== EntryDraft::LOCAL_CURRENCY) {
                throw new FinanceConflict('The ledger needs a company in pesos.');
            }
            $this->database->table('apollo_finance_books')->insertOrIgnore(['operator_id' => $operator, 'company_id' => $companyId]);
            if ((int) $this->database->table('apollo_finance_books')->where('operator_id', $operator)->value('company_id') !== $companyId) {
                throw new FinanceConflict('The operator or the company already has another ledger.');
            }

            $this->settings();

            return BoundCompanyContext::during($companyId, fn (): array => [
                'accounts' => array_sum(array_map(fn (array $item): int => $this->account($operator, $companyId, $item), $catalog->accounts)),
                'journals' => array_sum(array_map(fn (array $item): int => $this->journal($operator, $companyId, $item), $catalog->journals)),
            ]);
        });
    }

    /**
     * AureusERP reads these while posting any entry. Its own installer would point them to the taxes of a chart that
     * does not exist here, so they point to none (zero) and only the rounding matters.
     */
    private function settings(): void
    {
        foreach (['account_sale_tax_id'       => 0, 'account_purchase_tax_id' => 0, 'account_price_include' => 'tax_excluded',
            'tax_calculation_rounding_method' => 'round_per_line', 'account_fiscal_country_id' => 0] as $name => $value) {
            $this->database->table('settings')->insertOrIgnore(['group' => 'accounts_taxes', 'name' => $name, 'locked' => false,
                'payload'                                               => json_encode($value, JSON_THROW_ON_ERROR)]);
        }
    }

    private function account(string $operator, int $companyId, array $item): int
    {
        $type = AccountType::from($item['type']);
        $values = ['code' => $item['code'], 'name' => $item['name'], 'note' => self::PROVISIONAL];
        $linked = $this->linked('apollo_finance_accounts', $operator, $item)->first();
        if ($linked !== null) {
            $account = Account::query()->findOrFail($linked->account_id);
            if ($account->getAttribute('account_type') !== $type || $linked->currency !== $item['currency']) {
                throw new FinanceConflict('The type and currency of an account cannot change.');
            }
            $account->fill($values)->save();

            return 0;
        }
        $account = Account::query()->create([...$values, 'account_type' => $type, 'deprecated' => false,
            'currency_id'                                               => $item['currency'] === null ? null : Currency::findByCode($item['currency'])?->getKey(),
            'reconcile'                                                 => in_array($type, [AccountType::ASSET_RECEIVABLE, AccountType::LIABILITY_PAYABLE], true)]);
        $account->companies()->attach($companyId);
        $this->database->table('apollo_finance_accounts')->insert(['operator_id' => $operator, 'role' => $item['role'],
            'branch_id'                                                          => $item['branch_id'], 'currency' => $item['currency'], 'account_id' => $account->getKey()]);

        return 1;
    }

    /** Always general: AureusERP silently moves a plain entry out of any other type of journal. */
    private function journal(string $operator, int $companyId, array $item): int
    {
        $linked = $this->linked('apollo_finance_journals', $operator, $item)->first();
        if ($linked !== null) {
            if (Journal::query()->findOrFail($linked->journal_id)->getAttribute('code') !== $item['code']) {
                throw new FinanceConflict('The code of a journal is part of its numbers and cannot change.');
            }

            return 0;
        }
        $journal = Journal::query()->create(['type' => JournalType::GENERAL, 'code' => $item['code'], 'name' => $item['name'], 'company_id' => $companyId]);
        $this->database->table('apollo_finance_journals')->insert(['operator_id' => $operator, 'role' => $item['role'],
            'branch_id'                                                          => $item['branch_id'], 'journal_id' => $journal->getKey()]);

        return 1;
    }

    private function linked(string $table, string $operator, array $item): Builder
    {
        return $this->database->table($table)->where('operator_id', $operator)->where('role', $item['role'])->where('branch_id', $item['branch_id']);
    }
}
