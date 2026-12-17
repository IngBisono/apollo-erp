<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use InvalidArgumentException;

final readonly class ReservationHeaderInput
{
    public const SOURCES = ['agency', 'representative', 'office'];

    public string $channel;

    /** @param list<string> $members */
    public function __construct(
        public string $holderName,
        public ?string $email,
        public ?string $phone,
        public int $adults,
        public int $children,
        public int $infants,
        public array $members,
        public ?string $language,
        public ?string $publicNotes,
        public ?string $internalNotes,
        public string $source,
        public ?string $agencyId,
        public ?string $contactId,
        public ?string $agencyReference,
        public bool $hasAgencyReference,
        public ?int $representativeUserId,
    ) {
        if (! ReservationText::isVisibleLine($holderName, 160)
            || ($email !== null && ($email === '' || strlen($email) > 254 || preg_match(ReservationText::SINGLE_LINE_CTRL, $email) === 1 || filter_var($email, FILTER_VALIDATE_EMAIL) === false))
            || ($phone !== null && preg_match(ReservationText::PHONE_PATTERN, $phone) !== 1)
            || $adults < 0 || $adults > 999 || $children < 0 || $children > 999 || $infants < 0 || $infants > 999
            || ($adults + $children + $infants) < 1
            || count($members) > 200
            || ($language !== null && preg_match(ReservationText::LANGUAGE_PATTERN, $language) !== 1)
            || ($publicNotes !== null && ! ReservationText::isMultilineText($publicNotes, 2000))
            || ($internalNotes !== null && ! ReservationText::isMultilineText($internalNotes, 2000))
            || ! in_array($source, self::SOURCES, true)) {
            throw new InvalidArgumentException('Invalid reservation header.');
        }

        foreach ($members as $member) {
            if (! ReservationText::isVisibleLine($member, 160)) {
                throw new InvalidArgumentException('Invalid reservation member.');
            }
        }

        $this->validateAttribution();
        $this->channel = $source === 'agency' ? 'b2b' : 'b2c';
    }

    public function totalPassengers(): int
    {
        return $this->adults + $this->children + $this->infants;
    }

    /** @return array<string, mixed> */
    public function fingerprintData(): array
    {
        return [
            'holder_name'            => $this->holderName,
            'email'                  => $this->email,
            'phone'                  => $this->phone,
            'adults'                 => $this->adults,
            'children'               => $this->children,
            'infants'                => $this->infants,
            'members'                => $this->members,
            'language'               => $this->language,
            'public_notes'           => $this->publicNotes,
            'internal_notes'         => $this->internalNotes,
            'source'                 => $this->source,
            'agency_id'              => $this->agencyId,
            'contact_id'             => $this->contactId,
            'agency_reference'       => $this->agencyReference,
            'representative_user_id' => $this->representativeUserId,
        ];
    }

    private function validateAttribution(): void
    {
        if ($this->source === 'agency') {
            if ($this->agencyId === null || ! ReservationText::isId($this->agencyId)
                || ($this->contactId !== null && ! ReservationText::isId($this->contactId))
                || ($this->agencyReference !== null && ! ReservationText::isVisibleLine($this->agencyReference, 120))
                || $this->representativeUserId !== null) {
                throw new InvalidArgumentException('Invalid agency attribution.');
            }

            return;
        }

        if ($this->agencyId !== null || $this->contactId !== null || $this->agencyReference !== null || $this->hasAgencyReference) {
            throw new InvalidArgumentException('Unexpected agency fields.');
        }

        if ($this->source === 'representative') {
            if ($this->representativeUserId === null || $this->representativeUserId < 1 || $this->representativeUserId > 2147483647) {
                throw new InvalidArgumentException('Invalid representative attribution.');
            }

            return;
        }

        if ($this->representativeUserId !== null) {
            throw new InvalidArgumentException('Unexpected representative field.');
        }
    }
}
