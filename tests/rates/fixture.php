<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;

if ($action === 'rates-legacy-history') {
    $data = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    $fields = [
        'origin_id' => $data['origin'], 'zone_id' => $data['zone'], 'mode' => 'private',
        'vehicle'   => 'Legacy Coach', 'max_passengers' => 8, 'charge_unit' => 'service',
        'currency'  => 'USD', 'amount' => '75.00', 'starts_on' => '2033-01-01',
        'ends_on'   => null, 'agency_id' => null, 'active' => true,
    ];
    $after1 = ['id' => $data['id'], ...$fields, 'revision' => 1];
    $after2 = ['id' => $data['id'], ...$fields, 'amount' => '80.00', 'revision' => 2];
    DB::table('apollo_rates_transfers')->insert([
        'operator_id' => 'operator-a', ...$after2,
    ]);
    DB::table('apollo_rates_transfer_changes')->insert([
        [
            'operator_id'   => 'operator-a', 'operation_id' => $data['id'], 'entity_id' => $data['id'],
            'actor_user_id' => $data['user_id'], 'actor_membership_id' => $data['membership_id'],
            'fingerprint'   => hash('sha256', json_encode([$data['id'], 0, $fields], JSON_THROW_ON_ERROR)),
            'occurred_at'   => '2026-12-01T00:00:00+00:00',
            'before'        => null,
            'after'         => json_encode($after1, JSON_THROW_ON_ERROR),
        ],
        [
            'operator_id'   => 'operator-a', 'operation_id' => $data['op2'], 'entity_id' => $data['id'],
            'actor_user_id' => $data['user_id'], 'actor_membership_id' => $data['membership_id'],
            'fingerprint'   => hash('sha256', json_encode([$data['id'], 1, [...$fields, 'amount' => '80.00']], JSON_THROW_ON_ERROR)),
            'occurred_at'   => '2026-12-02T00:00:00+00:00',
            'before'        => json_encode($after1, JSON_THROW_ON_ERROR),
            'after'         => json_encode($after2, JSON_THROW_ON_ERROR),
        ],
    ]);
    echo 'Fixture action verified';
    exit;
}
