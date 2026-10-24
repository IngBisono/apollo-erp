$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$stage = 'input'
try {
    if ($args.Count -ne 2) { throw 'Invalid test arguments.' }
    $inputStream = [Console]::OpenStandardInput()
    $buffer = New-Object byte[] 4097
    $length = 0
    while ($length -lt $buffer.Length) {
        $read = $inputStream.Read($buffer, $length, $buffer.Length - $length)
        if ($read -eq 0) { break }
        $length += $read
    }
    if ($length -gt 4096) { throw 'Invalid test input.' }
    $utf8 = New-Object Text.UTF8Encoding($false, $true)
    $inputData = ConvertFrom-Json -InputObject ($utf8.GetString($buffer, 0, $length))
    $stage = 'compile'
    $compiler = New-Object CodeDom.Compiler.CompilerParameters
    $compiler.GenerateInMemory = $true
    $compiler.GenerateExecutable = $false
    $compiler.TempFiles = New-Object CodeDom.Compiler.TempFileCollection($env:TEMP, $false)
    $null = $compiler.ReferencedAssemblies.Add('System.dll')
    Add-Type -Path @($args[0], $args[1]) -CompilerParameters $compiler -ErrorAction Stop
    $payload = 'synthetic-private-artifact'
    $stage = 'publish'
    if ([ApolloOwnerRecoveryNative]::Delivery($inputData.principal, $inputData.policy, 'publish', $inputData.operation, $payload) -cne 'OK') { throw 'Publish failed.' }
    $grant = [IO.Path]::Combine([IO.Path]::GetDirectoryName($inputData.policy), 'delivery', $inputData.operation + '.grant')
    if (-not [IO.File]::Exists($grant)) { throw 'Expected private fixture.' }
    $stage = 'early-delete'
    $flags = [Reflection.BindingFlags]::NonPublic -bor [Reflection.BindingFlags]::Static
    $open = [ApolloOwnerRecoveryNative].GetMethod('Open', $flags)
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    # Acquiring DELETE access is reversible. A later validation refusal must not
    # turn Dispose into deletion of an unvalidated artifact.
    $handle = $open.Invoke($null, [object[]]@($grant, $false, $true, $false, $sid))
    $handle.Dispose()
    if (-not [IO.File]::Exists($grant)) { throw 'An unvalidated handle deleted the artifact.' }
    $stage = 'digest-refusal'
    $denied = $false
    try { $null = [ApolloOwnerRecoveryNative]::Delivery($inputData.principal, $inputData.policy, 'erase-grant', $inputData.operation, ('0' * 64)) }
    catch { $denied = $true }
    if (-not $denied -or -not [IO.File]::Exists($grant) -or [IO.File]::ReadAllText($grant) -cne $payload) { throw 'Rejected digest must preserve the private artifact.' }
    $stage = 'verified-delete'
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $digest = [BitConverter]::ToString($sha.ComputeHash($utf8.GetBytes($payload))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
    if ([ApolloOwnerRecoveryNative]::Delivery($inputData.principal, $inputData.policy, 'erase-grant', $inputData.operation, $digest) -cne 'OK') { throw 'Verified delete failed.' }
    if ([IO.File]::Exists($grant)) { throw 'Validated artifact was not removed.' }
    [Console]::Out.Write('Apollo owner delete disposition verified')
    exit 0
} catch {
    [Console]::Error.Write($stage)
    exit 64
}
