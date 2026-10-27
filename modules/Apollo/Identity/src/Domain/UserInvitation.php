<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use DateTimeImmutable;
use InvalidArgumentException;

final readonly class UserInvitation
{
    public function __construct(
        public string $operationId,
        public string $name,
        public string $email,
        public WorkProfile $profile,
        public string $reason,
        public ?string $branchId = null,
        public ?DateTimeImmutable $endsAt = null,
        public ?AdditionalPackage $additionalPackage = null,
        public ?string $supportTicket = null,
    ) {
        if (! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $operationId) ||
            trim($name) !== $name || $name === '' || strlen($name) > 255 ||
            strtolower(trim($email)) !== $email || strlen($email) > 254 || ! filter_var($email, FILTER_VALIDATE_EMAIL) ||
            trim($reason) !== $reason || $reason === '' || strlen($reason) > 2000 ||
            ($branchId !== null && ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $branchId)) ||
            ($additionalPackage !== null && $profile !== WorkProfile::Reservations) ||
            ($profile === WorkProfile::TechnicalSupport
                ? ($endsAt === null || ! is_string($supportTicket) || ! preg_match('/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,119}$/D', $supportTicket))
                : $supportTicket !== null)) {
            throw new InvalidArgumentException('Invalid user invitation.');
        }
    }

    public function membership(int $userId, string $operatorId, DateTimeImmutable $now): Membership
    {
        return new Membership($this->operationId, $userId, $operatorId, $this->profile, 1, true,
            $now, $this->endsAt, $this->branchId, $this->additionalPackage, supportTicket: $this->supportTicket);
    }

    public function fingerprint(string $operatorId, string $kind): string
    {
        // Generated user IDs and start times are excluded: a retry is the same command.
        $values = [$operatorId, $kind, $this->operationId, $this->name, $this->email,
            $this->profile->value, $this->reason, $this->branchId, $this->endsAt?->format('c'),
            $this->additionalPackage?->value];
        if ($this->supportTicket !== null) {
            $values[] = $this->supportTicket;
        }

        return hash('sha256', json_encode($values, JSON_THROW_ON_ERROR));
    }

    public function requireBootstrap(): void
    {
        if ($this->profile !== WorkProfile::Administrator || $this->branchId !== null ||
            $this->endsAt !== null || $this->additionalPackage !== null) {
            throw new InvalidArgumentException('Bootstrap requires an initial full administrator.');
        }
    }
}
