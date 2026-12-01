$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$response = $null
$result = 64
function Assert-Fields($data, [string] $expected) {
    if ($data -isnot [PSCustomObject] -or (($data.PSObject.Properties.Name | Sort-Object) -join ',') -cne $expected) {
        throw 'Invalid owner helper request.'
    }
}
try {
    if ($args.Count -ne 0) { throw 'Invalid owner helper arguments.' }
    $inputStream = [Console]::OpenStandardInput()
    $buffer = New-Object byte[] 262145
    $length = 0
    $endOfInput = $false
    while ($length -lt $buffer.Length) {
        $byte = $inputStream.ReadByte()
        if ($byte -lt 0) { $endOfInput = $true; break }
        if ($byte -eq 10) { break }
        $buffer[$length] = $byte
        $length++
    }
    if ($length -gt 262144) { throw 'Oversized owner helper request.' }
    $utf8 = New-Object Text.UTF8Encoding($false, $true)
    $data = ConvertFrom-Json -InputObject ($utf8.GetString($buffer, 0, $length))
    if ($data.mode -ceq 'delivery') {
        Assert-Fields $data 'action,mode,operation,payload,policy,principal'
        foreach ($field in @('action', 'operation', 'payload', 'policy', 'principal')) {
            if ($data.$field -isnot [string] -or $data.$field.Contains([string][char]0)) { throw 'Invalid delivery field.' }
        }
        if ($data.principal -cne ('windows:' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) -or
            $data.action -cnotmatch '^(publish|cleanup-pending|erase-grant|erase-taken|inspect-grant|inspect-taken)$' -or
            -not [IO.Path]::IsPathRooted($data.policy) -or $utf8.GetByteCount($data.payload) -gt 4096) { throw 'Invalid delivery request.' }
    } elseif ($data.mode -ceq 'supervise') {
        Assert-Fields $data 'arguments,executable,input,mode,timeout'
        if ($endOfInput -or $data.executable -isnot [string] -or $data.input -isnot [string] -or $data.arguments -isnot [Array] -or
            $data.arguments.Length -gt 64 -or $data.timeout -isnot [int] -or $data.timeout -lt 100 -or $data.timeout -gt 60000 -or
            $utf8.GetByteCount($data.input) -gt 16384) { throw 'Invalid supervision request.' }
        foreach ($argument in $data.arguments) { if ($argument -isnot [string]) { throw 'Invalid process argument.' } }
    } else { throw 'Invalid owner helper mode.' }

    # Same private compiler discipline as the OS policy reader. Only fixed
    # installed sources are compiled; inherited TEMP cannot supply native code.
    $scratch = $null
    $originalTemp = [Environment]::GetEnvironmentVariable('TEMP', 'Process')
    $originalTmp = [Environment]::GetEnvironmentVariable('TMP', 'Process')
    try {
        $nonce = [Guid]::NewGuid().ToString('N')
        $scratch = [IO.Path]::Combine($PSScriptRoot, '.apollo-owner-compiler-' + $nonce)
        if ([IO.Directory]::Exists($scratch) -or [IO.File]::Exists($scratch)) { throw 'Compiler collision.' }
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
        Add-Type -Path @([IO.Path]::Combine($PSScriptRoot, 'owner-policy-windows.cs'),
            [IO.Path]::Combine($PSScriptRoot, 'owner-recovery-windows.cs')) -CompilerParameters $compiler -ErrorAction Stop
    } finally {
        [Environment]::SetEnvironmentVariable('TEMP', $originalTemp, 'Process')
        [Environment]::SetEnvironmentVariable('TMP', $originalTmp, 'Process')
        if ($null -ne $scratch) {
            if ([IO.Path]::GetDirectoryName($scratch) -cne $PSScriptRoot -or
                [IO.Path]::GetFileName($scratch) -cne ('.apollo-owner-compiler-' + $nonce) -or
                ([IO.File]::GetAttributes($scratch) -band [IO.FileAttributes]::ReparsePoint) -or
                [IO.File]::ReadAllText([IO.Path]::Combine($scratch, '.apollo-compiler-owner')) -cne $nonce) { throw 'Unsafe compiler cleanup.' }
            $files = [IO.Directory]::GetFileSystemEntries($scratch)
            foreach ($file in $files) {
                $attributes = [IO.File]::GetAttributes($file)
                if (($attributes -band [IO.FileAttributes]::Directory) -or
                    ($attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe compiler cleanup.' }
            }
            foreach ($file in $files) { [IO.File]::Delete($file) }
            [IO.Directory]::Delete($scratch, $false)
        }
    }
    # Compiler resources are removed before running a potentially long child.
    if ($data.mode -ceq 'delivery') {
        $response = [ApolloOwnerRecoveryNative]::Delivery($data.principal, $data.policy, $data.action, $data.operation, $data.payload)
        if ($response -cnotmatch '^(OK|SKIP|[a-f0-9]{88})$') { throw 'Invalid delivery response.' }
    } else {
        $response = [ApolloOwnerRecoveryNative]::Supervise($data.executable, [string[]]$data.arguments, $data.input, $data.timeout, $inputStream)
    }
    $result = 0
} catch {
    # Native/framework errors can contain input or paths; never forward them.
    $response = $null
    $result = 64
}
if ($result -eq 0 -and $null -ne $response) { [Console]::Out.Write($response) }
exit $result
