<?php

declare(strict_types=1);

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Application\Parties;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyCommand;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Application\SharedPartnerChangeDenied;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyConflict;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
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
$access = new class($userId) implements OperatorAccess
{
    public array $granted = ['configuration.manage'];

    public function __construct(private readonly int $userId) {}

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        if (array_intersect($capabilities, $this->granted) === []) {
            throw new AccessDenied;
        }

        return new AuthorizedActor($this->userId, 'a518f09e-fe26-4bd0-90a9-be1262486314', PARTY_OPERATOR, null);
    }
};
$app->instance(OperatorAccess::class, $access);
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

$supplierId = (string) Str::uuid();
$changedCanonical = new PartnerDetails('Synthetic shared supplier edit', '909103051', 'shared-edit@example.invalid', '809-555-0102');
$access->granted = ['operations.dispatch'];
try {
    $parties->apply(new PartyCommand(PartyKind::Supplier, null, $supplierId, $supplierId, 0, false, null,
        ['transport'], $partnerId, $changedCanonical, $profile['partner_version']));
    check(false, 'A limited actor cannot change canonical data while linking an agency partner.');
} catch (SharedPartnerChangeDenied) {
    check(! DB::table('apollo_parties_profiles')->where('id', $supplierId)->exists(), 'Denied link creates no supplier.');
    check(! DB::table('apollo_parties_changes')->where('operation_id', $supplierId)->exists(), 'Denied link creates no audit.');
}
$linked = $parties->apply(new PartyCommand(PartyKind::Supplier, null, $supplierId, $supplierId, 0, false, null,
    ['transport'], $partnerId, null, null));
check($linked['partner_id'] === $partnerId && $linked['active'] === false, 'Dispatch alone can link an existing partner and create a supplier.');
$activated = $parties->apply(new PartyCommand(PartyKind::Supplier, null, $supplierId, (string) Str::uuid(), 1, true, null,
    ['transport'], null, null, null));
check($activated['revision'] === 2 && $activated['active'] === true, 'Dispatch alone can activate the supplier.');

$beforeSupplier = $parties->find(PartyKind::Supplier, null, $supplierId);
$beforeAudit = $parties->history(PartyKind::Supplier, null, $supplierId, 1);
$sharedEdit = new PartyCommand(PartyKind::Supplier, null, $supplierId, (string) Str::uuid(), 2, true, null,
    ['excursion'], null, $changedCanonical, $profile['partner_version']);
foreach (['reservations.write', 'operations.dispatch'] as $capability) {
    $access->granted = [$capability];
    try {
        $parties->apply($sharedEdit);
        check(false, 'Only configuration can edit the shared canonical partner.');
    } catch (SharedPartnerChangeDenied) {
        check($parties->find(PartyKind::Supplier, null, $supplierId) === $beforeSupplier, 'Denied edit preserves profile and canonical data.');
        check($parties->history(PartyKind::Supplier, null, $supplierId, 1) === $beforeAudit, 'Denied edit preserves history.');
    }
}
$access->granted = ['configuration.manage'];
check($parties->find(PartyKind::Agency, null, $id) === $profile, 'Denied link and edits preserve the agency.');
check($parties->apply($sharedEdit)['revision'] === 3, 'Configuration alone can make the shared edit.');
check($parties->find(PartyKind::Agency, null, $id)['name'] === $changedCanonical->name, 'The edit reaches the canonical agency.');

$access->granted = ['reservations.write'];
$retained = $parties->apply(new PartyCommand(PartyKind::Supplier, null, $supplierId, (string) Str::uuid(), 3, true, null,
    ['transport'], null, $changedCanonical, $parties->find(PartyKind::Supplier, null, $supplierId)['partner_version']));
check($retained['services'] === ['transport'], 'Reservations can save services while resending identical canonical fields.');
check($parties->history(PartyKind::Supplier, null, $supplierId, 1)['data'][0]['canonical_fields'] === [], 'Identical fields create no canonical audit.');

$access->granted = ['operations.dispatch'];
$standaloneId = (string) Str::uuid();
$standalone = $parties->apply(new PartyCommand(PartyKind::Supplier, null, $standaloneId, $standaloneId, 0, true, null,
    ['transport'], null, new PartnerDetails('Synthetic standalone supplier', null, null, null), null));
$standaloneVersion = $parties->find(PartyKind::Supplier, null, $standaloneId)['partner_version'];
$access->granted = ['reservations.write'];
$parties->apply(new PartyCommand(PartyKind::Supplier, null, $standaloneId, (string) Str::uuid(), $standalone['revision'], true, null,
    ['transport'], null, new PartnerDetails('Synthetic standalone supplier edit', null, null, null), $standaloneVersion));
check($parties->find(PartyKind::Supplier, null, $standaloneId)['name'] === 'Synthetic standalone supplier edit', 'Reservations can edit an unshared partner.');
$access->granted = ['configuration.manage'];

