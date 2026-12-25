<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use InvalidArgumentException;

/** Minimum chart of accounts and journals of one operator, expanded by branch from the configuration. */
final readonly class LedgerCatalog
{
    /** @var list<array{role: string, branch_id: string, code: string, name: string, type: string, currency: ?string}> */
    public array $accounts;

    /** @var list<array{role: string, branch_id: string, code: string, name: string}> */
    public array $journals;

    /** @param array{accounts: array<string, array<string, mixed>>, journals: array<string, array<string, mixed>>} $chart @param list<string> $branches */
    public function __construct(array $chart, public array $branches)
    {
        $this->accounts = self::expand($chart['accounts'], $branches, static fn (array $item): array => [
            'type' => (string) $item['type'], 'currency' => $item['currency'] ?? null,
        ]);
        $this->journals = self::expand($chart['journals'], $branches, static fn (): array => []);
    }

    private static function expand(array $items, array $branches, callable $extra): array
    {
        $expanded = [];
        foreach ($items as $role => $item) {
            foreach (($item['per_branch'] ?? false) ? $branches : [''] as $branch) {
                $expanded[] = [
                    'role' => $role, 'branch_id' => $branch,
                    'code' => $item['code'].($branch === '' ? '' : '-'.strtoupper($branch)),
                    'name' => $item['name'].($branch === '' ? '' : ' · '.$branch), ...$extra($item),
                ];
            }
        }
        if (count(array_unique(array_column($expanded, 'code'))) !== count($expanded)) {
            throw new InvalidArgumentException('Ledger codes must be unique.');
        }

        return $expanded;
    }
}
