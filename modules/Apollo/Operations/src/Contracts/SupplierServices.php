<?php

declare(strict_types=1);

namespace Apollo\Operations\Contracts;

/**
 * Services performed by suppliers and what each one costs, for Finance. The caller supplies its authorized operator and
 * branch, and must keep the answer away from Reservations, Sales, agencies and customers. It is only for reading:
 * recording what is owed belongs to Finance.
 *
 * A service counts as performed when execution_status is completed; a no_show may be owed too, which Finance decides.
 * The cost statuses are agreed, rule_pending (a rate that does not price one of the ages), ambiguous (several rates fit)
 * and none (no agreed rate); only agreed has an amount. The cost does not change when its rate is revised later.
 *
 * @phpstan-type SupplierService array{
 *     service_id: string,
 *     type: 'transfer'|'excursion',
 *     reservation_id: ?string,
 *     route_id: ?string,
 *     branch_id: ?string,
 *     supplier_id: ?string,
 *     service_date: string,
 *     execution_status: 'pending'|'in_progress'|'completed'|'no_show',
 *     withdrawn: bool,
 *     cost: ?array{
 *         status: 'agreed'|'rule_pending'|'ambiguous'|'none',
 *         revision: ?int,
 *         rate_id: ?string,
 *         rate_revision: ?int,
 *         currency: ?string,
 *         amount: ?string,
 *         unrated_reason: ?string,
 *         committed_at: ?string
 *     }
 * }
 */
interface SupplierServices
{
    /**
     * Services assigned to a supplier between two America/Santo_Domingo dates, both included, whatever their operational
     * status. Withdrawn services and those of the own fleet are absent.
     *
     * @return list<SupplierService> By date and service.
     */
    public function inPeriod(string $operator, ?string $branchId, string $from, string $to, ?string $supplierId = null): array;

    /**
     * Current state of the given services, including the withdrawn ones and those that no longer have a supplier, whose
     * supplier and cost are null.
     *
     * @param  list<string>  $serviceIds
     * @return list<SupplierService> By date and service. Unknown services are absent.
     */
    public function byIds(string $operator, ?string $branchId, array $serviceIds): array;
}
