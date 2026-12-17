<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;

if ($action === 'catalog-limit') {
    $user = (int) ($argv[2] ?? 0);
    check($user > 0, 'Synthetic administrator required');
    RateLimiter::increment(md5('apollo-business-write'.$user), 60, 120);
    echo 'Fixture action verified';
    exit;
}

if ($action === 'catalog-fixtures') {
    $zone = (string) Str::uuid();
    $place = (string) Str::uuid();
    DB::table('apollo_catalog_zones')->insert(['operator_id' => 'operator-b', 'id' => $zone,
        'code'                                               => 'FOREIGN-ONLY', 'name' => 'Foreign zone', 'active' => true, 'revision' => 1]);
    DB::table('apollo_catalog_places')->insert(['operator_id' => 'operator-b', 'id' => $place,
        'type'                                                => 'lodging', 'name' => 'Foreign place', 'aliases' => '[]', 'active' => true, 'revision' => 1]);
    $admin = (int) ($argv[2] ?? 0);
    check(DB::table('apollo_identity_memberships')->where('operator_id', 'operator-a')->where('profile', 'administrator')
        ->where('user_id', $admin)->exists(), 'Foreign membership must use the same synthetic administrator.');
    $membership = (string) Str::uuid();
    DB::table('apollo_identity_memberships')->insert(['operator_id' => 'operator-b', 'id' => $membership, 'user_id' => $admin,
        'profile'                                                   => 'administrator', 'active' => true, 'package_version' => 1, 'starts_at' => gmdate('c', time() - 60)]);
    echo json_encode(compact('zone', 'place', 'membership'), JSON_THROW_ON_ERROR);
    exit;
}

$data = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
$id = $argv[2] ?? '';
$rows = DB::table('apollo_catalog_place_zones')->where('operator_id', 'operator-a')->where('place_id', $id)
    ->orderBy('starts_on')->get()->all();
check(count($rows) === 2 && $rows[0]->zone_id === $data['previous'] && $rows[0]->ends_on === '2001-01-01' &&
    $rows[1]->zone_id === $data['current'] && $rows[1]->starts_on === '2001-01-01' && $rows[1]->ends_on === null,
    'Move retains the closed interval and opens the next one atomically.');
check(DB::table('apollo_catalog_changes')->where('operator_id', 'operator-a')->where('entity_id', $id)->count() === 2,
    'Failed commands and replays do not add audit changes.');
echo 'Fixture action verified';
exit;
