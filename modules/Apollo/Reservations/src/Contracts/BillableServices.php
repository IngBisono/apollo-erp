<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

/**
 * What can be charged of each reservation: every route of a transfer and every excursion. Suppliers, costs, contact
 * details and notes never leave Reservations through this contract.
 *
 * @phpstan-type BillableService array{
 *     service_id: string,
 *     type: 'transfer'|'excursion',
 *     reservation_id: string,
 *     reservation_revision: int,
 *     reservation_code: string,
 *     branch_id: ?string,
 *     agency_id: ?string,
 *     agency_name: ?string,
 *     agency_reference: ?string,
 *     holder_name: string,
 *     service_date: string,
 *     description: string,
 *     charge_unit: ?string,
 *     quantity: ?int,
 *     currency: ?string,
 *     amount: ?string,
 *     status: 'active'|'suspended'|'cancelled',
 *     removed: bool,
 *     no_show: bool
 * }
 */
interface BillableServices
{
    /**
     * Services provided between two America/Santo_Domingo dates, both included, in any status and with or without a price.
     *
     * @return list<BillableService> By date and reservation code.
     */
    public function inPeriod(string $operator, ?string $branchId, string $from, string $to, ?string $agencyId): array;

    /**
     * Current state of the given services, including the routes already removed from their reservation.
     *
     * @param  list<string>  $serviceIds
     * @return list<BillableService> By date and reservation code. Unknown services are absent.
     */
    public function byIds(string $operator, ?string $branchId, array $serviceIds): array;

    /**
     * Who a reservation belongs to: its agency or, in a direct sale, its holder.
     *
     * @return ?array{agency_id: ?string, reservation_code: string, holder_name: string}
     */
    public function customer(string $operator, ?string $branchId, string $reservationId): ?array;

    /**
     * The direct sale with exactly this code, in any status. It finds the same reservations as customer(), except the ones of an agency.
     *
     * @return ?array{reservation_id: string, reservation_code: string, holder_name: string, branch_id: ?string}
     */
    public function directSale(string $operator, ?string $branchId, string $code): ?array;

    /**
     * The reservation with exactly this code, in any status, whether direct sale or agency. Never exposes contacts, suppliers or costs.
     *
     * @return ?array{reservation_id: string, reservation_code: string, holder_name: string, branch_id: ?string}
     */
    public function reservation(string $operator, ?string $branchId, string $code): ?array;

    /**
     * Keeps the reservations unchanged until the transaction of the caller ends.
     *
     * @param  list<string>  $reservationIds
     */
    public function hold(string $operator, array $reservationIds): void;

    /**
     * @param  array<string, int>  $revisions  Revision already known of each reservation.
     * @return list<string> Reservations with a later revision.
     */
    public function changedSince(string $operator, array $revisions): array;
}
