<?php

declare(strict_types=1);

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Application\Parties;
use Apollo\Parties\Application\PartyCommand;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyConflict;
use Apollo\Parties\Domain\PartyKind;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;
use Webkul\Partner\Models\Partner;
use Webkul\Security\Models\User;

require dirname(__DIR__).'/identity/support.php';
require dirname(__DIR__).'/core/postgres-contention.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'Party fixture: '.$error::class.' at '.basename($error->getFile()).':'.$error->getLine().PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-') &&
    DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable PostgreSQL required');

const PARTY_OPERATOR = 'operator-party-fixture';

$contending = ($argv[1] ?? '') === 'contender';
$input = $contending ? json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR) : [];
$userId = $contending ? $input['actor'] : (int) User::withoutEvents(fn () => User::query()->forceCreate([
    'name'     => 'Synthetic audit actor', 'email' => Str::uuid().'@example.invalid',
    'password' => Hash::make(Str::random(32)), 'is_active' => true,
])->getKey());
$app->instance(OperatorAccess::class, new class($userId) implements OperatorAccess
{
    public function __construct(private readonly int $userId) {}

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        return new AuthorizedActor($this->userId, 'a518f09e-fe26-4bd0-90a9-be1262486314', PARTY_OPERATOR, null);
    }
});
$parties = $app->make(Parties::class);

function agencyCommand(string $id, string $operation, int $revision = 0, bool $active = true): PartyCommand
{
    return new PartyCommand(PartyKind::Agency, null, $id, $operation, $revision, $active, 'required', [], null,
        $revision === 0 ? new PartnerDetails('Synthetic PG duplicate', '909-103-050', 'pg-private@example.invalid', '809-555-0101') : null, null);
}

if ($contending) {
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        echo json_encode($parties->apply(agencyCommand($input['id'], $input['operation'], $input['revision'])), JSON_THROW_ON_ERROR);
    } catch (PartyConflict) {
        echo '{"conflict":true}';
    }
    exit;
}

function raceParty(Parties $parties, int $userId, PartyCommand $winner, PartyCommand $contender): array
{
    $connection = 'apollo-party-fixture-'.Str::uuid();
    $process = new Process([PHP_BINARY, __FILE__, 'contender'], input: json_encode([
        'connection' => $connection, 'actor' => $userId, 'id' => $contender->id, 'operation' => $contender->operationId,
        'revision'   => $contender->expectedRevision,
    ], JSON_THROW_ON_ERROR), timeout: 45);

    return json_decode(postgresContender($process, $connection, fn () => $parties->apply($winner)), true, flags: JSON_THROW_ON_ERROR);
}

function rejectsPartySql(callable $query, string $state): void
{
    try {
        $query();
        check(false, 'PostgreSQL was expected to reject the statement');
    } catch (QueryException $error) {
        check($error->getCode() === $state, 'Unexpected SQLSTATE: '.$error->getCode());
    }
}

$id = (string) Str::uuid();
$create = agencyCommand($id, $id);
$first = raceParty($parties, $userId, $create, $create);
$partnerId = $first['partner_id'];
check($first['id'] === $id && $first['revision'] === 1, 'Concurrent replay returns the committed profile.');
check(Partner::query()->where('tax_id', '909103050')->count() === 1, 'Only one canonical company persisted.');
check(DB::table('apollo_parties_changes')->where('operation_id', $id)->count() === 1, 'Only one journal entry persisted.');
$revise = agencyCommand($id, (string) Str::uuid(), 1, false);
check(raceParty($parties, $userId, $revise, agencyCommand($id, (string) Str::uuid(), 1)) === ['conflict' => true],
    'A concurrent stale revision is rejected.');

$profile = $parties->find(PartyKind::Agency, null, $id);
check($profile['email'] === 'pg-private@example.invalid' && $profile['available'] === false, 'Canonical data comes from the original partner.');
$history = $parties->history(PartyKind::Agency, null, $id, 1)['data'];
check($history[0]['actor_name'] === 'Synthetic audit actor' && ! array_key_exists('actor_membership_id', $history[0]) &&
    ! array_key_exists('fingerprint', $history[0]),
    'History uses the public actor name and omits replay metadata.');
check(! str_contains(json_encode($history, JSON_THROW_ON_ERROR), 'pg-private'), 'The journal does not copy personal values.');

$rows = DB::table('apollo_parties_profiles');
rejectsPartySql(fn () => $rows->insert([
    'operator_id' => 'operator-unrelated', 'id' => (string) Str::uuid(), 'kind' => 'suppliers', 'partner_id' => $partnerId,
    'active'      => true, 'revision' => 1, 'services' => '["transport"]',
]), '23P01');
rejectsPartySql(fn () => $rows->insert([
    'operator_id' => 'operator-unrelated', 'id' => (string) Str::uuid(), 'kind' => 'contacts', 'partner_id' => $partnerId + 10000,
    'agency_id'   => $id, 'active' => true, 'revision' => 1, 'services' => '[]',
]), '23503');
rejectsPartySql(fn () => DB::table('apollo_parties_changes')->where('operation_id', $id)->delete(), '23514');
rejectsPartySql(fn () => DB::table('apollo_parties_changes')->where('operation_id', $id)->update(['actor_user_id' => 23]), '23514');

$rollback = (string) Str::uuid();
DB::statement('ALTER TABLE apollo_parties_changes ADD CONSTRAINT apollo_party_fixture_failure CHECK (operation_id <> '.DB::getPdo()->quote($rollback).')');
try {
    rejectsPartySql(fn () => $parties->apply(new PartyCommand(PartyKind::Agency, null, $rollback, $rollback, 0, true,
        'optional', [], null, new PartnerDetails('Synthetic rollback party', '919-121-515', null, null), null)), '23514');
    check(! Partner::query()->where('tax_id', '919121515')->exists(), 'Audit failure rolls back canonical creation too.');
    check(! DB::table('apollo_parties_profiles')->where('id', $rollback)->exists(), 'Audit failure rolls back tourism profile.');
} finally {
    DB::statement('ALTER TABLE apollo_parties_changes DROP CONSTRAINT apollo_party_fixture_failure');
}

User::withoutEvents(fn () => User::query()->whereKey($userId)->firstOrFail()->delete());
check($parties->history(PartyKind::Agency, null, $id, 1)['data'][0]['actor_name'] === null, 'A deleted actor has no display name.');
echo "Apollo parties PostgreSQL partner integrity, concurrency and audit verified\n";
