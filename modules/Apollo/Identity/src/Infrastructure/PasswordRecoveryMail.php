<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeEncrypted;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;
use SensitiveParameter;
use Webkul\Security\Models\User;

final class PasswordRecoveryMail extends Notification implements ShouldBeEncrypted, ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    public int $timeout = 20;

    public function __construct(#[SensitiveParameter] private ?string $token, private string $origin)
    {
        $this->onConnection('database')->beforeCommit();
    }

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return ['mail'];
    }

    public function shouldSend(User $notifiable, string $channel): bool
    {
        $recovery = app(PasswordRecovery::class);
        $recovery->configuration();

        // A committed-change security notice must survive subsequent revocation.
        // Only pending recovery links depend on current access and token validity.
        return $channel === 'mail' && $this->origin === $recovery->origin() &&
            ($this->token === null || ($recovery->eligible($notifiable) && $recovery->validToken($notifiable, $this->token)));
    }

    public function toMail(User $notifiable): MailMessage
    {
        $message = (new MailMessage)->mailer('smtp')->greeting(__('Hola'));
        if ($this->token === null) {
            return $message->subject(__('Tu contraseña fue cambiada'))
                ->line(__('Si no solicitaste este cambio, contacta al administrador de tu compañía.'));
        }
        // A fragment is consumed by the future UI, not sent in a GET/access log.
        // Host headers, caller return URLs and global upstream callbacks are unused.
        $url = $this->origin.'/recuperar-acceso#'.http_build_query([
            'token' => $this->token, 'email' => $notifiable->getEmailForPasswordReset(),
        ], '', '&', PHP_QUERY_RFC3986);

        return $message->subject(__('Recuperar acceso a Apollo'))
            ->line(__('Recibimos una solicitud para cambiar tu contraseña.'))
            ->action(__('Cambiar contraseña'), $url)
            ->line(__('Este enlace caduca en :minutes minutos.', ['minutes' => config('auth.passwords.users.expire')]))
            ->line(__('Si no lo solicitaste, ignora este correo.'));
    }
}
