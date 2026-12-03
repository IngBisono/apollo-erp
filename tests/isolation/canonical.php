<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\WorkProfile;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Cookie\CookieValuePrefix;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PragmaRX\Google2FA\Google2FA;
use Webkul\Security\Models\User;

try {
    if (PHP_SAPI !== 'cli' || getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    $operator = config('apollo.operator_id');
    $suffix = match ($operator) {
        'operator-isolation-a' => 'a',
        'operator-isolation-b' => 'b',
        default                => throw new RuntimeException,
    };
    if (DB::getDatabaseName() !== 'apollo_isolation_'.$suffix) {
        throw new RuntimeException;
    }
    $input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
    if (($argv[1] ?? '') === 'session-configuration') {
        echo json_encode([
            'keyFingerprint' => hash('sha256', app('encrypter')->getKey()),
            'cookie'         => config('session.cookie'),
        ], JSON_THROW_ON_ERROR);
        exit;
    }
    if (($argv[1] ?? '') === 'code') {
        echo json_encode(app(Google2FA::class)->getCurrentOtp($input['secret']), JSON_THROW_ON_ERROR);
        exit;
    }
    if (($argv[1] ?? '') === 'window') {
        $totp = app(Google2FA::class);
        $step = $totp->getTimestamp();
        echo json_encode(array_map(fn (int $offset): string => $totp->oathTotp($input['secret'], $step + $offset), [-2, -1, 0, 1, 2]), JSON_THROW_ON_ERROR);
        exit;
    }
    if (in_array($argv[1] ?? '', ['seal', 'unseal'], true)) {
        // Session cookies are encrypted with this installation's key and bound to their name.
        $encrypter = app('encrypter');
        if ($argv[1] === 'seal') {
            echo json_encode($encrypter->encryptString(CookieValuePrefix::create($input['name'], $encrypter->getKey()).$input['value']), JSON_THROW_ON_ERROR);
            exit;
        }
        $plain = $encrypter->decryptString($input['value']);
        if (! CookieValuePrefix::validate($input['name'], $plain, $encrypter->getAllKeys())) {
            throw new RuntimeException;
        }
        echo json_encode(CookieValuePrefix::remove($plain), JSON_THROW_ON_ERROR);
        exit;
    }
    if (($argv[1] ?? '') !== 'seed') {
        throw new RuntimeException;
    }
    $accounts = DB::transaction(function () use ($operator, $suffix, $input): array {
        // Distinct numeric IDs make a valid foreign ID different from a local ID.
        $start = $suffix === 'a' ? 10000 : 20000;
        $data = [];
        foreach ([
            'admin'   => [WorkProfile::Administrator, true],
            'support' => [WorkProfile::TechnicalSupport, true],
            'enroll'  => [WorkProfile::Finance, false],
            'recover' => [WorkProfile::Reservations, true],
            'reset'   => [WorkProfile::Reservations, false],
            'queue'   => [WorkProfile::Reservations, false],
            'target'  => [WorkProfile::Reservations, false],
        ] as $name => [$profile, $enrolled]) {
            $user = new User(['name' => "Synthetic isolation {$suffix} {$name}",
                'email'              => "{$suffix}-{$name}@example.invalid", 'password' => $input['password']]);
            $user->is_active = true;
            $start++;
            $user->id = $start;
            $user->save();
            if ($name === 'admin') {
                Auth::login($user);
            }
            if (! $user->partner()->exists()) {
                throw new RuntimeException;
            }
            $mfa = AppAuthentication::make()->recoverable();
            $recovery = null;
            if ($enrolled) {
                $mfa->saveSecret($user, $mfa->generateSecret());
                $recovery = $mfa->generateRecoveryCodes()[0];
                $mfa->saveRecoveryCodes($user, [$recovery]);
            }
            $membership = new Membership((string) Str::uuid(), (int) $user->id, $operator, $profile, 1, true,
                new DateTimeImmutable('-1 minute'), $name === 'support' ? new DateTimeImmutable('+2 hours') : null,
                supportTicket: $name === 'support' ? 'ISOLATION-SEED' : null);
            app(MembershipAdministrationStore::class)->save($membership);
            $data[$name] = ['id' => (int) $user->id, 'email' => $user->email, 'membership' => $membership->id, 'recovery' => $recovery];
        }

        return $data;
    });
    echo json_encode($accounts, JSON_THROW_ON_ERROR);
} catch (Throwable $error) {
    fwrite(STDERR, 'Isolation fixture failed at '.basename($error->getFile()).':'.$error->getLine().PHP_EOL);
    exit(1);
}
