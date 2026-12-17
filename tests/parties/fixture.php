<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Webkul\Partner\Models\Partner;

if ($action === 'parties-seed') {
    $existing = (int) Partner::withoutEvents(fn () => Partner::query()->create([
        'name' => 'Sócio   Preexistente', 'account_type' => 'company', 'tax_id' => 'RT-912',
    ])->getKey());
    $foreignPartner = (int) Partner::withoutEvents(fn () => Partner::query()->create([
        'name' => 'Foreign party sentinel', 'account_type' => 'company',
    ])->getKey());
    $foreignAgency = (string) Str::uuid();
    DB::table('apollo_parties_profiles')->insert([
        'operator_id' => 'operator-b', 'id' => $foreignAgency, 'kind' => 'agencies', 'partner_id' => $foreignPartner,
        'active'      => true, 'revision' => 1, 'reference_policy' => 'optional', 'services' => '[]',
    ]);
    echo json_encode(compact('existing', 'foreignPartner', 'foreignAgency'), JSON_THROW_ON_ERROR);
    exit;
}
if ($action === 'parties-archive') {
    $partner = Partner::query()->whereKey((int) ($argv[2] ?? 0))->firstOrFail();
    check((bool) $partner->deleteQuietly(), 'Synthetic canonical archive');
}
if ($action === 'parties-check-privacy') {
    $audit = json_encode(DB::table('apollo_parties_changes')->get(), JSON_THROW_ON_ERROR);
    check(! str_contains($audit, '@example.invalid') && ! str_contains($audit, '809-555-') &&
        ! str_contains($audit, 'Supplier Sentinel'), 'Profile journal must not copy canonical private values');
    check(DB::table('apollo_parties_profiles')->where('operator_id', 'operator-a')->where('kind', 'contacts')->count() === 1,
        'Only one canonical child profile was created');
}
echo 'Fixture action verified';
exit;
