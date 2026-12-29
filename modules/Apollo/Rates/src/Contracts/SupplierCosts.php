<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

/**
 * What a supplier charges for a service, for other modules. The caller supplies its authorized operator and must keep
 * the answer away from Reservations, Sales, agencies and customers: it is internal.
 *
 * NONE means there is no agreed rate and AMBIGUOUS that several fit and the sale rules do not decide: nothing is
 * estimated or chosen. A quote whose total_status is rule_pending has an agreed rate that does not declare an age amount.
 * Agreed rates still answer once their supplier, place or excursion has been deactivated.
 */
interface SupplierCosts
{
    public const AGREED = 'agreed';

    public const NONE = 'none';

    public const AMBIGUOUS = 'ambiguous';

    /**
     * @return array{status: 'agreed'|'none'|'ambiguous', rates: list<array{
     *     id: string,
     *     revision: int,
     *     charge_unit: string,
     *     currency: string,
     *     amount: string,
     *     child_amount: ?string,
     *     infant_amount: ?string,
     *     vehicle: string,
     *     max_passengers: int,
     *     quote: array{lines: list<array{concept: string, quantity: int, unit_amount: ?string, subtotal: ?string}>, total: ?string, total_status: string}
     * }>}
     */
    public function transfer(string $operator, SupplierTransferSearch $search): array;

    /**
     * @return array{status: 'agreed'|'none'|'ambiguous', rates: list<array{
     *     id: string,
     *     revision: int,
     *     shift_id: ?string,
     *     charge_unit: string,
     *     currency: string,
     *     amount: string,
     *     child_amount: ?string,
     *     infant_amount: ?string,
     *     max_passengers: ?int,
     *     unit_name: ?string,
     *     unit_capacity: ?int,
     *     quote: array{lines: list<array{concept: string, quantity: int, unit_amount: ?string, subtotal: ?string}>, total: ?string, total_status: string},
     *     quantity_source: 'sold'|'minimum'|null
     * }>}
     */
    public function excursion(string $operator, SupplierExcursionSearch $search): array;
}
