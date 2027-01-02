<?php

declare(strict_types=1);

/*
 * PROVISIONAL: these codes and names wait for the review of the accountant. Changing an account here and running
 * `apollo:finance:provision` again updates it. The code of a journal is part of the numbers already issued and
 * stays fixed once created.
 *
 * `per_branch` creates one per branch, with the branch added to code and name. `currency` limits what it accepts.
 */
return [
    'accounts' => [
        'receivable'           => ['code' => '1201', 'name' => 'Cuentas por cobrar', 'type' => 'asset_receivable'],
        'supplier_advances'    => ['code' => '1202', 'name' => 'Anticipos a proveedores', 'type' => 'asset_current'],
        'payable'              => ['code' => '2101', 'name' => 'Cuentas por pagar', 'type' => 'liability_payable'],
        'customer_advances'    => ['code' => '2102', 'name' => 'Anticipos de clientes', 'type' => 'liability_current'],
        'income'               => ['code' => '4101', 'name' => 'Ingresos por servicios', 'type' => 'income'],
        'cost'                 => ['code' => '5101', 'name' => 'Costo de servicios', 'type' => 'expense_direct_cost'],
        'expense_vehicle_wash' => ['code' => '6101', 'name' => 'Lavado de vehículos', 'type' => 'expense'],
        'expense_souvenirs'    => ['code' => '6102', 'name' => 'Souvenirs', 'type' => 'expense'],
        'expense_fuel'         => ['code' => '6103', 'name' => 'Combustible', 'type' => 'expense'],
        'expense_tolls'        => ['code' => '6104', 'name' => 'Peajes', 'type' => 'expense'],
        'expense_parking'      => ['code' => '6105', 'name' => 'Estacionamiento', 'type' => 'expense'],
        'expense_other'        => ['code' => '6106', 'name' => 'Otros gastos', 'type' => 'expense'],
        'exchange_difference'  => ['code' => '7101', 'name' => 'Diferencia de cambio', 'type' => 'income_other'],
        'cash_difference'      => ['code' => '7102', 'name' => 'Sobrantes y faltantes de caja', 'type' => 'income_other'],
        'cash_dop'             => ['code' => '1101', 'name' => 'Caja DOP', 'type' => 'asset_cash', 'currency' => 'DOP', 'per_branch' => true],
        'cash_usd'             => ['code' => '1102', 'name' => 'Caja USD', 'type' => 'asset_cash', 'currency' => 'USD', 'per_branch' => true],
        'bank_dop'             => ['code' => '1111', 'name' => 'Banco DOP', 'type' => 'asset_cash', 'currency' => 'DOP', 'per_branch' => true],
        'bank_usd'             => ['code' => '1112', 'name' => 'Banco USD', 'type' => 'asset_cash', 'currency' => 'USD', 'per_branch' => true],
    ],
    'journals' => [
        'sales'               => ['code' => 'VEN', 'name' => 'Ventas'],
        'credit_notes'        => ['code' => 'NCR', 'name' => 'Notas de crédito'],
        'purchases'           => ['code' => 'COM', 'name' => 'Compras'],
        'general'             => ['code' => 'DIA', 'name' => 'Diario general'],
        'exchange_difference' => ['code' => 'DIF', 'name' => 'Diferencia de cambio'],
        'cash_dop'            => ['code' => 'CJD', 'name' => 'Caja DOP', 'per_branch' => true],
        'cash_usd'            => ['code' => 'CJU', 'name' => 'Caja USD', 'per_branch' => true],
        'bank_dop'            => ['code' => 'BCD', 'name' => 'Banco DOP', 'per_branch' => true],
        'bank_usd'            => ['code' => 'BCU', 'name' => 'Banco USD', 'per_branch' => true],
    ],
];
