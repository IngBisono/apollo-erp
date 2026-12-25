<?php

declare(strict_types=1);

namespace Apollo\Finance\Console;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\LedgerCatalog;
use Apollo\Finance\Domain\FinanceText;
use Apollo\Finance\Infrastructure\Aureus\AureusCatalogWriter;
use Illuminate\Console\Command;
use InvalidArgumentException;

final class ProvisionLedgerCommand extends Command
{
    protected $signature = 'apollo:finance:provision {company : Identificador de la empresa en AureusERP} {--branch=* : Sucursal con caja y bancos propios}';

    protected $description = 'Crear o completar el catálogo mínimo de cuentas y diarios del operador';

    public function handle(AureusCatalogWriter $writer): int
    {
        $operator = config('apollo.operator_id');
        $company = (string) $this->argument('company');
        $branches = array_values(array_unique($this->option('branch')));
        try {
            if (! is_string($operator) || ! FinanceText::isBranch($operator) || preg_match('/^[1-9][0-9]{0,17}$/D', $company) !== 1
                || array_filter($branches, static fn (string $branch): bool => ! FinanceText::isBranch($branch)) !== []) {
                throw new InvalidArgumentException('Invalid ledger scope.');
            }
            $created = $writer->provision($operator, (int) $company, new LedgerCatalog(config('apollo-finance'), $branches));
        } catch (FinanceConflict|InvalidArgumentException $error) {
            $this->error('Catálogo rechazado: '.$error->getMessage());

            return self::FAILURE;
        }
        $this->line("Catálogo provisional listo: {$created['accounts']} cuentas y {$created['journals']} diarios nuevos.");

        return self::SUCCESS;
    }
}
