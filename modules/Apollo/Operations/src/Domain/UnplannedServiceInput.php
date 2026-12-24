<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

/** What was declared when an unplanned service was recorded. It never changes afterwards. */
final readonly class UnplannedServiceInput
{
    public const MODES = ['private', 'shared'];

    public string $leadName;

    public DateTimeImmutable $scheduledAt;

    public string $businessDate;

    public ?string $flight;

    public ?string $claimedAgencyName;

    public ?string $internalNote;

    public string $authorizedBy;

    public string $authorizationReason;

    /** @var list<string> */
    public array $evidenceKinds;

    public ?string $evidenceNote;

    /** @param list<string> $evidenceKinds Empty means that there is no evidence. */
    public function __construct(
        public UnplannedOrigin $origin,
        string $leadName,
        public int $adults,
        public int $children,
        public int $infants,
        public string $originId,
        public string $destinationId,
        string $scheduledAt,
        public string $mode,
        ?string $flight,
        public ?string $phone,
        public ?string $language,
        ?string $claimedAgencyName,
        ?string $internalNote,
        string $authorizedBy,
        string $authorizationReason,
        array $evidenceKinds,
        ?string $evidenceNote,
    ) {
        $counts = [$adults, $children, $infants];
        if (min($counts) < 0 || max($counts) > 999 || array_sum($counts) < 1) {
            throw new InvalidArgumentException('Invalid passenger counts.');
        }
        if (! OperationText::isId($originId) || ! OperationText::isId($destinationId) || $originId === $destinationId
            || ! in_array($mode, self::MODES, true)
            || ($phone !== null && preg_match('/^[0-9+(). xX#-]{1,40}$/D', $phone) !== 1)
            || ($language !== null && preg_match('/^[a-z]{2}$/D', $language) !== 1)) {
            throw new InvalidArgumentException('Invalid unplanned service.');
        }
        UnplannedServicePolicy::ensureEvidence($evidenceKinds);
        sort($evidenceKinds);

        $instant = OperationText::parseInstant($scheduledAt)->setTimezone(new DateTimeZone(OperationText::BUSINESS_TIMEZONE));
        $this->scheduledAt = $instant->setTime((int) $instant->format('H'), (int) $instant->format('i'), (int) $instant->format('s'));
        $this->businessDate = $instant->format('Y-m-d');
        $this->leadName = (string) OperationText::normalizeVisibleLine($leadName, 160);
        $this->flight = OperationText::normalizeVisibleLine($flight, 20);
        $this->claimedAgencyName = OperationText::normalizeVisibleLine($claimedAgencyName, 160);
        $this->internalNote = OperationText::normalizeOptionalReason($internalNote, 2000);
        $this->authorizedBy = (string) OperationText::normalizeVisibleLine($authorizedBy, 160);
        $this->authorizationReason = (string) OperationText::normalizeOptionalReason($authorizationReason);
        $this->evidenceKinds = $evidenceKinds;
        $this->evidenceNote = OperationText::normalizeOptionalReason($evidenceNote);
    }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        return [
            'lead_name'            => $this->leadName,
            'adults'               => $this->adults,
            'children'             => $this->children,
            'infants'              => $this->infants,
            'origin_id'            => $this->originId,
            'destination_id'       => $this->destinationId,
            'scheduled_at'         => OperationText::formatBusinessInstant($this->scheduledAt),
            'business_date'        => $this->businessDate,
            'mode'                 => $this->mode,
            'flight'               => $this->flight,
            'phone'                => $this->phone,
            'language'             => $this->language,
            'claimed_agency_name'  => $this->claimedAgencyName,
            'internal_note'        => $this->internalNote,
            'authorized_by'        => $this->authorizedBy,
            'authorization_reason' => $this->authorizationReason,
            'evidence_kinds'       => $this->evidenceKinds,
            'evidence_note'        => $this->evidenceNote,
        ];
    }
}
