<?php

declare(strict_types=1);

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Illuminate\Support\Facades\DB;

/** Selectable actor for the use cases that no API exposes yet. */
final class FinanceActor implements OperatorAccess
{
    public function __construct(public AuthorizedActor $actor) {}

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        if (array_intersect($capabilities, $this->actor->capabilities) === []) {
            throw new AccessDenied;
        }

        return $this->actor;
    }
}

function financeCompany(string $name, string $currency): int
{
    foreach (['DOP', 'USD'] as $code) {
        if (DB::table('currencies')->where('name', $code)->doesntExist()) {
            DB::table('currencies')->insert(['name' => $code, 'full_name' => 'Synthetic '.$code, 'symbol' => $code, 'decimal_places' => 2, 'rounding' => 0.01, 'active' => true]);
        }
    }

    return (int) DB::table('companies')->insertGetId([
        'name'       => $name, 'is_active' => true,
        'partner_id' => DB::table('partners_partners')->insertGetId(['name' => $name, 'account_type' => 'company', 'sub_type' => 'company']), 'currency_id' => DB::table('currencies')->where('name', $currency)->value('id'),
    ]);
}
