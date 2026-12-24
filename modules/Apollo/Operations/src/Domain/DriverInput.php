<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use InvalidArgumentException;

/** Deliberately holds no license number, identity document or payroll data. */
final readonly class DriverInput implements FleetInput
{
    public const MAX_LANGUAGES = 10;

    public string $name;

    /** @var list<string> */
    public array $languages;

    /** @var list<array{starts_at: string, ends_at: string, reason: string}> */
    public array $unavailability;

    /**
     * @param  list<string>  $languages
     * @param  list<array{starts_at: string, ends_at: string, reason: string}>  $unavailability
     */
    public function __construct(
        string $name,
        public ?string $phone,
        array $languages,
        public ?string $licenseExpiresOn,
        public bool $active,
        array $unavailability,
    ) {
        $this->name = (string) OperationText::normalizeVisibleLine($name, 80);
        if ($phone !== null && (preg_match('/^[0-9+(). xX#-]{1,40}$/D', $phone) !== 1 || preg_match('/[0-9]/', $phone) !== 1)) {
            throw new InvalidArgumentException('Invalid driver phone.');
        }
        if ($licenseExpiresOn !== null && ! OperationText::isDate($licenseExpiresOn)) {
            throw new InvalidArgumentException('Invalid license expiry date.');
        }
        if (count($languages) > self::MAX_LANGUAGES || count(array_unique($languages)) !== count($languages)) {
            throw new InvalidArgumentException('Invalid driver languages.');
        }
        foreach ($languages as $language) {
            if (preg_match('/^[a-z]{2}$/D', $language) !== 1) {
                throw new InvalidArgumentException('Invalid driver language.');
            }
        }
        sort($languages);
        $this->languages = $languages;
        $this->unavailability = FleetText::normalizePeriods($unavailability);
    }

    public function kind(): FleetKind
    {
        return FleetKind::Driver;
    }

    public function toArray(): array
    {
        return [
            'name'               => $this->name,
            'phone'              => $this->phone,
            'languages'          => $this->languages,
            'license_expires_on' => $this->licenseExpiresOn,
            'active'             => $this->active,
            'unavailability'     => $this->unavailability,
        ];
    }
}
