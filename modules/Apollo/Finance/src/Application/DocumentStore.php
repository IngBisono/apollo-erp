<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

/** The PDFs of one kind of document. None of them changes once saved. */
interface DocumentStore
{
    /** @param non-empty-array<string, string|int> $key */
    public function exists(string $operator, array $key): bool;

    /** @param non-empty-array<string, string|int> $key */
    public function add(AuthorizedActor $actor, array $key, string $pdf): void;

    /** @param non-empty-array<string, string|int> $key */
    public function pdf(string $operator, array $key): string;
}
