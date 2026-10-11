<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Domain\AccessDenied;
use DateTimeImmutable;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Auth\Passwords\DatabaseTokenRepository;
use Illuminate\Auth\Passwords\PasswordBroker;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Illuminate\Support\Timebox;
use RuntimeException;
use SensitiveParameter;
use Webkul\Security\Models\User;

final readonly class PasswordRecovery
{
    public function __construct(private IdentityAccess $access) {}

    public function request(string $email): void
    {
        $this->configuration();
        // SMTP never runs in the request. Unknown/ineligible/throttled addresses
        // get the same response and minimum timebox, without changing accounts.
        (new Timebox)->call(function () use ($email): void {
            $this->locked($email, function () use ($email): void {
                DB::transaction(function () use ($email): void {
                    $query = (new User)->newQuery();
                    $query->where('email', $email)->lockForUpdate();
                    $user = $query->first();
                    if (! ($user instanceof User) || ! $this->eligible($user)) {
                        return;
                    }
                    $broker = $this->broker();
                    if ($broker->getRepository()->recentlyCreatedToken($user)) {
                        return;
                    }
                    $token = $broker->createToken($user);
                    // Database queue participates in this transaction: no committed
                    // token without its encrypted delivery job, nor mail on rollback.
                    $user->notify(new PasswordRecoveryMail($token, $this->origin()));
                });
            });
        }, 300000);
    }

    /** @param array{email: string, token: string, password: string} $input */
    public function reset(#[SensitiveParameter] array $input): bool
    {
        $this->configuration();

        return (new Timebox)->call(fn (): bool => $this->locked($input['email'], fn (): bool => DB::transaction(function () use ($input): bool {
            $query = (new User)->newQuery();
            $query->where('email', $input['email'])->lockForUpdate();
            $user = $query->first();
            if (! ($user instanceof User) || ! $this->eligible($user)) {
                return false;
            }
            $status = $this->broker()->reset($input, function (User $canonical, #[SensitiveParameter] string $password): void {
                // A new canonical hash revokes Apollo fingerprints. MFA and all
                // memberships are deliberately left untouched; reset is not login.
                // Hash literal input explicitly: the model cast also accepts hash-shaped strings.
                $canonical->forceFill(['password' => Hash::make($password), 'remember_token' => Str::random(60)])->save();
                DB::table('apollo_identity_security_events')->insert([
                    'id'          => (string) Str::uuid(), 'user_id' => $canonical->getKey(),
                    'operator_id' => config('apollo.operator_id'), 'event' => 'password_reset', 'occurred_at' => gmdate('c'),
                ]);
                $canonical->notify(new PasswordRecoveryMail(null, $this->origin()));
                event(new PasswordReset($canonical));
            });

            return $status === Password::PASSWORD_RESET;
        })), 300000);
    }

    public function eligible(User $user): bool
    {
        try {
            return $this->access->memberships((int) $user->getKey(), (string) config('apollo.operator_id'), new DateTimeImmutable) !== [];
        } catch (AccessDenied) {
            return false;
        }
    }

    public function initialLink(User $user): void
    {
        $this->configuration();
        if (DB::transactionLevel() < 1 || $user->getConnection() !== DB::connection() || ! $this->eligible($user)) {
            throw new RuntimeException('Initial access requires a canonical transaction and current membership.');
        }
        // Only onboarding calls this for the newly inserted, still uncommitted user.
        // Do not acquire the recovery email cache lock after holding its user row:
        // ordinary recovery locks cache first. The new row is not yet visible to it.
        $token = $this->broker()->createToken($user);
        $user->notify(new PasswordRecoveryMail($token, $this->origin()));
    }

    public function validToken(User $user, #[SensitiveParameter] string $token): bool
    {
        return $this->broker()->tokenExists($user, $token);
    }

    public function origin(): string
    {
        $origin = config('apollo.frontend_origin');
        $parts = is_string($origin) ? parse_url($origin) : false;
        if (! is_array($parts) || ! isset($parts['scheme'], $parts['host']) ||
            array_diff(array_keys($parts), ['scheme', 'host', 'port']) !== [] ||
            ($parts['scheme'] !== 'https' && ! ($parts['scheme'] === 'http' && (app()->environment(['local', 'testing']) || $this->localRuntimeDelivery()) &&
                in_array($parts['host'], ['localhost', '127.0.0.1'], true)))) {
            throw new RuntimeException('Password recovery requires a trusted HTTPS frontend origin.');
        }

        return $origin;
    }

    public function configuration(): void
    {
        $this->origin();
        // No log/array/failover-to-log transport and no synchronous queue. Pin
        // existing canonical jobs on the same database as tokens and audit.
        if (config('mail.default') !== 'smtp' || config('mail.driver') !== null ||
            config('mail.mailers.smtp.transport') !== 'smtp' || config('mail.mailers.smtp.url') !== null ||
            config('queue.default') !== 'database' || config('queue.connections.database.driver') !== 'database' ||
            config('queue.connections.database.table') !== 'jobs' ||
            ! in_array(config('queue.connections.database.connection'), [null, config('database.default')], true)) {
            throw new RuntimeException('Password recovery requires SMTP and a same-database queue.');
        }
        $localSink = (app()->environment(['local', 'testing']) || $this->localRuntimeDelivery()) &&
            in_array(config('mail.mailers.smtp.host'), ['localhost', '127.0.0.1'], true);
        $scheme = config('mail.mailers.smtp.scheme') ?: (config('mail.mailers.smtp.port') == 465 ? 'smtps' : 'smtp');
        // Opportunistic STARTTLS (or legacy MAIL_ENCRYPTION) can fall back to
        // plaintext. Remote delivery must require TLS and certificate validation.
        if (! $localSink && (($scheme !== 'smtps' && config('mail.mailers.smtp.require_tls') !== true) ||
            ! filter_var(config('mail.mailers.smtp.verify_peer', true), FILTER_VALIDATE_BOOL))) {
            throw new RuntimeException('Password recovery requires verified TLS for SMTP.');
        }
        $this->broker();
    }

    private function localRuntimeDelivery(): bool
    {
        // Published by the dedicated runtime after validating its private
        // environment and immutable database binding. Never infer this privilege
        // from APP_ENV=preview/staging or a request-supplied origin alone.
        $capability = config('apollo.local_delivery');
        if (! is_array($capability) || count($capability) !== 3 ||
            ! isset($capability['origin'], $capability['smtp_host'], $capability['smtp_port']) ||
            ! app()->environment(['local', 'preview', 'staging']) ||
            $capability['origin'] !== config('apollo.frontend_origin') || $capability['origin'] !== config('app.url') ||
            $capability['smtp_host'] !== '127.0.0.1' || ! is_int($capability['smtp_port']) ||
            $capability['smtp_port'] < 1 || $capability['smtp_port'] > 65535 ||
            config('mail.mailers.smtp.host') !== $capability['smtp_host'] ||
            config('mail.mailers.smtp.port') !== $capability['smtp_port']) {
            return false;
        }
        $parts = is_string($capability['origin']) ? parse_url($capability['origin']) : false;

        return is_array($parts) && ($parts['scheme'] ?? null) === 'http' &&
            ($parts['host'] ?? null) === '127.0.0.1' && isset($parts['port']) &&
            $parts['port'] >= 1 &&
            array_diff(array_keys($parts), ['scheme', 'host', 'port']) === [];
    }

    private function broker(): PasswordBroker
    {
        $broker = Password::broker('users');
        if (! ($broker instanceof PasswordBroker) || ! ($broker->getRepository() instanceof DatabaseTokenRepository) ||
            $broker->getRepository()->getConnection() !== DB::connection()) {
            throw new RuntimeException('Password recovery requires the canonical database broker.');
        }

        return $broker;
    }

    /** @template T
     * @param  callable(): T  $callback
     * @return T
     */
    private function locked(string $email, callable $callback): mixed
    {
        $key = 'apollo.password.'.hash_hmac('sha256', strtolower($email), (string) config('app.key'));

        return Cache::lock($key, 15)->block(10, $callback);
    }
}
