<?php

declare(strict_types=1);

use Apollo\Identity\Domain\EnrollmentRejected;
use Apollo\Identity\Infrastructure\SessionAuthentication;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Webkul\Security\Models\User;

$recoveryStage = 'sealed authentication proof';
$sealUser = user();
$sealPassword = bin2hex(random_bytes(24));
User::withoutEvents(fn () => $sealUser->forceFill(['password' => Hash::make($sealPassword), 'app_authentication_secret' => null])->save());
membership($sealUser, 'reservations', ['starts_at' => gmdate('c', time() - 60)]);
Auth::forgetGuards();
$sealRequest = Request::create('/');
$sealSession = app('session')->driver();
$sealSession->start();
$sealRequest->setLaravelSession($sealSession);
$sealRequest->setUserResolver(fn (?string $guard = null) => Auth::guard($guard)->user());
app()->instance('request', $sealRequest);
$sealAuthentication = app(SessionAuthentication::class);
$sealLogin = $sealAuthentication->login(['email' => $sealUser->email, 'password' => $sealPassword]);
check($sealLogin['status'] === 'authenticated', 'Sealed proof has a real credential positive control');
$sealAuthentication->stamp($sealRequest, false, $sealLogin['fingerprint']);
check($sealAuthentication->valid($sealRequest), 'Positive captured login proof validates');
$recoveryStore->atomic('operator-a', [$sealUser->id], function () use ($recoveryStore, $sealUser): array {
    $recoveryStore->saveState($recoveryStore->state($sealUser->id)->begin(), 0);

    return [];
});
check(! $sealAuthentication->valid($sealRequest), 'Pending recovery denies current proof');
$recoveryStore->atomic('operator-a', [$sealUser->id], function () use ($recoveryStore, $sealUser): array {
    $recoveryStore->saveState($recoveryStore->state($sealUser->id)->finish(), 1);

    return [];
});
$sealAuthentication->stamp($sealRequest, false, $sealLogin['fingerprint']);
check($sealRequest->session()->get('apollo.authentication.fingerprint') === $sealLogin['fingerprint'], 'Stamp preserves the committed epoch instead of silently refreshing it');
check(! $sealAuthentication->valid($sealRequest), 'Old proof stays denied after pending clears');
fails(fn () => $sealAuthentication->revokeOthers($sealRequest, $sealPassword), AuthenticationException::class);
$sealFresh = $sealAuthentication->login(['email' => $sealUser->email, 'password' => $sealPassword]);
$sealAuthentication->stamp($sealRequest, false, $sealFresh['fingerprint']);
check($sealAuthentication->valid($sealRequest), 'Fresh authenticated proof accepts the new epoch');
// Preserve the old guard model deliberately; validity must reread canonical credentials.
DB::table('users')->where('id', $sealUser->id)->update(['password' => Hash::make(bin2hex(random_bytes(24)))]);
check(! $sealAuthentication->valid($sealRequest), 'Stale guard cannot authorize after canonical password changes');
fails(fn () => $sealAuthentication->completeEnrollment($sealRequest, $sealUser, $sealFresh['fingerprint']), EnrollmentRejected::class);
check(! $sealAuthentication->valid($sealRequest), 'Rejected stale enrollment completion leaves no authenticated proof');
echo "Apollo MFA recovery sealed authentication verified\n";