$rows = DB::table('apollo_parties_profiles');
rejectsPartySql(fn () => $rows->insert([
    'operator_id' => 'operator-unrelated', 'id' => (string) Str::uuid(), 'kind' => 'agencies', 'partner_id' => $standalone['partner_id'],
    'active'      => true, 'revision' => 1, 'reference_policy' => 'required', 'services' => '[]',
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

$directory = $app->make(PartnerDirectory::class);
$store = $app->make(PartyStore::class);
$parent = $directory->create(PartyKind::Agency, null, new PartnerDetails('Synthetic parent agency', null, null, null), $userId);
$parentId = (string) Str::uuid();
$store->save(PARTY_OPERATOR, new PartyProfile(PartyKind::Agency, $parentId, $parent->id, null, true, 1, 'optional', []));

foreach (PartyKind::cases() as $index => $kind) {
    $agencyId = $kind === PartyKind::Contact ? $parentId : null;
    $canonicalParentId = $agencyId === null ? null : $parent->id;
    $idsByRank = [];
    foreach ([...range(26, 0), 25] as $rank) {
        $name = sprintf('%s  %02d', $rank % 2 === 0 ? 'PÁGING' : 'pâging', $rank);
        $partner = $directory->create($kind, $canonicalParentId, new PartnerDetails($name, null, null, null), $userId);
        $profileId = (string) Str::uuid();
        $store->save(PARTY_OPERATOR, new PartyProfile($kind, $profileId, $partner->id, $agencyId, true, 1,
            $kind === PartyKind::Agency ? 'optional' : null, $kind === PartyKind::Supplier ? ['transport'] : []));
        $idsByRank[$rank][] = $profileId;
        if ($rank === 0) {
            Partner::query()->whereKey($partner->id)->firstOrFail()->deleteQuietly();
        }
    }
    $archivedId = $idsByRank[0][0];
    unset($idsByRank[0]);
    ksort($idsByRank);
    sort($idsByRank[25], SORT_STRING);
    $expected = [...array_merge(...$idsByRank), $archivedId];
    $firstPage = $parties->list($kind, $agencyId, ['q' => 'paging'], 1);
    $secondPage = $parties->list($kind, $agencyId, ['q' => 'paging'], 2);
    check($firstPage['has_more'] && ! $secondPage['has_more'] && count($firstPage['data']) === Parties::PAGE_SIZE,
        'Paging preserves the page boundary for '.$kind->value);
    check(array_column([...$firstPage['data'], ...$secondPage['data']], 'id') === $expected,
        'Canonical names sort before pagination, ties cross the boundary by ID and an archived partner sorts last for '.$kind->value);
    check($secondPage['data'][array_key_last($secondPage['data'])]['partner_status'] === 'archived',
        'The archived partner remains visible for '.$kind->value);

    $missingId = (string) Str::uuid();
    $store->save(PARTY_OPERATOR, new PartyProfile($kind, $missingId, 2_000_000_000 + $index, $agencyId, true, 1,
        $kind === PartyKind::Agency ? 'optional' : null, $kind === PartyKind::Supplier ? ['transport'] : []));
    $unfiltered = $parties->list($kind, $agencyId, [], 2);
    $last = array_column(array_slice($unfiltered['data'], -2), 'partner_status', 'id');
    $unavailable = [$archivedId => 'archived', $missingId => 'unavailable'];
    ksort($unavailable, SORT_STRING);
    check($last === $unavailable,
        'Archived and missing partners sort after all available partners for '.$kind->value);
}

User::withoutEvents(fn () => User::query()->whereKey($userId)->firstOrFail()->delete());
check($parties->history(PartyKind::Agency, null, $id, 1)['data'][0]['actor_name'] === null, 'A deleted actor has no display name.');

$rawPartner = Partner::withoutEvents(fn () => Partner::query()->create([
    'name' => 'Synthetic raw tax partner', 'account_type' => 'company', 'tax_id' => '1-01-12345-6',
]));
$rawAgencyId = (string) Str::uuid();
$parties->apply(new PartyCommand(PartyKind::Agency, null, $rawAgencyId, $rawAgencyId, 0, true, 'optional', [], (int) $rawPartner->getKey(), null, null));
$rawProfile = $parties->find(PartyKind::Agency, null, $rawAgencyId);
$parties->apply(new PartyCommand(PartyKind::Agency, null, $rawAgencyId, (string) Str::uuid(), 1, true, 'required', [], null,
    new PartnerDetails('Synthetic raw tax partner', '1-01-12345-6', null, null), $rawProfile['partner_version']));
check(Partner::query()->whereKey($rawPartner->getKey())->value('tax_id') === '1-01-12345-6', 'Formatted tax ID is preserved when only normalization differs.');
check($parties->history(PartyKind::Agency, null, $rawAgencyId, 1)['data'][0]['canonical_fields'] === [], 'Resending formatted tax ID logs no canonical change.');
check($parties->find(PartyKind::Agency, null, $rawAgencyId)['partner_version'] === $rawProfile['partner_version'], 'Resending formatted tax ID keeps canonical version.');
$parties->apply(new PartyCommand(PartyKind::Agency, null, $rawAgencyId, (string) Str::uuid(), 2, true, 'required', [], null,
    new PartnerDetails('Synthetic renamed tax partner', '1-01-12345-6', null, null), $rawProfile['partner_version']));
check(Partner::query()->whereKey($rawPartner->getKey())->value('name') === 'Synthetic renamed tax partner', 'Other canonical edits still apply.');
check(Partner::query()->whereKey($rawPartner->getKey())->value('tax_id') === '1-01-12345-6', 'Formatted tax ID stays preserved when another field changes.');
check($parties->history(PartyKind::Agency, null, $rawAgencyId, 1)['data'][0]['canonical_fields'] === ['name'], 'Only the actually changed canonical field is audited.');

echo "Apollo parties PostgreSQL partner integrity, concurrency, audit and canonical paging verified\n";
