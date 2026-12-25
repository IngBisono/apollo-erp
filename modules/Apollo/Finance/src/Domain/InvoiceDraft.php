<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** The services of a request split into what is charged and what stays out, with the reason of each one. */
final readonly class InvoiceDraft
{
    public const NOTICE = 'Documento interno sin valor fiscal.';

    /** Provisional: every service is exempt until the accountant confirms the tax. */
    private const TAX_TREATMENT = 'exempt';

    private const MAX_CENTS = 999_999_999_999;

    /** @var list<array<string, mixed>> */
    public array $lines;

    /** @var list<array<string, mixed>> */
    public array $excluded;

    /** @var array{type: 'agency'|'holder', agency_id: ?string, reservation_id: ?string, name: ?string}|null Null without lines. */
    public ?array $customer;

    public ?string $currency;

    /** The branch of the services. Null when they belong to several, or to none. */
    public ?string $branchId;

    public int $base;

    public int $tax;

    /**
     * @param  list<array<string, mixed>>  $services  In the shape of the Reservations contract.
     * @param  list<string>  $invoicedIds
     */
    public function __construct(InvoiceRequest $request, array $services, array $invoicedIds)
    {
        $invoiced = array_flip($invoicedIds);
        $charged = $lines = $excluded = [];
        foreach ($services as $service) {
            $reason = isset($invoiced[$service['service_id']]) ? 'invoiced' : self::obstacle($service);
            if ($reason === null && $request->fortnight !== null) {
                $reason = match (true) {
                    $service['currency'] !== $request->currency                                                     => 'other_currency',
                    $service['no_show'] && ! in_array($service['service_id'], $request->noShowIds, true)            => 'no_show',
                    default                                                                                         => null,
                };
            }
            if ($reason === null) {
                $charged[] = $service;
                $lines[] = self::line($service);
            } elseif ($reason !== 'invoiced' || $request->serviceIds !== null) {
                $excluded[] = self::pending($service, $reason);
            }
        }
        if (count($lines) > InvoiceRequest::MAX_SERVICES) {
            throw new InvalidArgumentException('Too many services for one invoice.');
        }
        $this->lines = $lines;
        $this->excluded = $excluded;
        $this->customer = self::customer($charged);
        $this->currency = self::same(array_column($charged, 'currency'), 'One invoice has one currency.') ?? $request->currency;
        $branches = array_unique(array_column($charged, 'branch_id'));
        $this->branchId = count($branches) === 1 ? reset($branches) : null;
        $this->base = array_sum(array_map(Cents::parse(...), array_column($lines, 'base_amount')));
        $this->tax = array_sum(array_map(Cents::parse(...), array_column($lines, 'tax_amount')));
        if ($this->base + $this->tax > self::MAX_CENTS) {
            throw new InvalidArgumentException('The invoice is out of range.');
        }
    }

    /**
     * Why a pending service cannot be invoiced yet, or null.
     *
     * @param  array<string, mixed>  $service
     */
    public static function obstacle(array $service): ?string
    {
        return match (true) {
            $service['removed']                                                         => 'removed',
            $service['status'] !== 'active'                                             => $service['status'],
            $service['amount'] === null                                                 => 'price_pending',
            ! in_array($service['currency'], EntryDraft::CURRENCIES, true)              => 'currency_unsupported',
            $service['amount'] === '0.00'                                               => 'no_charge',
            preg_match('/^'.Cents::AMOUNT.'$/D', $service['amount']) !== 1              => 'amount_out_of_range',
            default                                                                     => null,
        };
    }

    /**
     * @param  array<string, mixed>  $service
     * @return array<string, mixed>
     */
    public static function pending(array $service, ?string $reason): array
    {
        unset($service['reservation_revision'], $service['status'], $service['removed']);

        return [...$service, 'reason' => $reason];
    }

    /** Identifies what the person saw. Any change of customer, services, amounts or rate gives another one. */
    public function fingerprint(BusinessDate $date, ?string $rate): string
    {
        $lines = array_map(static fn (array $line): array => array_diff_key($line, ['reservation_revision' => true]), $this->lines);

        return hash('sha256', json_encode([$date->value, $rate, $this->customer, $this->currency, $this->branchId, $lines], JSON_THROW_ON_ERROR));
    }

    /** @param array<string, mixed> $service @return array<string, mixed> */
    private static function line(array $service): array
    {
        return [
            'service_id'       => $service['service_id'], 'type' => $service['type'], 'reservation_id' => $service['reservation_id'],
            'reservation_code' => $service['reservation_code'], 'reservation_revision' => $service['reservation_revision'],
            'branch_id'        => $service['branch_id'], 'agency_reference' => $service['agency_reference'], 'holder_name' => $service['holder_name'],
            'service_date'     => $service['service_date'], 'description' => $service['description'], 'charge_unit' => $service['charge_unit'],
            'quantity'         => $service['quantity'], 'base_amount' => $service['amount'], 'tax_treatment' => self::TAX_TREATMENT,
            'tax_amount'       => Cents::format(0), 'total_amount' => $service['amount'],
        ];
    }

    /** @param list<array<string, mixed>> $services @return array{type: 'agency'|'holder', agency_id: ?string, reservation_id: ?string, name: ?string}|null */
    private static function customer(array $services): ?array
    {
        if ($services === []) {
            return null;
        }
        $agency = self::same(array_column($services, 'agency_id'), 'One invoice has one customer.');
        if ($agency !== null) {
            return ['type' => 'agency', 'agency_id' => $agency, 'reservation_id' => null, 'name' => $services[0]['agency_name']];
        }

        // Two direct sales with the same holder name may be two people.
        return ['type'       => 'holder', 'agency_id' => null, 'name' => $services[0]['holder_name'],
            'reservation_id' => self::same(array_column($services, 'reservation_id'), 'A direct sale is invoiced per reservation.')];
    }

    /** @param list<?string> $values */
    private static function same(array $values, string $rule): ?string
    {
        if (count(array_unique($values)) > 1) {
            throw new InvalidArgumentException($rule);
        }

        return $values[0] ?? null;
    }
}
