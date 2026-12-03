<?php

declare(strict_types=1);

use Apollo\Identity\Application\RevokeRestoredAccess;
use Apollo\Identity\Infrastructure\PostgresRestoredAccessStore;
use Apollo\Platform\Runtime\PostgresRestoredQueue;

$root = dirname(__DIR__, 3).'/modules/Apollo';
foreach ([
    'Identity/src/Contracts/RestoredAccessRevocation.php',
    'Identity/src/Application/RestoredAccessStore.php',
    'Identity/src/Application/RevokeRestoredAccess.php',
    'Identity/src/Infrastructure/PostgresRestoredAccessStore.php',
    'Platform/src/Contracts/RestoredQueueReconciliation.php',
    'Platform/src/Runtime/PostgresRestoredQueue.php',
] as $file) {
    require $root.'/'.$file;
}

function checkContract(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Restore activation contract check failed.');
    }
}

$connection = new class extends PDO
{
    public bool $offlineTransaction = false;

    /** @var list<string> */
    public array $writes = [];

    /** @var list<string> */
    public array $arguments = [];

    public function __construct() {}

    public function inTransaction(): bool
    {
        return $this->offlineTransaction;
    }

    public function exec(string $statement): int|false
    {
        $this->writes[] = $statement;

        return count($this->writes);
    }

    public function prepare(string $query, array $options = []): PDOStatement|false
    {
        $this->writes[] = $query;

        return new class($this, $query) extends PDOStatement
        {
            public function __construct(private PDO $database, private string $sql) {}

            public function execute(?array $params = null): bool
            {
                $this->database->arguments[] = $params[0];

                return true;
            }

            public function fetchAll(int $mode = PDO::FETCH_DEFAULT, mixed ...$args): array
            {
                checkContract($mode === PDO::FETCH_KEY_PAIR && str_contains($this->sql, 'GROUP BY kind'));

                return ['reserved' => 3];
            }
        };
    }
};

$identity = new RevokeRestoredAccess(new PostgresRestoredAccessStore($connection));
$queue = new PostgresRestoredQueue($connection);
$id = '793581e3-8e6e-4f05-9924-da88ae66a549';
foreach ([$identity->revoke(...), fn (): array => $queue->quarantine($id)] as $operation) {
    try {
        $operation();
        throw new LogicException('Missing offline transaction accepted.');
    } catch (RuntimeException $error) {
        checkContract($error->getMessage() === 'Offline activation transaction required.');
    }
}
checkContract($connection->writes === []);
$connection->offlineTransaction = true;
checkContract($identity->revoke() === [
    'sessions'            => 1, 'password_reset_tokens' => 2, 'accounts_with_remember_tokens_or_mfa_backup_codes' => 3,
    'mfa_recovery_epochs' => 4, 'mfa_recovery_challenges' => 5,
]);
checkContract(str_contains($connection->writes[3], 'WHERE pending'));
checkContract(str_contains($connection->writes[4], 'SET encrypted_secret = NULL'));
checkContract($queue->quarantine($id) === ['pending' => 0, 'reserved' => 3, 'failed' => 0]);
checkContract(str_contains($connection->writes[7], 'DELETE FROM public.jobs RETURNING'));
checkContract(str_contains($connection->writes[8], 'DELETE FROM public.failed_jobs RETURNING'));
checkContract($connection->arguments === [$id, $id, $id]);
echo "Apollo restore activation contracts verified\n";
