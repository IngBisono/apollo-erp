<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use Apollo\Operations\Contracts\SupplierServices;
use InvalidArgumentException;

/**
 * What the supplier charges next to what was agreed, service by service. The agreed amount is only copied: nothing here
 * changes it.
 *
 * @phpstan-import-type SupplierService from SupplierServices
 */
final readonly class SupplierInvoiceDraft
{
    /** Provisional, as in the sale invoices: every service is exempt until the accountant confirms the tax. */
    private const TAX_TREATMENT = 'exempt';

    private const MAX_CENTS = 999_999_999_999;

    /** @var list<array<string, mixed>> */
    public array $lines;

    /** The branch of the services. Null when they belong to several, or to none. */
    public ?string $branchId;

    public int $committed;

    public int $base;

    public int $tax;

    /** A difference, a no-show or the lack of a document: somebody else has to accept it. */
    public bool $needsApproval;

    /** @param list<SupplierService> $services The ones of the request, all of them payable. */
    public function __construct(SupplierInvoiceRequest $request, array $services)
    {
        $charged = array_column($request->lines, null, 'service_id');
        $lines = [];
        $differs = false;
        foreach ($services as $service) {
            $asked = $charged[$service['service_id']];
            if ($service['cost'] === null || $service['cost']['amount'] === null || $service['cost']['currency'] !== $request->currency) {
                throw new InvalidArgumentException('An invoice is compared in the currency that was agreed.');
            }
            $differs = $differs || $asked['no_show'] || $asked['amount'] !== $service['cost']['amount'];
            $lines[] = [
                'service_id'       => $service['service_id'], 'type' => $service['type'], 'reservation_id' => $service['reservation_id'], 'branch_id' => $service['branch_id'],
                'service_date'     => $service['service_date'], 'no_show' => $asked['no_show'], 'cost_revision' => $asked['cost_revision'],
                'committed_amount' => $service['cost']['amount'], 'base_amount' => $asked['amount'],
                'tax_treatment'    => self::TAX_TREATMENT, 'tax_amount' => Cents::format(0), 'total_amount' => $asked['amount'],
            ];
        }
        $sum = static fn (string $field): int => array_sum(array_map(Cents::parse(...), array_column($lines, $field)));
        [$this->committed, $this->base, $this->tax] = [$sum('committed_amount'), $sum('base_amount'), $sum('tax_amount')];
        if ($this->base + $this->tax !== Cents::parse($request->total) || $this->committed > self::MAX_CENTS) {
            throw new InvalidArgumentException('The lines must add up to the invoice.');
        }
        $branches = array_unique(array_column($services, 'branch_id'));
        $this->branchId = count($branches) === 1 ? reset($branches) : null;
        $this->lines = $lines;
        $this->needsApproval = $request->number === null || $differs;
        // Neither a difference goes unexplained nor an explanation goes unread.
        if ($this->needsApproval !== ($request->reason !== null)) {
            throw new InvalidArgumentException('The reason belongs to what a second person decides.');
        }
    }

    /**
     * Why a service cannot be in an invoice until Operations settles its cost, or null.
     *
     * @param  SupplierService  $service
     */
    public static function obstacle(array $service): ?string
    {
        $status = $service['cost']['status'] ?? 'none';

        return match (true) {
            $status !== 'agreed'                                                                         => 'cost_'.$status,
            preg_match('/^'.Cents::AMOUNT.'$/D', $service['cost']['amount'] ?? '') !== 1                 => 'cost_out_of_range',
            default                                                                                      => null,
        };
    }

    /** @param SupplierService $service */
    public static function isPerformed(array $service): bool
    {
        return in_array($service['execution_status'], ['completed', 'no_show'], true) && ! $service['withdrawn'] && $service['supplier_id'] !== null;
    }
}
