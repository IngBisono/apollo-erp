<?php

declare(strict_types=1);

// Printed until the operator saves its own settings in Apollo. Synthetic defaults: every installation sets its own.
// {phone} is replaced by the phone.
return [
    'trade_name'   => env('APOLLO_VOUCHER_TRADE_NAME', 'Agencia de Ejemplo'),
    'legal_name'   => env('APOLLO_VOUCHER_LEGAL_NAME', 'Agencia de Ejemplo, S.R.L.'),
    'tax_id'       => env('APOLLO_VOUCHER_TAX_ID', '000-00000-0'),
    'address'      => env('APOLLO_VOUCHER_ADDRESS', 'Calle de Ejemplo 1, Ciudad de Ejemplo'),
    'phone'        => env('APOLLO_VOUCHER_PHONE', '809-555-0100'),
    'email'        => env('APOLLO_VOUCHER_EMAIL', 'reservas@example.invalid'),
    'website'      => env('APOLLO_VOUCHER_WEBSITE', 'www.example.invalid'),
    // Absolute path of a PNG or JPEG outside the repository. Without a readable file there is no logo.
    'logo_path'    => env('APOLLO_VOUCHER_LOGO_PATH'),
    'instructions' => [
        'transfer' => [
            'Si necesita asistencia, contáctenos al {phone}.',
            'Damos seguimiento a la llegada de su vuelo.',
            'A la salida del aeropuerto le espera un representante uniformado con un letrero.',
            'Dispone de entre 15 minutos y 1 hora para pasar aduanas y recoger su equipaje. Si necesita más tiempo, avísenos; de lo contrario perderá el transporte.',
            'Para evitar estafas, no compre actividades a otras personas en el aeropuerto ni en el hotel.',
            'Nota: el día anterior a su traslado, contáctenos al {phone}.',
        ],
        'excursion' => [
            'Si necesita asistencia, contáctenos al {phone}.',
            'Esté en el punto de recogida a la hora indicada en este voucher y llévelo con usted, impreso o en su teléfono.',
            'Para evitar estafas, no compre actividades a otras personas en el hotel.',
            'Nota: el día anterior a su excursión, contáctenos al {phone}.',
        ],
    ],
];
