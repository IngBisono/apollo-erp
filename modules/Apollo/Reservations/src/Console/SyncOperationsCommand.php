<?php

declare(strict_types=1);

namespace Apollo\Reservations\Console;

use Apollo\Reservations\Application\OperationsBackfill;
use Illuminate\Console\Command;

final class SyncOperationsCommand extends Command
{
    protected $signature = 'apollo:reservations:sync-operations {--operator=}';

    protected $description = 'Sincroniza en Operaciones reservas activas existentes sin servicio operativo';

    public function handle(OperationsBackfill $backfill): int
    {
        $operatorOption = $this->option('operator');
        $operator = is_string($operatorOption) && trim($operatorOption) !== '' ? trim($operatorOption) : null;
        $summary = $backfill->syncActive($operator);
        $this->line(json_encode($summary, JSON_THROW_ON_ERROR));

        return self::SUCCESS;
    }
}
