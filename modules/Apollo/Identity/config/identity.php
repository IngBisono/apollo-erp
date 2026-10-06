<?php

declare(strict_types=1);

return [
    'operator_id'     => env('APOLLO_OPERATOR_ID'),
    'frontend_origin' => env('APOLLO_FRONTEND_ORIGIN', env('APP_URL', 'http://localhost')),
];
