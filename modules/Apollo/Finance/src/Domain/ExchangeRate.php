<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** Pesos per dollar with eight exact decimals. Conversions never pass through floating point. */
final readonly class ExchangeRate
{
    public const RATE = '(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,8})?';

    private const SCALE = 100_000_000;

    /** The ledger stores numeric(15,4), so eleven integer digits. */
    private const MAX_PESO_CENTS = 9_999_999_999_999;

    /** Every line of an entry at the largest amount. */
    private const MAX_CENTS = EntryDraft::MAX_LINES * 999_999_999_999;

    public string $value;

    private int $units;

    private int $fraction;

    public function __construct(string $rate)
    {
        if (preg_match('/^'.self::RATE.'$/D', $rate) !== 1) {
            throw new InvalidArgumentException('Invalid exchange rate.');
        }
        [$units, $fraction] = [...explode('.', $rate), ''];
        $fraction = str_pad($fraction, 8, '0');
        $this->units = (int) $units;
        $this->fraction = (int) $fraction;
        if ($this->units === 0 && $this->fraction === 0) {
            throw new InvalidArgumentException('Invalid exchange rate.');
        }
        $this->value = $units.'.'.$fraction;
    }

    /** Total in pesos, rounded half up to the cent. */
    public function pesos(int $cents): int
    {
        [$pesos, $remainder] = $this->convert($cents);

        return $pesos + ($remainder * 2 >= self::SCALE ? 1 : 0);
    }

    /**
     * Converts the lines of one side of an entry so that they add up to the converted total.
     * The missing cents go to the lines with the largest remainder. Amounts converted in several times, each one with
     * what preceded it, also add up to the converted total.
     *
     * @param  list<int>  $cents
     * @return list<int>
     */
    public function allocate(array $cents, int $preceding = 0): array
    {
        $pesos = $remainders = [];
        foreach ($cents as $index => $amount) {
            [$pesos[$index], $remainders[$index]] = $this->convert($amount);
        }
        $missing = $this->pesos($preceding + array_sum($cents)) - $this->pesos($preceding) - array_sum($pesos);
        arsort($remainders);
        foreach (array_slice(array_keys($remainders), 0, $missing) as $index) {
            $pesos[$index]++;
        }

        return array_values($pesos);
    }

    /** @return array{int, int} Whole cents and the remainder over SCALE. */
    private function convert(int $cents): array
    {
        // Both limits keep every product below inside 64 bits. The fraction is split in two halves of four digits.
        if ($cents < 0 || $cents > self::MAX_CENTS || $this->units > intdiv(self::MAX_PESO_CENTS, max($cents, 1))) {
            throw new InvalidArgumentException('Amount out of range.');
        }
        $high = $cents * intdiv($this->fraction, 10_000);
        $rest = ($high % 10_000) * 10_000 + $cents * ($this->fraction % 10_000);
        $pesos = $cents * $this->units + intdiv($high, 10_000) + intdiv($rest, self::SCALE);
        if ($pesos > self::MAX_PESO_CENTS) {
            throw new InvalidArgumentException('Amount out of range.');
        }

        return [$pesos, $rest % self::SCALE];
    }
}
