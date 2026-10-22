$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# PowerShell 7 runner/user module roots must not shadow Windows PowerShell's
# built-in Utility cmdlets. This changes only this fixed helper's process.
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$result = 64
$response = $null
$scratch = $null
$capture = $null
$originalOutput = [Console]::Out
$originalTemp = [Environment]::GetEnvironmentVariable('TEMP', 'Process')
$originalTmp = [Environment]::GetEnvironmentVariable('TMP', 'Process')
try {
    if ($args.Count -ne 0) { exit 64 }
    $inputStream = [Console]::OpenStandardInput()
    $buffer = New-Object byte[] 32769
    $length = 0
    while ($length -lt $buffer.Length) {
        $read = $inputStream.Read($buffer, $length, $buffer.Length - $length)
        if ($read -eq 0) { break }
        $length += $read
    }
    if ($length -gt 32768) { exit 64 }
    $utf8 = New-Object Text.UTF8Encoding($false, $true)
    $payload = $utf8.GetString($buffer, 0, $length)
    $lines = $payload.Split([char]10)
    if ($lines.Length -ne 4 -or $lines[0] -cne 'APOLLO_OWNER_POLICY_V1' -or $lines[3] -cne '' -or $payload.Contains([string][char]13)) { exit 64 }
    $expectedBytes = [Convert]::FromBase64String($lines[1])
    if ([Convert]::ToBase64String($expectedBytes) -cne $lines[1]) { exit 64 }
    $expected = $utf8.GetString($expectedBytes)
    if ($expected -cne ('windows:' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value)) { exit 64 }
    # Installed code and its parent directory are trusted. Never compile/load
    # owner code through caller-controlled or shared temporary directories.
    # A read-only installation fails closed; it does not fall back to TEMP.
    $nonce = [Guid]::NewGuid().ToString('N')
    $scratch = [IO.Path]::Combine($PSScriptRoot, '.apollo-owner-compiler-' + $nonce)
    if ([IO.Directory]::Exists($scratch) -or [IO.File]::Exists($scratch)) { exit 64 }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $security = New-Object Security.AccessControl.DirectorySecurity
    $security.SetOwner($sid)
    $security.SetAccessRuleProtection($true, $false)
    $inheritance = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit
    $security.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid,
        [Security.AccessControl.FileSystemRights]::FullControl, $inheritance,
        [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)))
    $null = [IO.Directory]::CreateDirectory($scratch, $security)
    [IO.File]::WriteAllText([IO.Path]::Combine($scratch, '.apollo-compiler-owner'), $nonce)
    [Environment]::SetEnvironmentVariable('TEMP', $scratch, 'Process')
    [Environment]::SetEnvironmentVariable('TMP', $scratch, 'Process')
    $compiler = New-Object CodeDom.Compiler.CompilerParameters
    $compiler.GenerateInMemory = $true
    $compiler.GenerateExecutable = $false
    $compiler.TempFiles = New-Object CodeDom.Compiler.TempFileCollection($scratch, $false)
    $null = $compiler.ReferencedAssemblies.Add('System.dll')
    Add-Type -Path ([IO.Path]::Combine($PSScriptRoot, 'owner-policy-windows.cs')) -CompilerParameters $compiler -ErrorAction Stop
    $capture = New-Object IO.StringWriter
    [Console]::SetOut($capture)
    $result = [ApolloOwnerPolicyReader]::Run($payload)
    $response = $capture.ToString()
} catch {
    $result = 64
    $response = $null
} finally {
    [Console]::SetOut($originalOutput)
    if ($null -ne $capture) { $capture.Dispose() }
    [Environment]::SetEnvironmentVariable('TEMP', $originalTemp, 'Process')
    [Environment]::SetEnvironmentVariable('TMP', $originalTmp, 'Process')
    if ($null -ne $scratch) {
        try {
            if ([IO.Path]::GetDirectoryName($scratch) -cne $PSScriptRoot -or
                [IO.Path]::GetFileName($scratch) -cne ('.apollo-owner-compiler-' + $nonce) -or
                ([IO.File]::GetAttributes($scratch) -band [IO.FileAttributes]::ReparsePoint) -or
                [IO.File]::ReadAllText([IO.Path]::Combine($scratch, '.apollo-compiler-owner')) -cne $nonce) {
                throw 'Unsafe compiler cleanup.'
            }
            # Do not recurse: unexpected directories/reparse artifacts preserve
            # private evidence and deny the response instead of broad deletion.
            $files = [IO.Directory]::GetFileSystemEntries($scratch)
            foreach ($file in $files) {
                $attributes = [IO.File]::GetAttributes($file)
                if (($attributes -band [IO.FileAttributes]::Directory) -or
                    ($attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe compiler cleanup.' }
            }
            foreach ($file in $files) { [IO.File]::Delete($file) }
            [IO.Directory]::Delete($scratch, $false)
        } catch {
            $result = 64
            $response = $null
        }
    }
}
if ($result -eq 0 -and $null -ne $response) { [Console]::Out.Write($response) }
exit $result
