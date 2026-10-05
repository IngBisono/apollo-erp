<?php

declare(strict_types=1);

$root = dirname(__DIR__, 2);
// Unit tests intentionally do not bootstrap Laravel.
$loader = require $root.'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Lab\\', $root.'/modules/Apollo/Lab/src');

function check(bool $condition, string $message): void
{
    if (! $condition) {
        throw new RuntimeException($message);
    }
}

function fails(callable $operation, string $type): void
{
    try {
        $operation();
    } catch (Throwable $exception) {
        check($exception instanceof $type, 'Unexpected failure: '.$exception::class);

        return;
    }
    throw new RuntimeException('Expected failure: '.$type);
}
