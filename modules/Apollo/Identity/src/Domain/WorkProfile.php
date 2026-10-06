<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

enum WorkProfile: string
{
    case Administrator = 'administrator';
    case Reservations = 'reservations';
    case Operations = 'operations';
    case Sales = 'sales';
    case Finance = 'finance';

    public function requiresMfa(): bool
    {
        return in_array($this, [self::Administrator, self::Finance], true);
    }

    public function label(): string
    {
        return match ($this) {
            self::Administrator => 'Administrador general',
            self::Reservations  => 'Reservaciones',
            self::Operations    => 'Operaciones',
            self::Sales         => 'Ventas',
            self::Finance       => 'Finanzas',
        };
    }

    /** @return list<Capability> */
    public function capabilities(int $packageVersion): array
    {
        if ($packageVersion !== 1) {
            return [];
        }

        return match ($this) {
            self::Administrator => Capability::cases(),
            self::Reservations  => [Capability::ReservationsView, Capability::ReservationsWrite,
                Capability::ReservationsCancel, Capability::ReservationsSuspend],
            self::Operations => [Capability::OperationsView, Capability::OperationsDispatch,
                Capability::OperationsTransition, Capability::OperationsCosts],
            self::Sales => [Capability::SalesView, Capability::SalesWrite, Capability::SalesQuote,
                Capability::SalesHandoff],
            self::Finance => [Capability::FinanceView, Capability::FinanceInvoice,
                Capability::FinanceReceivable, Capability::FinancePayable, Capability::FinanceTreasury,
                Capability::FinanceRefund],
        };
    }
}
