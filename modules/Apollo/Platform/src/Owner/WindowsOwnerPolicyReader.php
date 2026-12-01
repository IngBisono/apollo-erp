<?php

declare(strict_types=1);

namespace Apollo\Platform\Owner;

use RuntimeException;
use Throwable;

final class WindowsOwnerPolicyReader implements NativeOwnerPolicyReader
{
    public function read(string $principalId, string $absolutePolicyFile): array
    {
        $process = null;
        $pipes = [];
        try {
            if (PHP_SAPI !== 'cli' || PHP_OS_FAMILY !== 'Windows' || ! function_exists('proc_open') ||
                ! str_starts_with($principalId, 'windows:S-1-') || strlen($principalId) > 256 ||
                strlen($absolutePolicyFile) > 4096) {
                self::fail();
            }
            // The Windows MVP supports the standard C:\Windows installation.
            // Never resolve an executable through caller-controlled PATH/root.
            $executable = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
            $script = dirname(__DIR__, 2).'/native/owner-policy-windows.ps1';
            if (! is_file($executable) || ! is_file($script)) {
                self::fail();
            }
            $temporary = sys_get_temp_dir();
            $environment = ['SYSTEMROOT' => 'C:\\Windows', 'WINDIR' => 'C:\\Windows', 'SYSTEMDRIVE' => 'C:',
                'PATH'                   => 'C:\\Windows\\System32;C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
                'TEMP'                   => $temporary, 'TMP' => $temporary];
            $process = @proc_open([$executable, '-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File', $script],
                [0                                              => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', 'NUL', 'w']], $pipes,
                dirname($script), $environment, ['bypass_shell' => true, 'suppress_errors' => true, 'blocking_pipes' => false]);
            if (! is_resource($process)) {
                self::fail();
            }
            $input = "APOLLO_OWNER_POLICY_V1\n".base64_encode($principalId)."\n".base64_encode($absolutePolicyFile)."\n";
            if (fwrite($pipes[0], $input) !== strlen($input)) {
                self::fail();
            }
            fclose($pipes[0]);
            unset($pipes[0]);
            $output = '';
            $deadline = hrtime(true) + 20_000_000_000;
            while (! feof($pipes[1])) {
                // Windows anonymous pipes may wait internally before returning.
                // This is not a hard deadline: the owner CLI needs an outer OS
                // process supervisor. No HTTP/request path invokes this reader.
                $chunk = fread($pipes[1], 4096);
                if (! is_string($chunk) || hrtime(true) > $deadline || strlen($output) + strlen($chunk) > 49152) {
                    self::fail();
                }
                $output .= $chunk;
            }
            fclose($pipes[1]);
            unset($pipes[1]);
            $status = proc_close($process);
            $process = null;
            if ($status !== 0) {
                self::fail();
            }
            $lines = explode("\n", $output);
            if (count($lines) !== 6 || $lines[0] !== 'APOLLO_OWNER_POLICY_V1' || $lines[5] !== '') {
                self::fail();
            }
            $values = [];
            foreach (array_slice($lines, 1, 4) as $line) {
                $value = base64_decode($line, true);
                if (! is_string($value) || base64_encode($value) !== $line || ! mb_check_encoding($value, 'UTF-8')) {
                    self::fail();
                }
                $values[] = $value;
            }
            if ($values[0] !== $principalId) {
                self::fail();
            }

            return ['principal_id'   => $values[0], 'policy_file' => $values[1],
                'delivery_directory' => $values[2], 'policy_bytes' => $values[3]];
        } catch (Throwable) {
            self::fail();
        } finally {
            if (is_resource($process)) {
                proc_terminate($process);
            }
            foreach ($pipes as $pipe) {
                if (is_resource($pipe)) {
                    fclose($pipe);
                }
            }
            if (is_resource($process)) {
                proc_close($process);
            }
        }
    }

    private static function fail(): never
    {
        throw new RuntimeException('Native owner policy unavailable.');
    }
}
