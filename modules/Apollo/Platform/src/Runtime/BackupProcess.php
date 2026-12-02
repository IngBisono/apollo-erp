<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use RuntimeException;

final class BackupProcess
{
    /** @param list<string> $command
     * @param  array<string, string>  $environment
     */
    public static function run(array $command, array $environment, ?string $input = null, mixed $output = null): string
    {
        $cancellation = $environment['APOLLO_BACKUP_RESTORE_CANCEL'] ?? null;
        unset($environment['APOLLO_BACKUP_RESTORE_CANCEL']);
        self::assertNotCancelled($cancellation);
        $forward = is_resource($output);
        // Windows proc_open pipes cannot be polled in nonblocking mode and sockets lose child output,
        // so cancellable runs capture into anonymous private temporary files read after the child exits.
        $captures = $cancellation !== null && PHP_OS_FAMILY === 'Windows' ? [1 => tmpfile(), 2 => tmpfile()] : [];
        if (in_array(false, $captures, true)) {
            throw new RuntimeException('Backup process unavailable.');
        }
        $process = proc_open($command, [0 => $input === null ? ['pipe', 'r'] : ['file', $input, 'r'],
            1                             => $forward ? $output : ($captures[1] ?? ['pipe', 'w']), 2 => $captures[2] ?? ['pipe', 'w']],
            $pipes, null, $environment, ['bypass_shell' => true]);
        if (! is_resource($process)) {
            throw new RuntimeException('Backup process unavailable.');
        }
        if ($input === null) {
            fclose($pipes[0]);
            unset($pipes[0]);
        }
        foreach ($pipes as $pipe) {
            stream_set_blocking($pipe, false);
        }
        $stdout = '';
        $stderr = '';
        $deadline = hrtime(true) + 120_000_000_000;
        $exit = null;
        try {
            do {
                self::assertNotCancelled($cancellation);
                foreach ($pipes as $index => $pipe) {
                    $chunk = stream_get_contents($pipe, 8192);
                    if ($chunk === false) {
                        throw new RuntimeException('Backup process unavailable.');
                    }
                    if ($index === 1) {
                        $stdout .= $chunk;
                    } else {
                        $stderr .= $chunk;
                    }
                }
                foreach ($captures as $index => $capture) {
                    clearstatcache();
                    if (($index === 2 || ! $forward) && (fstat($capture)['size'] ?? 65537) > 65536) {
                        throw new RuntimeException('Backup process unavailable.');
                    }
                }
                if (strlen($stdout) > 65536 || strlen($stderr) > 65536 || hrtime(true) >= $deadline) {
                    throw new RuntimeException('Backup process unavailable.');
                }
                $state = proc_get_status($process);
                if (! $state['running'] && (! isset($pipes[1]) || feof($pipes[1])) && (! isset($pipes[2]) || feof($pipes[2]))) {
                    $exit = $state['exitcode'];
                    foreach ($captures as $index => $capture) {
                        rewind($capture);
                        $chunk = stream_get_contents($capture, 65537);
                        // The child may exceed the limit and exit between the size poll and the status check.
                        if ($chunk === false || strlen($chunk) > 65536) {
                            throw new RuntimeException('Backup process unavailable.');
                        }
                        if ($index === 1) {
                            $stdout = $chunk;
                        } else {
                            $stderr = $chunk;
                        }
                    }
                    break;
                }
                usleep(10000);
            } while (true);
        } finally {
            foreach ([...$pipes, ...$captures] as $pipe) {
                fclose($pipe);
            }
            if ($exit === null) {
                proc_terminate($process, 9);
                $stop = hrtime(true) + 2_000_000_000;
                do {
                    $state = proc_get_status($process);
                    if (! $state['running']) {
                        break;
                    }
                    usleep(10000);
                } while (hrtime(true) < $stop);
                if ($state['running']) {
                    throw new RuntimeException('Backup process did not stop.');
                }
            }
            proc_close($process);
        }
        if ($exit !== 0 || $stderr !== '') {
            throw new RuntimeException('Backup process unavailable.');
        }

        return $stdout;
    }

    private static function assertNotCancelled(?string $directory): void
    {
        if ($directory !== null) {
            clearstatcache(true, $directory);
            if (is_dir($directory)) {
                throw new RuntimeException('Backup process unavailable.');
            }
        }
    }
}
