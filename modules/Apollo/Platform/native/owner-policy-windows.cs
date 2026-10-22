using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

// Fixed read-only adapter. The registered expected SID comes from Platform, not
// an environment variable. Same-SID processes and privileged host owners remain trusted.
public static class ApolloOwnerPolicyReader
{
    private const string Tag = "APOLLO_OWNER_POLICY_V1";
    private const uint ReparsePoint = 0x400;
    private const uint DirectoryAttribute = 0x10;
    private const uint ReadControl = 0x20000;
    private const uint DangerousAncestorRights = 0x100D0040;
    private const int PolicyLimit = 16384;
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    [StructLayout(LayoutKind.Sequential)]
    private struct FileInformation
    {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Creation;
        public System.Runtime.InteropServices.ComTypes.FILETIME Access;
        public System.Runtime.InteropServices.ComTypes.FILETIME Write;
        public uint Volume;
        public uint SizeHigh;
        public uint SizeLow;
        public uint Links;
        public uint IndexHigh;
        public uint IndexLow;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, ExactSpelling = true)]
    private static extern SafeFileHandle CreateFileW(string path, uint access, uint share,
        IntPtr security, uint disposition, uint flags, IntPtr template);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInformation information);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, ExactSpelling = true)]
    private static extern uint GetFinalPathNameByHandleW(SafeFileHandle handle, StringBuilder path, uint length, uint flags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint GetFileType(SafeFileHandle handle);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern uint GetSecurityInfo(SafeFileHandle handle, uint objectType, uint sections,
        out IntPtr owner, out IntPtr group, out IntPtr dacl, out IntPtr sacl, out IntPtr descriptor);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern uint GetSecurityDescriptorLength(IntPtr descriptor);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr memory);

    public static int Run(string protocol)
    {
        try
        {
            Require(Utf8.GetByteCount(protocol) <= 32768);
            string[] lines = protocol.Split('\n');
            Require(lines.Length == 4 && lines[0] == Tag && lines[3] == "" && protocol.IndexOf('\r') < 0);
            string expected = Decode(lines[1]);
            string policy = Decode(lines[2]);
            Require(expected.StartsWith("windows:", StringComparison.Ordinal));
            SecurityIdentifier expectedSid = new SecurityIdentifier(expected.Substring(8));
            Require(expected == "windows:" + expectedSid.Value);
            using (WindowsIdentity identity = WindowsIdentity.GetCurrent())
            {
                Require(identity.User != null && identity.User.Value == expectedSid.Value);
            }
            ValidatePath(policy);
            Require(Path.GetFileName(policy) == "owner-policy.json");
            string root = Path.GetDirectoryName(policy);
            Require(root != null && !String.Equals(root, Path.GetPathRoot(root), StringComparison.OrdinalIgnoreCase));
            string delivery = Path.Combine(root, "delivery");
            List<SafeFileHandle> handles = new List<SafeFileHandle>();
            byte[] bytes;
            try
            {
                string current = Path.GetPathRoot(root);
                SafeFileHandle drive = Open(current, true, handles);
                CheckSecurity(drive, expectedSid, false);
                string[] segments = root.Substring(current.Length).Split('\\');
                for (int index = 0; index < segments.Length; index++)
                {
                    current = Path.Combine(current, segments[index]);
                    SafeFileHandle directory = Open(current, true, handles);
                    CheckSecurity(directory, expectedSid, index == segments.Length - 1);
                }
                SafeFileHandle destination = Open(delivery, true, handles);
                CheckSecurity(destination, expectedSid, true);
                SafeFileHandle file = Open(policy, false, handles);
                CheckSecurity(file, expectedSid, true);
                FileInformation before = Information(file);
                Require(before.Links == 1 && before.SizeHigh == 0 && before.SizeLow <= PolicyLimit);
                using (FileStream stream = new FileStream(file, FileAccess.Read))
                {
                    bytes = ReadBounded(stream, PolicyLimit);
                    FileInformation after = Information(file);
                    Require(after.Links == 1 && before.Volume == after.Volume && before.IndexHigh == after.IndexHigh &&
                        before.IndexLow == after.IndexLow && before.SizeHigh == after.SizeHigh && before.SizeLow == after.SizeLow &&
                        before.Write.dwHighDateTime == after.Write.dwHighDateTime && before.Write.dwLowDateTime == after.Write.dwLowDateTime);
                    CheckSecurity(file, expectedSid, true);
                }
                // UTF-8 validation happens before producing any partial response.
                Utf8.GetString(bytes);
            }
            finally
            {
                for (int index = handles.Count - 1; index >= 0; index--) handles[index].Dispose();
            }
            string output = Tag + "\n" + Encode(expected) + "\n" + Encode(policy) + "\n" + Encode(delivery) + "\n" +
                Convert.ToBase64String(bytes) + "\n";
            Console.Out.Write(output);
            return 0;
        }
        catch
        {
            // Never emit OS identifiers, file contents, compiler or native diagnostics.
            return 64;
        }
    }

    private static SafeFileHandle Open(string path, bool directory, List<SafeFileHandle> handles)
    {
        uint access = directory ? ReadControl | 0x80U : ReadControl | 0x80000000U;
        uint share = directory ? 3U : 1U; // No FILE_SHARE_DELETE; policy also excludes concurrent writers.
        uint flags = 0x00200000U | (directory ? 0x02000000U : 0U);
        SafeFileHandle handle = CreateFileW(path, access, share, IntPtr.Zero, 3, flags, IntPtr.Zero);
        Require(!handle.IsInvalid);
        handles.Add(handle);
        FileInformation info = Information(handle);
        Require(GetFileType(handle) == 1 && (info.Attributes & ReparsePoint) == 0 &&
            ((info.Attributes & DirectoryAttribute) != 0) == directory);
        StringBuilder canonical = new StringBuilder(32768);
        uint count = GetFinalPathNameByHandleW(handle, canonical, (uint)canonical.Capacity, 0);
        Require(count > 0 && count < canonical.Capacity && canonical.ToString().StartsWith("\\\\?\\", StringComparison.Ordinal));
        string final = canonical.ToString().Substring(4);
        // GetFinalPathNameByHandle omits the drive-root trailing separator on some versions.
        Require(String.Equals(final.TrimEnd('\\'), path.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase));
        return handle;
    }

    private static FileInformation Information(SafeFileHandle handle)
    {
        FileInformation information;
        Require(GetFileInformationByHandle(handle, out information));
        return information;
    }

    private static void CheckSecurity(SafeFileHandle handle, SecurityIdentifier expected, bool privateObject)
    {
        IntPtr owner, group, dacl, sacl, descriptor;
        uint status = GetSecurityInfo(handle, 1, 5, out owner, out group, out dacl, out sacl, out descriptor);
        Require(status == 0 && descriptor != IntPtr.Zero);
        try
        {
            uint size = GetSecurityDescriptorLength(descriptor);
            Require(size > 0 && size <= 65536);
            byte[] bytes = new byte[(int)size];
            Marshal.Copy(descriptor, bytes, 0, bytes.Length);
            RawSecurityDescriptor security = new RawSecurityDescriptor(bytes, 0);
            Require(security.Owner != null && security.DiscretionaryAcl != null &&
                (security.ControlFlags & ControlFlags.DiscretionaryAclPresent) != 0);
            Require(privateObject ? security.Owner.Equals(expected) : Trusted(security.Owner, expected));
            if (privateObject) Require((security.ControlFlags & ControlFlags.DiscretionaryAclProtected) != 0);
            uint ownerRights = 0;
            foreach (GenericAce generic in security.DiscretionaryAcl)
            {
                bool inheritOnly = (generic.AceFlags & AceFlags.InheritOnly) != 0;
                if (!privateObject && inheritOnly) continue;
                CommonAce ace = generic as CommonAce;
                Require(ace != null && !ace.IsCallback);
                if (privateObject)
                {
                    Require(ace.AceQualifier == AceQualifier.AccessAllowed && ace.SecurityIdentifier.Equals(expected));
                    if (!inheritOnly) ownerRights |= unchecked((uint)ace.AccessMask);
                }
                else if (ace.AceQualifier == AceQualifier.AccessAllowed)
                {
                    Require((unchecked((uint)ace.AccessMask) & DangerousAncestorRights) == 0 || Trusted(ace.SecurityIdentifier, expected));
                }
            }
            if (privateObject) Require((ownerRights & 0x20001U) == 0x20001U || (ownerRights & 0x10000000U) != 0);
        }
        finally { LocalFree(descriptor); }
    }

    private static bool Trusted(SecurityIdentifier sid, SecurityIdentifier expected)
    {
        return sid.Equals(expected) || sid.IsWellKnown(WellKnownSidType.LocalSystemSid) ||
            sid.IsWellKnown(WellKnownSidType.BuiltinAdministratorsSid) ||
            sid.Value == "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";
    }

    private static void ValidatePath(string path)
    {
        Require(path.Length > 3 && path.Length <= 4096 && Regex.IsMatch(path, "^[A-Za-z]:\\\\") &&
            path.IndexOf('/') < 0 && !Regex.IsMatch(path, "[\\x00-\\x1f\\x7f]"));
        string[] segments = path.Substring(3).Split('\\');
        foreach (string segment in segments)
        {
            Require(segment != "" && segment != "." && segment != ".." && !segment.EndsWith(".", StringComparison.Ordinal) &&
                !segment.EndsWith(" ", StringComparison.Ordinal) && segment.IndexOfAny(new char[] { ':', '<', '>', '"', '|', '?', '*' }) < 0 &&
                !Regex.IsMatch(segment, "^(con|prn|aux|nul|conin\\$|conout\\$|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\\..*)?$", RegexOptions.IgnoreCase));
        }
        Require(String.Equals(Path.GetFullPath(path), path, StringComparison.OrdinalIgnoreCase));
    }

    private static byte[] ReadBounded(Stream stream, int limit)
    {
        byte[] buffer = new byte[limit + 1];
        int length = 0;
        while (length < buffer.Length)
        {
            int read = stream.Read(buffer, length, buffer.Length - length);
            if (read == 0) break;
            length += read;
        }
        Require(length <= limit);
        byte[] result = new byte[length];
        Buffer.BlockCopy(buffer, 0, result, 0, length);
        return result;
    }

    private static string Decode(string value)
    {
        byte[] bytes = Convert.FromBase64String(value);
        Require(Convert.ToBase64String(bytes) == value);
        return Utf8.GetString(bytes);
    }

    private static string Encode(string value) { return Convert.ToBase64String(Utf8.GetBytes(value)); }
    private static void Require(bool allowed) { if (!allowed) throw new InvalidOperationException(); }
}
