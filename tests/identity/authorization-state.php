<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;

// Included only after session-fixture.php validates its disposable PostgreSQL DB.
$snapshot = static function (): string {
    $state = [];
    foreach (['users'                             => 'id', 'partners_partners' => 'id', 'apollo_identity_memberships' => 'id',
        'apollo_identity_membership_changes'      => 'operation_id', 'apollo_identity_security_events' => 'id',
        'apollo_identity_mfa_recovery_states'     => 'user_id', 'apollo_identity_mfa_recovery_grants' => 'operation_id',
        'apollo_identity_mfa_recovery_challenges' => 'id', 'password_reset_tokens' => 'email',
        'jobs'                                    => 'id', 'failed_jobs' => 'id'] as $table => $key) {
        $state[$table] = DB::table($table)->orderBy($key)->get()->all();
    }

    // Only a digest leaves this process; credentials and recovery grants do not.
    return hash('sha256', json_encode($state, JSON_THROW_ON_ERROR));
};
if ($action === 'authorization-state-control') {
    $before = $snapshot();
    DB::beginTransaction();
    try {
        $id = DB::table('apollo_identity_memberships')->orderBy('id')->value('id');
        check(is_string($id), 'A real membership must exist for the state oracle control');
        DB::table('apollo_identity_memberships')->where('id', $id)->increment('revision');
        check($snapshot() !== $before, 'State oracle must detect an actual canonical mutation');
    } finally {
        DB::rollBack();
    }
    check($snapshot() === $before, 'Oracle control must leave no mutation');
    echo 'Fixture action verified';
} else {
    check($action === 'authorization-state', 'Only the bounded state oracle is supported');
    echo $snapshot();
}
