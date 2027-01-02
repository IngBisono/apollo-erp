<?php

declare(strict_types=1);

use Apollo\Platform\Observability\DiagnosticRetention;
use Apollo\Platform\Observability\ObservationStore;
use Apollo\Platform\Observability\RedMetrics;
use Apollo\Platform\Observability\SafeDiagnostics;
use Apollo\Platform\Observability\TraceContext;

$loader = require dirname(__DIR__, 2).'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', dirname(__DIR__, 2).'/modules/Apollo/Platform/src');
function telemetryCheck(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Telemetry assertion failed.');
    }
}
$trace = new TraceContext;
$trace->start('api');
$initial = $trace->fields();
$signed = $trace->envelope('synthetic-test-key');
telemetryCheck($trace->receive($signed, 'synthetic-test-key') && $trace->fields() === $initial);
foreach (['signature', 'trace_id', 'entry_point', 'schema_version'] as $field) {
    $tampered = $signed;
    $tampered[$field] = $field === 'schema_version' ? 2 : 'private@example.invalid';
    telemetryCheck(! $trace->receive($tampered, 'synthetic-test-key') && $trace->fields() !== $initial && $trace->fields()['entry_point'] === 'cli');
}
telemetryCheck(! $trace->receive($signed, 'another-operator-key'));
telemetryCheck(RedMetrics::route('api/apollo/v1/identity/memberships/private/history') === 'membership_history');
telemetryCheck(RedMetrics::route('api/apollo/v1/catalog/places/private/history') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/catalog/zones/private', 'PATCH') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/catalog/private/private', 'PATCH') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/parties/agencies/private/contacts/private/history') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/parties/agencies/private/suppliers/private', 'GET') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/rates/transfers/options', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/rates/transfers/private/history', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/rates/transfers/options', 'PATCH') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/rates/excursions', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/rates/excursions/options', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/rates/excursions/private/history', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/rates/excursions/private', 'PATCH') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/rates/excursions/options', 'PATCH') === 'other');
foreach (['supplier-transfers', 'supplier-excursions'] as $supplierRates) {
    foreach (['GET', 'POST'] as $method) {
        telemetryCheck(RedMetrics::route('api/apollo/v1/rates/'.$supplierRates, $method) === 'catalog');
    }
    foreach (['GET', 'PATCH'] as $method) {
        telemetryCheck(RedMetrics::route('api/apollo/v1/rates/'.$supplierRates.'/private', $method) === 'catalog');
    }
    telemetryCheck(RedMetrics::route('api/apollo/v1/rates/'.$supplierRates.'/private/history', 'GET') === 'catalog');
    telemetryCheck(RedMetrics::route('api/apollo/v1/rates/'.$supplierRates.'/private', 'DELETE') === 'other');
}
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/representatives', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/calendar', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/calendar/private', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/calendar/private', 'POST') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/voucher', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/operational-status', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/history', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/representatives', 'PATCH') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/voucher', 'POST') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/voucher-settings', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/voucher-settings/history', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/voucher/issues', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/voucher/issues/private/pdf', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/operational-status', 'POST') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/suspend', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/reactivate', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/cancel', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/restore', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/cancel', 'GET') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/reservations/private/restore', 'GET') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/excursions', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/excursions/private/availability', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/excursions/private/pickup', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/excursions/private/pickups', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/excursions/private/pickups/private', 'PATCH') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/excursions/private/pickups/private/history', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/excursions/private/pickups', 'PATCH') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/excursions/private/availability', 'POST') === 'other');
foreach (['GET exchange-rates', 'POST exchange-rates', 'GET exchange-rates/private', 'PATCH exchange-rates/private',
    'GET exchange-rates/private/history', 'POST exchange-rates/private/approval', 'GET entries', 'POST entries/export', 'GET entries/private', 'GET trial-balance', 'GET income-statement', 'GET balance-sheet', 'GET cash-flow',
    'GET periods', 'POST periods', 'GET periods/private/history', 'POST periods/private/closure', 'POST periods/private/reopening',
    'GET approvals', 'POST approvals/private/decision', 'GET billable-services', 'GET invoices', 'POST invoices', 'POST invoices/preview',
    'GET invoices/exceptions', 'GET invoices/private', 'POST invoices/private/pdf', 'GET credit-notes', 'POST credit-notes', 'GET credit-notes/private', 'POST credit-notes/private/pdf',
    'GET receipt-branches', 'GET direct-sales', 'GET receipts', 'POST receipts', 'GET receipts/private', 'POST receipts/private/pdf', 'POST receipts/private/reversal',
    'POST receipts/private/applications', 'GET receipt-applications', 'POST receipt-applications/private/release', 'GET invoice-balances', 'GET customer-statement', 'GET receivables-aging',
    'GET payment-terms', 'POST payment-terms', 'GET payment-terms/history',
    'GET deposits', 'POST deposits', 'GET deposits/private', 'POST deposits/private/reversal', 'GET reservations',
    'GET expenses', 'POST expenses', 'GET expenses/private', 'POST expenses/private/void', 'GET cash-closings', 'POST cash-closings', 'GET cash-closings/private',
    'POST cash-closings/private/difference', 'POST cash-closings/private/reopening', 'GET treasury-boxes', 'GET treasury-movements',
    'GET bank-reconciliations', 'POST bank-reconciliations', 'GET bank-reconciliations/private', 'PATCH bank-reconciliations/private', 'GET bank-reconciliations/private/movements',
    'POST bank-reconciliations/private/closure', 'POST bank-reconciliations/private/discard', 'POST bank-reconciliations/private/reopening',
    'GET payable-services', 'GET supplier-invoices', 'POST supplier-invoices', 'GET supplier-invoices/exceptions', 'GET supplier-invoices/private', 'POST supplier-invoices/private/void',
    'GET supplier-payments', 'POST supplier-payments', 'GET supplier-payments/private', 'GET supplier-payments/pending-cash',
    'POST supplier-payments/private/applications', 'GET supplier-applications', 'POST supplier-applications/private/release',
    'POST supplier-payments/private/reversal', 'GET approvals/private/supplier-applications', 'GET supplier-invoice-balances', 'GET payables-aging', 'GET supplier-statement'] as $endpoint) {
    [$method, $path] = explode(' ', $endpoint);
    telemetryCheck(RedMetrics::route('api/apollo/v1/finance/'.$path, $method) === 'catalog');
}
telemetryCheck(RedMetrics::route('api/apollo/v1/finance/entries', 'POST') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/services', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/services/private/events', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/services/private/costs', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/service-costs', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/service-costs', 'POST') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/services/private/cost-options', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/services/private/costs', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/suppliers', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/missions/private/assignment', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/missions/private/transitions', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/missions/private/route-review', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/missions/private/no-show', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/missions/private/no-show', 'GET') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/missions/private/assignment', 'DELETE') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/suppliers', 'POST') === 'other');
foreach (['drivers', 'vehicles'] as $fleet) {
    telemetryCheck(RedMetrics::route('api/apollo/v1/operations/'.$fleet, 'GET') === 'catalog');
    telemetryCheck(RedMetrics::route('api/apollo/v1/operations/'.$fleet, 'POST') === 'catalog');
    telemetryCheck(RedMetrics::route('api/apollo/v1/operations/'.$fleet.'/private', 'GET') === 'catalog');
    telemetryCheck(RedMetrics::route('api/apollo/v1/operations/'.$fleet.'/private', 'PATCH') === 'catalog');
    telemetryCheck(RedMetrics::route('api/apollo/v1/operations/'.$fleet.'/private/history', 'GET') === 'catalog');
    telemetryCheck(RedMetrics::route('api/apollo/v1/operations/'.$fleet.'/private', 'DELETE') === 'other');
}
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/unplanned-services', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/unplanned-services', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/unplanned-services/private/regularization', 'POST') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/unplanned-services/private/regularization-events', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/unplanned-services/private', 'GET') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/missions/private/resources', 'GET') === 'catalog');
telemetryCheck(RedMetrics::route('api/apollo/v1/operations/missions/private/resources', 'POST') === 'other');
telemetryCheck(RedMetrics::route('api/apollo/v1/identity/memberships/private', 'PATCH') === 'membership_revise');
telemetryCheck(RedMetrics::route('api/apollo/v1/private@example.invalid') === 'other');
$rejected = false;
try {
    RedMetrics::sample('private@example.invalid', 200, 3);
} catch (InvalidArgumentException) {
    $rejected = true;
}
telemetryCheck($rejected);
$directory = (string) getenv('APOLLO_OBSERVATION_STORAGE').'/app/private/observability-unit';
telemetryCheck(str_contains($directory, 'apollo-observation-'));
$store = new ObservationStore($directory);
for ($i = 0; $i < 20; $i++) {
    telemetryCheck($store->record('session_show', 500, 100));
}
telemetryCheck($store->evaluate()['state'] === 'incident' && $store->evaluate() === []);
$state = $store->snapshot();
telemetryCheck($state['alert_active'] && count($state['alerts']) === 1);
$state['minutes'] = [(string) (intdiv(time(), 60) - 6) => reset($state['minutes'])];
file_put_contents($directory.'/red.json', json_encode($state, JSON_THROW_ON_ERROR));
telemetryCheck($store->evaluate() === [] && $store->snapshot()['alert_active']);
for ($i = 0; $i < 20; $i++) {
    telemetryCheck($store->record('session_show', 200, 50));
}
telemetryCheck($store->evaluate()['state'] === 'recovered' && $store->evaluate() === []);
telemetryCheck(! $store->snapshot()['alert_active'] && count($store->snapshot()['alerts']) === 2);
$state['minutes'] = [(string) (intdiv(time(), 60) - 61) => reset($state['minutes'])];
file_put_contents($directory.'/red.json', json_encode($state, JSON_THROW_ON_ERROR));
telemetryCheck($store->snapshot()['minutes'] === [] && $store->snapshot()['alert_active']);
telemetryCheck($store->evaluate() === [] && $store->snapshot()['alert_active']);
telemetryCheck($store->record('queue', 200, 2) && count($store->snapshot()['minutes']) === 1);
$corrupt = $store->snapshot();
$valid = $corrupt;
foreach (['0'.intdiv(time(), 60), (string) (intdiv(time(), 60) + 60), str_repeat('9', 30), '-1'] as $minute) {
    $corrupt = $valid;
    $corrupt['minutes'] = [$minute => reset($valid['minutes'])];
    file_put_contents($directory.'/red.json', json_encode($corrupt, JSON_THROW_ON_ERROR));
    telemetryCheck(! $store->record('queue', 200, 2));
}
foreach (['2026-02-30T12:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T12:60:00Z'] as $timestamp) {
    $corrupt = $valid;
    $corrupt['alerts'][0]['timestamp'] = $timestamp;
    file_put_contents($directory.'/red.json', json_encode($corrupt, JSON_THROW_ON_ERROR));
    telemetryCheck(! $store->record('queue', 200, 2));
}
$corrupt = $valid;
$corrupt['alert_active'] = ! $corrupt['alert_active'];
file_put_contents($directory.'/red.json', json_encode($corrupt, JSON_THROW_ON_ERROR));
telemetryCheck(! $store->record('queue', 200, 2));
file_put_contents($directory.'/red.json', json_encode($valid, JSON_THROW_ON_ERROR));
telemetryCheck($store->record('queue', 200, 2));
$corrupt = $store->snapshot();
$corrupt['minutes'][(string) intdiv(time(), 60)]['private@example.invalid'] = [];
file_put_contents($directory.'/red.json', json_encode($corrupt, JSON_THROW_ON_ERROR));
telemetryCheck(! $store->record('queue', 200, 2));
$retention = new DiagnosticRetention($directory.'/diagnostics');
$line = SafeDiagnostics::encode('api.completed', outcome: 'success', trace: $trace)."\n";
for ($i = 0; $i < 500; $i++) {
    telemetryCheck($retention->retain($line));
}
telemetryCheck(filesize($directory.'/diagnostics/events.jsonl') <= 65536 && filesize($directory.'/diagnostics/events.previous.jsonl') <= 65536);
telemetryCheck(! $retention->retain("{\"email\":\"private@example.invalid\"}\n"));
$expired = json_decode(trim($line), true, flags: JSON_THROW_ON_ERROR);
$expired['timestamp'] = gmdate('Y-m-d\TH:i:s\Z', time() - 86500);
file_put_contents($directory.'/diagnostics/events.previous.jsonl', json_encode($expired, JSON_THROW_ON_ERROR)."\n");
telemetryCheck($retention->prune() && ! file_exists($directory.'/diagnostics/events.previous.jsonl'));
$saturated = ['schema_version' => 1, 'minutes' => [], 'alert_active' => false, 'alerts' => []];
$maxSample = ['requests' => 1000000000, 'errors' => 1000000000,
    'histogram'          => array_fill_keys(RedMetrics::BUCKETS, 1000000000), 'over_5000' => 0];
for ($i = 0; $i < 60; $i++) {
    $saturated['minutes'][(string) (intdiv(time(), 60) - $i)] = array_fill_keys(RedMetrics::ROUTES, $maxSample);
}
$encoded = json_encode($saturated, JSON_THROW_ON_ERROR);
telemetryCheck(strlen($encoded) < 262144);
file_put_contents($directory.'/red.json', $encoded);
telemetryCheck($store->record('queue', 500, 9000) && $store->snapshot()['minutes'][(string) intdiv(time(), 60)]['queue'] === $maxSample);
$linked = $directory.'/linked-json';
telemetryCheck(link($directory.'/red.json', $linked));
telemetryCheck(! $store->record('queue', 200, 1));
unlink($linked);
$target = $directory.'/directory-target';
mkdir($target);
$linkedDirectory = @symlink($target, $directory.'/directory-link');
telemetryCheck($linkedDirectory || PHP_OS_FAMILY === 'Windows');
if ($linkedDirectory) {
    telemetryCheck(! (new ObservationStore($directory.'/directory-link'))->record('queue', 200, 1));
}
echo "Apollo telemetry primitives verified\n";
