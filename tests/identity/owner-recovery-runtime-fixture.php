<?php

declare(strict_types=1);

use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Owner\LocalOwnerPolicy;
use Apollo\Platform\OwnerDelivery\OwnerRecoveryDelivery;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Webkul\Security\Models\User;

$stage = 'guard';
function requireOwnerRuntime(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Synthetic owner runtime failed.');
    }
}
try {
    requireOwnerRuntime(PHP_SAPI === 'cli' && (bool) preg_match('/^apollo-lifecycle-[a-f0-9-]{36}$/D', (string) getenv('APOLLO_OWNER_COMPOSITION_TEST')));
    $app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    requireOwnerRuntime(DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_lifecycle');
    $input = json_decode(stream_get_contents(STDIN, 16385), true, 8, JSON_THROW_ON_ERROR);
    $action = $argv[1] ?? '';
    $user = User::query()->where('email', 'owner-composition@example.invalid')->sole();
    $stage = $action;
    if ($action === 'inspect') {
        $state = DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $user->id)->sole();
        $output = ['pending' => $state->pending, 'revision' => $state->revision,
            'grants'         => DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $user->id)->count()];
    } elseif ($action === 'expire-artifact' || $action === 'enroll') {
        $policy = LocalOwnerPolicy::forHost($app->make(OwnerPolicyRegistry::class), $input['policy']);
        $context = $policy->current();
        OwnerRecoveryDelivery::operation($input['operation_id']);
        if ($action === 'expire-artifact') {
            $path = $context->deliveryDirectory.DIRECTORY_SEPARATOR.$input['operation_id'].'.grant';
            $data = json_decode(file_get_contents($path), true, 8, JSON_THROW_ON_ERROR);
            requireOwnerRuntime($data['operation_id'] === $input['operation_id']);
            $data['expires_at'] = '2000-01-01T00:00:00.000000Z';
            file_put_contents($path, json_encode($data, JSON_THROW_ON_ERROR));
            $output = ['status' => 'artifact_expired'];
        } else {
            $stage = 'private-consumption';
            $receipt = (new OwnerRecoveryDelivery($policy))->take($input['operation_id']);
            $descriptor = json_decode((string) getenv('APOLLO_RUNTIME_CONTEXT'), true, 8, JSON_THROW_ON_ERROR);
            $origin = $descriptor['trusted_origin'];
            requireOwnerRuntime((bool) preg_match('~^http://127\.0\.0\.1:[0-9]+$~D', $origin));
            $makeClient = static function () use ($origin): Closure {
                $curl = curl_init();
                $csrf = null;
                curl_setopt_array($curl, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
                    CURLOPT_CONNECTTIMEOUT                       => 2, CURLOPT_TIMEOUT => 10, CURLOPT_COOKIEFILE => '']);

                return static function (string $path = '/session', string $method = 'GET', ?array $body = null, int $status = 200) use ($curl, &$csrf, $origin): array {
                    $headers = ['Accept: application/json', 'Origin: '.$origin, 'Content-Type: application/json'];
                    if ($csrf !== null) {
                        $headers[] = 'X-CSRF-TOKEN: '.$csrf;
                    }
                    curl_setopt_array($curl, [CURLOPT_URL => $origin.'/api/apollo/v1'.$path, CURLOPT_CUSTOMREQUEST => $method,
                        CURLOPT_HTTPHEADER                => $headers, CURLOPT_POSTFIELDS => $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR)]);
                    $bytes = curl_exec($curl);
                    requireOwnerRuntime(is_string($bytes) && strlen($bytes) <= 65536 && curl_getinfo($curl, CURLINFO_RESPONSE_CODE) === $status);
                    $response = json_decode($bytes, true, 32, JSON_THROW_ON_ERROR);
                    if (isset($response['data']['csrf_token'])) {
                        $csrf = $response['data']['csrf_token'];
                    }

                    return $response['data'] ?? [];
                };
            };
            $client = $makeClient();
            $stage = 'pending-login';
            requireOwnerRuntime($client()['authenticated'] === false);
            $credentials = ['email' => $user->email, 'password' => $input['password']];
            $client('/session/login', 'POST', $credentials, 422);
            $client();
            $stage = 'start-enrollment';
            $start = $client('/session/mfa/recovery/start', 'POST', [...$credentials, 'authorization_token' => $receipt['authorization_token']]);
            requireOwnerRuntime($start['authenticated'] === false && (bool) preg_match('/^[A-Z2-7]{16}$/D', $start['secret']));
            $stage = 'single-use-grant';
            $outsider = $makeClient();
            $outsider();
            $outsider('/session/mfa/recovery/start', 'POST', [...$credentials, 'authorization_token' => $receipt['authorization_token']], 422);
            $client('/identity', 'GET', null, 401);
            $stage = 'confirm-enrollment';
            $code = AppAuthentication::make()->getCurrentCode($user, $start['secret']);
            $client('/session/mfa/recovery/confirm', 'POST', ['code' => $code === '000000' ? '111111' : '000000'], 422);
            $confirmed = $client('/session/mfa/recovery/confirm', 'POST', ['code' => AppAuthentication::make()->getCurrentCode($user, $start['secret'])]);
            requireOwnerRuntime($confirmed['authenticated'] === true && count(array_unique($confirmed['recovery_codes'])) === 8);
            requireOwnerRuntime($client('/identity')['user_id'] === $user->id);
            $stage = 'canonical-storage';
            $user->refresh();
            requireOwnerRuntime($user->getAppAuthenticationSecret() === $start['secret'] && $user->getRawOriginal('app_authentication_secret') !== $start['secret']);
            $hashes = $user->getAppAuthenticationRecoveryCodes();
            foreach ($confirmed['recovery_codes'] as $index => $value) {
                requireOwnerRuntime(Hash::check($value, $hashes[$index]));
            }
            $state = DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $user->id)->sole();
            requireOwnerRuntime(! $state->pending && $state->revision === 4 && hash('sha256', $user->password) === $input['password_digest']);
            requireOwnerRuntime(DB::table('apollo_identity_security_events')->where('user_id', $user->id)->where('event', 'mfa_recovered')->count() === 1);
            $stage = 'old-and-new-codes';
            $client('/session/logout', 'POST');
            $client();
            $client('/session/login', 'POST', [...$credentials, 'recovery_code' => 'synthetic-old-recovery'], 422);
            $client();
            $client('/session/login', 'POST', [...$credentials, 'recovery_code' => $confirmed['recovery_codes'][0]]);
            $client('/session/logout', 'POST');
            $client();
            $client('/session/login', 'POST', [...$credentials, 'recovery_code' => $confirmed['recovery_codes'][0]], 422);
            $output = ['status' => 'enrolled', 'revision' => 4];
        }
    } else {
        throw new RuntimeException;
    }
    echo json_encode($output, JSON_THROW_ON_ERROR);
} catch (Throwable) {
    // Internal failure envelope; the Node controller must reject it. Never
    // print the grant, challenge, recovery codes, cookies or framework traces.
    echo json_encode(['error' => 'synthetic_owner_runtime_failed', 'stage' => $stage], JSON_THROW_ON_ERROR);
    exit(0);
}
