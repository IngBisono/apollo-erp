<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\FinanceText;
use InvalidArgumentException;

/** One command over a finance record. Its fingerprint decides whether a retry carries the same intent. */
final readonly class FinanceOperation
{
    public const MAX_REVISION = 2147483646;

    /** @param array<string, mixed> $intent */
    public function __construct(
        public string $operationId,
        public string $entity,
        public string $action,
        public string $entityId,
        public int $expectedRevision,
        public array $intent = [],
    ) {
        if (! FinanceText::isId($operationId) || ! FinanceText::isId($entityId) || $expectedRevision < 0
            || $expectedRevision > self::MAX_REVISION || ($expectedRevision === 0 && $entityId !== $operationId)) {
            throw new InvalidArgumentException('Invalid finance operation.');
        }
    }

    /** @param array<string, mixed> $intent */
    public static function create(string $operationId, string $entity, string $action, array $intent): self
    {
        return new self($operationId, $entity, $action, $operationId, 0, $intent);
    }

    /**
     * Second effect of one command over another record, with its own place in the log.
     *
     * @param  array<string, mixed>  $intent
     */
    public static function derived(string $operationId, string $entity, string $action, string $entityId, int $expectedRevision, array $intent): self
    {
        $hash = hash('sha256', $operationId.'.'.$entity.'.'.$action);

        return new self(implode('-', [substr($hash, 0, 8), substr($hash, 8, 4), substr($hash, 12, 4), substr($hash, 16, 4), substr($hash, 20, 12)]),
            $entity, $action, $entityId, $expectedRevision, $intent);
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([$this->entity, $this->action, $this->entityId, $this->expectedRevision, $this->intent],
            JSON_THROW_ON_ERROR));
    }
}
