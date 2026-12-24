<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;
use InvalidArgumentException;

final readonly class NoShowInput
{
    public const CHANNELS = ['phone', 'whatsapp', 'email', 'agency', 'in_person'];

    public const RESULTS = ['no_answer', 'unreachable', 'left_message', 'contacted'];

    public const MAX_CONTACT_ATTEMPTS = 10;

    public const MAX_REASON_LENGTH = 500;

    public const EARLY_WINDOW_SECONDS = 21600;

    public const LATE_WINDOW_SECONDS = 86400;

    public const MAX_WAIT_SECONDS = 86400;

    /**
     * @param  non-empty-list<array{channel: string, attempted_at: string, result: string}>  $contactAttempts
     */
    private function __construct(
        public DateTimeImmutable $arrivedAt,
        public DateTimeImmutable $waitEndedAt,
        public int $waitMinutes,
        public array $contactAttempts,
        public string $reason,
    ) {}

    /**
     * @param  list<array{channel: string, attempted_at: string, result: string}>  $contactAttempts
     */
    public static function create(
        string $arrivedAtRaw,
        string $waitEndedAtRaw,
        array $contactAttempts,
        string $reasonRaw,
    ): self {
        $arrivedAt = OperationText::parseInstant($arrivedAtRaw);
        $waitEndedAt = OperationText::parseInstant($waitEndedAtRaw);
        $waitSeconds = $waitEndedAt->getTimestamp() - $arrivedAt->getTimestamp();
        if ($waitSeconds < 0 || $waitSeconds > self::MAX_WAIT_SECONDS) {
            throw new InvalidArgumentException('Wait end time must be at or after arrival within 24 hours.');
        }

        if ($contactAttempts === [] || count($contactAttempts) > self::MAX_CONTACT_ATTEMPTS) {
            throw new InvalidArgumentException('Between 1 and 10 contact attempts are required.');
        }

        $normalizedAttempts = [];
        foreach ($contactAttempts as $attempt) {
            $channel = $attempt['channel'];
            $result = $attempt['result'];
            $attemptedAtRaw = $attempt['attempted_at'];
            if (! in_array($channel, self::CHANNELS, true) || ! in_array($result, self::RESULTS, true)) {
                throw new InvalidArgumentException('Invalid contact attempt channel or result.');
            }
            $attemptedAt = OperationText::parseInstant($attemptedAtRaw);
            $normalizedAttempts[] = [
                'channel'      => $channel,
                'attempted_at' => OperationText::formatBusinessInstant($attemptedAt),
                'result'       => $result,
            ];
        }

        $reason = OperationText::normalizeOptionalReason($reasonRaw, self::MAX_REASON_LENGTH);
        if ($reason === null) {
            throw new InvalidArgumentException('No-show reason is required.');
        }

        return new self(
            $arrivedAt,
            $waitEndedAt,
            intdiv($waitSeconds, 60),
            $normalizedAttempts,
            $reason,
        );
    }

    public function validateAgainstService(DateTimeImmutable $scheduledAt, DateTimeImmutable $now): void
    {
        $nowTs = $now->getTimestamp();
        $arrivedTs = $this->arrivedAt->getTimestamp();
        $waitEndTs = $this->waitEndedAt->getTimestamp();

        if ($arrivedTs > $nowTs || $waitEndTs > $nowTs) {
            throw new InvalidArgumentException('No-show timestamps cannot be in the future.');
        }

        $earliest = $scheduledAt->getTimestamp() - self::EARLY_WINDOW_SECONDS;
        $latest = $scheduledAt->getTimestamp() + self::LATE_WINDOW_SECONDS;
        if ($arrivedTs < $earliest || $arrivedTs > $latest || $waitEndTs > $latest) {
            throw new InvalidArgumentException('No-show timestamps must fall within the service window.');
        }

        foreach ($this->contactAttempts as $attempt) {
            $attemptTs = OperationText::parseInstant($attempt['attempted_at'])->getTimestamp();
            if ($attemptTs > $nowTs) {
                throw new InvalidArgumentException('Contact attempt timestamps cannot be in the future.');
            }
            if ($attemptTs < $earliest || $attemptTs > $latest) {
                throw new InvalidArgumentException('Contact attempt timestamps must fall within the service window.');
            }
        }
    }

    /** @return array{arrived_at: string, wait_ended_at: string, wait_minutes: int, contact_attempts: non-empty-list<array{channel: string, attempted_at: string, result: string}>} */
    public function toEvidenceArray(): array
    {
        return [
            'arrived_at'       => OperationText::formatBusinessInstant($this->arrivedAt),
            'wait_ended_at'    => OperationText::formatBusinessInstant($this->waitEndedAt),
            'wait_minutes'     => $this->waitMinutes,
            'contact_attempts' => $this->contactAttempts,
        ];
    }

    /** @return array<string, mixed> */
    public function toFingerprintPayload(): array
    {
        return [
            ...$this->toEvidenceArray(),
            'reason' => $this->reason,
        ];
    }
}
