$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$trace = [Environment]::GetEnvironmentVariable('APOLLO_OWNER_FIXTURE_TRACE') -ceq '1'
if ($trace) { [Console]::Error.Write('entered;') }
try {
    $inputText = [Console]::In.ReadToEnd()
    if ($trace) { [Console]::Error.Write('input;') }
    if ($inputText.Length -gt 16384) { throw 'Invalid fixture request.' }
    $request = ConvertFrom-Json -InputObject $inputText
    if ($trace) { [Console]::Error.Write('json;') }
    $root = [IO.Path]::GetFullPath([string]$request.root)
    $profileDirectory = [IO.Path]::GetFullPath([Environment]::GetFolderPath([Environment+SpecialFolder]::UserProfile)).TrimEnd('\')
    if ([IO.Path]::GetDirectoryName($root) -ine $profileDirectory -or
        [IO.Path]::GetFileName($root) -notmatch '^apollo-owner-policy-[a-zA-Z0-9]+$' -or
        $root -ine [string]$request.root -or
        [string]$request.marker -notmatch '^[a-f0-9]{64}$') { throw 'Invalid fixture root.' }
    $rootInfo = Get-Item -LiteralPath $root -Force
    if (-not $rootInfo.PSIsContainer -or ($rootInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid fixture root.' }
    $marker = [IO.Path]::Combine($root, '.apollo-owner-fixture')
    if ([IO.File]::ReadAllText($marker) -cne [string]$request.marker) { throw 'Invalid fixture marker.' }
    if ($trace) { [Console]::Error.Write('owned;') }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    if ($trace) { [Console]::Error.Write('identity;') }
    if ($request.action -eq 'identity') {
        [Console]::Out.Write('windows:' + $sid.Value)
        if ($trace) { [Console]::Error.Write('done;') }
        exit 0
    }
    if ($request.action -notin @('private', 'public', 'writable')) { throw 'Invalid fixture action.' }
    $target = [IO.Path]::GetFullPath([string]$request.path)
    if ($target -ine [string]$request.path -or
        ($target -ine $root -and -not $target.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase))) { throw 'Invalid fixture target.' }
    $relative = $target.Substring($root.Length).TrimStart('\')
    $current = $root
    if ($relative -ne '') {
        foreach ($segment in $relative.Split('\')) {
            $current = [IO.Path]::Combine($current, $segment)
            $part = Get-Item -LiteralPath $current -Force
            if ($part.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Invalid fixture target.' }
        }
    }
    $item = Get-Item -LiteralPath $target -Force
    if ($item.PSIsContainer) {
        $acl = New-Object Security.AccessControl.DirectorySecurity
        $flags = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit
        $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, [Security.AccessControl.FileSystemRights]::FullControl,
            $flags, [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)
    } else {
        $acl = New-Object Security.AccessControl.FileSecurity
        $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, [Security.AccessControl.FileSystemRights]::FullControl,
            [Security.AccessControl.AccessControlType]::Allow)
    }
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule($rule)
    if ($request.action -in @('public', 'writable')) {
        $everyone = New-Object Security.Principal.SecurityIdentifier('S-1-1-0')
        $foreignRights = [Security.AccessControl.FileSystemRights]::Read
        if ($request.action -eq 'writable') { $foreignRights = [Security.AccessControl.FileSystemRights]::Modify }
        $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($everyone,
            $foreignRights, [Security.AccessControl.AccessControlType]::Allow)))
    }
    if ($item.PSIsContainer) { [IO.Directory]::SetAccessControl($target, $acl) }
    else { [IO.File]::SetAccessControl($target, $acl) }
    [Console]::Out.Write('OK')
    if ($trace) { [Console]::Error.Write('done;') }
    exit 0
} catch {
    exit 64
}
