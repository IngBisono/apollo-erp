$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
$stage = 'input'
try {
    if ($args.Count -ne 2) { throw 'Invalid test arguments.' }
    $inputStream = [Console]::OpenStandardInput()
    $buffer = New-Object byte[] 16385
    $length = 0
    while ($length -lt $buffer.Length) {
        $read = $inputStream.Read($buffer, $length, $buffer.Length - $length)
        if ($read -eq 0) { break }
        $length += $read
    }
    if ($length -gt 16384) { throw 'Invalid test input.' }
    $utf8 = New-Object Text.UTF8Encoding($false, $true)
    $cases = ConvertFrom-Json -InputObject ($utf8.GetString($buffer, 0, $length))
    $stage = 'compile'
    $compiler = New-Object CodeDom.Compiler.CompilerParameters
    $compiler.GenerateInMemory = $true
    $compiler.GenerateExecutable = $false
    $compiler.TempFiles = New-Object CodeDom.Compiler.TempFileCollection($env:TEMP, $false)
    $null = $compiler.ReferencedAssemblies.Add('System.dll')
    Add-Type -Path @($args[0], $args[1]) -CompilerParameters $compiler -ErrorAction Stop
    $stage = 'layout'
    $flags = [Reflection.BindingFlags]::NonPublic -bor [Reflection.BindingFlags]::Static
    $information = [ApolloOwnerRecoveryNative].GetNestedType('Info', [Reflection.BindingFlags]::NonPublic)
    # Force the object overload with a struct instance; PowerShell otherwise
    # selects SizeOf(object) for RuntimeType rather than SizeOf(Type).
    if ([Runtime.InteropServices.Marshal]::SizeOf([Activator]::CreateInstance($information)) -ne 52) { throw 'Invalid file information size.' }
    foreach ($field in @{ Attributes=0; Creation=4; Access=12; Write=20; Volume=28; SizeHigh=32; SizeLow=36; Links=40; IndexHigh=44; IndexLow=48 }.GetEnumerator()) {
        if ([Runtime.InteropServices.Marshal]::OffsetOf($information, $field.Key).ToInt32() -ne $field.Value) { throw 'Invalid file information offset.' }
    }
    $stage = 'argv'
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ApolloNativeArgumentProbe {
    [DllImport("shell32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern IntPtr CommandLineToArgvW(string command, out int count);
    [DllImport("kernel32.dll")] private static extern IntPtr LocalFree(IntPtr memory);
    public static string Decode(string quoted) {
        int count; var memory=CommandLineToArgvW("probe.exe "+quoted,out count);
        if(memory==IntPtr.Zero) throw new InvalidOperationException();
        try {
            if(count!=2) throw new InvalidOperationException();
            return Marshal.PtrToStringUni(Marshal.ReadIntPtr(memory,IntPtr.Size));
        } finally {LocalFree(memory);}
    }
}
'@ -CompilerParameters $compiler -ErrorAction Stop
    $quote = [ApolloOwnerRecoveryNative].GetMethod('Quote', $flags)
    foreach ($value in $cases) {
        $encoded = $quote.Invoke($null, [object[]]@([string]$value))
        if ([ApolloNativeArgumentProbe]::Decode($encoded) -cne [string]$value) { throw 'Argument round trip failed.' }
    }
    $stage = 'nul'
    $rejected = $false
    try { $null = $quote.Invoke($null, [object[]]@('bad' + [char]0 + 'argument')) }
    catch {
        $failure = $_.Exception
        for ($depth = 0; $depth -lt 4 -and $null -ne $failure.InnerException; $depth++) { $failure = $failure.InnerException }
        if ($failure.GetType().FullName -cne 'System.InvalidOperationException') { throw }
        $rejected = $true
    }
    if (-not $rejected) { throw 'NUL must be rejected.' }
    [Console]::Out.Write('Apollo owner native ABI and argv verified')
    exit 0
} catch {
    # Finite stage only, never compiler/OS diagnostics or arbitrary data.
    [Console]::Error.Write($stage)
    exit 64
}
