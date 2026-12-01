$ErrorActionPreference = 'Stop'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$held = @()
try {
    $line = [Console]::ReadLine()
    if ($null -eq $line -or $line.Length -gt 256) { throw 'Invalid observer request.' }
    $ids = ConvertFrom-Json -InputObject $line
    if ($ids -isnot [Array] -or $ids.Length -ne 2) { throw 'Invalid observer process count.' }
    foreach ($identifier in $ids) {
        if ($identifier -isnot [int] -or $identifier -lt 1) { throw 'Invalid process identity.' }
        $observed = [Diagnostics.Process]::GetProcessById($identifier)
        # Force acquisition now, before cancellation, and keep that exact OS
        # handle. A later reused numeric PID cannot satisfy the retirement proof.
        $null = $observed.Handle
        if ($observed.HasExited) { throw 'Process already exited before observation.' }
        $held += $observed
    }
    [Console]::Out.WriteLine('HELD')
    if ([Console]::ReadLine() -cne 'verify') { throw 'Invalid observation phase.' }
    foreach ($observed in $held) { if (-not $observed.WaitForExit(5000)) { throw 'Observed process survived.' } }
    [Console]::Out.Write('RETIRED')
    exit 0
} catch {
    [Console]::Error.Write('Process retirement observation failed.')
    exit 64
} finally { foreach ($observed in $held) { $observed.Dispose() } }
