<?php

declare(strict_types=1);

use Apollo\Testing\SyntheticDiagnosticJob;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Route;

$app = require __DIR__.'/fixture.php';
Route::post('/api/apollo/v1/diagnostic-fixture', function () {
    DB::transaction(function (): void {
        Queue::push(new SyntheticDiagnosticJob((string) getenv('APOLLO_DIAGNOSTIC_SENTINEL')));
        Queue::push(new SyntheticDiagnosticJob('synthetic-success-control', false));
    });

    return response()->json(['data' => ['queued' => true]], 202);
});
Route::get('/api/apollo/v1/diagnostic-fixture', function () {
    $fail = DB::table('apollo_observation_failure_control')->value('fail');
    DB::select('SELECT CAST(? AS integer)', [$fail ? (string) getenv('APOLLO_DIAGNOSTIC_SENTINEL') : '1']);

    return response()->json(['data' => ['ok' => true]]);
});
$app->handleRequest(Request::capture());
