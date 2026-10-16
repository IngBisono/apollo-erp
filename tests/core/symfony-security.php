<?php

declare(strict_types=1);

use Symfony\Component\HttpFoundation\HeaderUtils;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Yaml\Exception\ParseException;
use Symfony\Component\Yaml\Yaml;

require dirname(__DIR__, 2).'/apps/core/vendor/autoload.php';
$mode = $argv[1] ?? 'all';
if (! in_array($mode, ['all', 'headers', 'yaml'], true)) {
    exit(1);
}

function symfonyExpect(bool $condition, string $message): void
{
    if (! $condition) {
        throw new RuntimeException($message);
    }
}

// Tiny input and a low PCRE budget expose the regression without a CPU-heavy
// payload. Restore process configuration; the child has its own outer timeout.
if ($mode !== 'yaml') {
    $originalLimit = ini_get('pcre.backtrack_limit');
    try {
        ini_set('pcre.backtrack_limit', '1000');
        $header = 'max-age=0'.str_repeat(' ', 24).',public';
        symfonyExpect(HeaderUtils::split($header, ',') === ['max-age=0', 'public'], 'Cache-Control token preservation failed');
        symfonyExpect(preg_last_error() === PREG_NO_ERROR, 'Header parsing exhausted the PCRE budget');
        symfonyExpect(HeaderUtils::split('foo bar', ' ') === ['foo', 'bar'], 'Whitespace separator compatibility failed');
        $request = Request::create('/', 'GET', server: ['HTTP_CACHE_CONTROL' => $header]);
        symfonyExpect($request->headers->hasCacheControlDirective('public'), 'Actual request lost Cache-Control directive');
    } finally {
        ini_set('pcre.backtrack_limit', $originalLimit);
    }
}

if ($mode !== 'headers') {
    symfonyExpect(Yaml::parse('example: [[one, two]]', maxNestingLevel: 8) === ['example' => [['one', 'two']]], 'Valid YAML behavior changed');
    foreach (['[', '{'] as $opening) {
        try {
            // An intentionally incomplete 32-character collection must hit the
            // configured lexer depth before it can report malformed syntax.
            Yaml::parse(str_repeat($opening, 32), maxNestingLevel: 4);
            throw new RuntimeException('Missing YAML depth rejection');
        } catch (ParseException $error) {
            symfonyExpect(str_contains($error->getMessage(), 'Maximum nesting depth of 4 exceeded'), 'Inline YAML lexer did not enforce nesting depth');
        }
    }
}

echo "Apollo Symfony security regressions verified\n";
