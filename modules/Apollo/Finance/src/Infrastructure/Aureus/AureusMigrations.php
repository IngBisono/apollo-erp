<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure\Aureus;

/**
 * Schema of the AureusERP ledger. Its `accounts` plugin is optional and only loads its migrations once installed,
 * and that installer would also seed a foreign chart of accounts. Apollo needs just the tables.
 */
final class AureusMigrations
{
    /** One repeats a table that already exists, and the installer of AureusERP skips it too. The other numbers journals Apollo does not use. */
    private const SKIPPED = ['2025_11_21_100010_create_accounts_account_companies_table.php', '2026_08_03_130000_seed_accounts_sequences.php'];

    /** @return list<string> */
    public static function files(string $core): array
    {
        $files = [];
        foreach (['products', 'accounts'] as $plugin) {
            array_push($files, ...(glob($core.'/plugins/webkul/'.$plugin.'/database/migrations/*.php') ?: []));
        }

        return array_values(array_filter($files, static fn (string $file): bool => ! in_array(basename($file), self::SKIPPED, true)));
    }
}
