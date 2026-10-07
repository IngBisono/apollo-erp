<?php

declare(strict_types=1);

namespace Apollo\Identity\Console;

use Apollo\Identity\Application\UserOnboarding;
use Apollo\Identity\Application\UserOnboardingStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\UserInvitation;
use Apollo\Identity\Domain\WorkProfile;
use Illuminate\Console\Command;
use Illuminate\Support\Str;
use InvalidArgumentException;

final class BootstrapAdministratorCommand extends Command
{
    protected $signature = 'apollo:identity:bootstrap {--operator=} {--operation=}';

    protected $description = 'Crear el primer acceso Apollo en una instalación local autorizada';

    public function handle(UserOnboarding $onboarding, UserOnboardingStore $store): int
    {
        $operatorId = $this->option('operator');
        if (! is_string($operatorId) || ! $store->bootstrapAllowed($operatorId) || ! $this->input->isInteractive()) {
            $this->error('Bootstrap no autorizado: requiere opt-in local, operador configurado e interacción.');

            return self::FAILURE;
        }
        try {
            // Personal data stays out of CLI arguments/history; never request a shared password.
            $name = trim((string) $this->ask('Nombre del Administrador general'));
            $email = strtolower(trim((string) $this->ask('Correo del Administrador general')));
            $reason = trim((string) $this->ask('Motivo y constancia de autorización personal'));
            if (! $this->confirm('¿Autorizas el primer acceso para el operador '.$operatorId.'?', false)) {
                return self::FAILURE;
            }
            $operation = $this->option('operation') ?: (string) Str::uuid();
            $result = $onboarding->bootstrap($operatorId, new UserInvitation($operation, $name, $email, WorkProfile::Administrator, $reason));
            $this->line('Acceso inicial registrado; enlace de contraseña en cola. MFA obligatorio al ingresar.');
            $this->line('Operación: '.$result['id']);

            return self::SUCCESS;
        } catch (AccessDenied|MembershipConflict|InvalidArgumentException) {
            $this->error('Bootstrap rechazado: instalación inicializada, comando conflictivo o datos inválidos.');

            return self::FAILURE;
        }
    }
}
