<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

use Apollo\Rates\Domain\TransferTerms;
use InvalidArgumentException;
use Normalizer;

final readonly class SupplierExcursionSearch
{
    public ExcursionRateSearch $service;

    /**
     * The supplier performs the units that were sold, so they price the rates of that same unit. Any other unit rate, or
     * one that needs more units to carry everyone, takes the fewest that carry every passenger.
     *
     * @param  ?int  $units  Units sold, together with their name.
     */
    public function __construct(
        public string $supplierId,
        string $excursionId,
        string $shiftId,
        string $date,
        int $adults,
        int $children,
        int $infants,
        ?int $units = null,
        public ?string $unitName = null,
    ) {
        if (! TransferTerms::isId($supplierId) || ($units === null) !== ($unitName === null)) {
            throw new InvalidArgumentException('Invalid supplier excursion search.');
        }
        $this->service = new ExcursionRateSearch($excursionId, $shiftId, $date, $adults, $children, $infants, null, $units);
    }

    /** @param ?string $unitName Unit of a rate. */
    public function sells(?string $unitName): bool
    {
        return $this->unitName !== null && $unitName !== null && self::plain($this->unitName) === self::plain($unitName);
    }

    /** Same comparison as the unit names of the rates in the database. */
    private static function plain(string $name): string
    {
        $letters = preg_replace('/[\x{0300}-\x{036f}]/u', '', (string) Normalizer::normalize($name, Normalizer::FORM_D));

        return mb_strtolower(trim((string) preg_replace('/[\s\p{Z}]+/u', ' ', (string) $letters)));
    }
}
