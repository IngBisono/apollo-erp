using System;
using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;

// Test-only replacement for the trusted installed C# source. It observes the
// compiler workspace while loaded; it never acts as an OS policy authority.
public static class ApolloOwnerPolicyReader
{
    public static int Run(string protocol)
    {
        string policy = Encoding.UTF8.GetString(Convert.FromBase64String(protocol.Split('\n')[2]));
        string tooling = Path.Combine(Path.GetDirectoryName(policy), "tooling");
        string scratch = Environment.GetEnvironmentVariable("TEMP");
        if (scratch == null || Path.GetDirectoryName(scratch) != tooling ||
            !Path.GetFileName(scratch).StartsWith(".apollo-owner-compiler-", StringComparison.Ordinal) ||
            scratch != Environment.GetEnvironmentVariable("TMP") ||
            Path.GetTempPath().TrimEnd('\\') != scratch) return 64;
        DirectorySecurity security = Directory.GetAccessControl(scratch);
        SecurityIdentifier sid = WindowsIdentity.GetCurrent().User;
        if (!security.AreAccessRulesProtected || !security.GetOwner(typeof(SecurityIdentifier)).Equals(sid)) return 64;
        foreach (FileSystemAccessRule rule in security.GetAccessRules(true, true, typeof(SecurityIdentifier)))
            if (!rule.IdentityReference.Equals(sid) || rule.AccessControlType != AccessControlType.Allow) return 64;
        if (Environment.GetEnvironmentVariable("APOLLO_TEST_COMPILER_PROBE") == "preserve")
            Directory.CreateDirectory(Path.Combine(scratch, "unexpected"));
        Console.Out.Write("APOLLO_PRIVATE_COMPILER_VERIFIED");
        return 0;
    }
}
