using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

// Loaded only by the fixed owner helper; never an HTTP endpoint. Native stdout
// contains ACK/digests or already-redacted executor metadata, never a grant.
public static class ApolloOwnerRecoveryNative
{
    private const int JobListAttribute=0x2000D, HandleListAttribute=0x20002;
    private const uint CreateSuspended=0x4, ExtendedStartupInfo=0x80000, CreateNoWindow=0x8000000;
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    [StructLayout(LayoutKind.Sequential)] private struct Attributes { public int Length; public IntPtr Security; public int Inherit; }
    [StructLayout(LayoutKind.Sequential)] private struct Info {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Creation, Access, Write;
        public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] private struct Startup {
        public int Size; public string Reserved, Desktop, Title; public uint X,Y,XSize,YSize,XChars,YChars,Fill,Flags;
        public short Show, ReservedCount; public IntPtr ReservedBytes, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)] private struct ProcessInfo { public IntPtr Process, Thread; public uint Pid, Tid; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] private struct StartupEx { public Startup Startup; public IntPtr List; }
    [StructLayout(LayoutKind.Sequential)] private struct Disposition { public byte DeleteFile; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] private struct Rename {
        public uint Flags;
        public IntPtr RootDirectory;
        public uint NameLength;
        public char Name;
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern SafeFileHandle CreateFileW(string path,uint access,uint share,ref Attributes security,uint disposition,uint flags,IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool GetFileInformationByHandle(SafeFileHandle handle,out Info info);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool SetFileInformationByHandle(SafeFileHandle handle,int kind,ref Disposition disposition,uint size);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool SetFileInformationByHandle(SafeFileHandle handle,int kind,IntPtr information,uint size);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern uint GetFinalPathNameByHandleW(SafeFileHandle handle,StringBuilder path,uint size,uint flags);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern IntPtr CreateJobObjectW(IntPtr security,string name);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool SetInformationJobObject(IntPtr job,int kind,IntPtr info,uint length);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool QueryInformationJobObject(IntPtr job,int kind,IntPtr info,uint length,IntPtr result);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool TerminateJobObject(IntPtr job,uint code);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool CreatePipe(out IntPtr read,out IntPtr write,ref Attributes attributes,uint size);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool SetHandleInformation(IntPtr handle,uint mask,uint flags);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,uint flags,ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
    [DllImport("kernel32.dll")] private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern bool CreateProcessW(string application,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr environment,string cwd,ref StartupEx startup,out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool GetExitCodeProcess(IntPtr process,out uint code);

    private static void Require(bool condition) { if(!condition) throw new InvalidOperationException(); }
    private static string Digest(byte[] bytes) { using(var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant(); }
    private static Info Information(SafeFileHandle handle,string path,bool directory) {
        Info info=new Info(); Require(!handle.IsInvalid && GetFileInformationByHandle(handle,out info));
        Require((info.Attributes & 0x400)==0 && ((info.Attributes & 0x10)!=0)==directory);
        var final=new StringBuilder(32768); var length=GetFinalPathNameByHandleW(handle,final,(uint)final.Capacity,0);
        Require(length>0 && length<final.Capacity && String.Equals(final.ToString().TrimEnd('\\'),"\\\\?\\"+path.TrimEnd('\\'),StringComparison.OrdinalIgnoreCase));
        return info;
    }
    private static void Private(string path,SecurityIdentifier sid,bool directory) {
        FileSystemSecurity security=directory ? (FileSystemSecurity)Directory.GetAccessControl(path) : File.GetAccessControl(path);
        Require(security.AreAccessRulesProtected && security.GetOwner(typeof(SecurityIdentifier)).Equals(sid));
        var rules=security.GetAccessRules(true,true,typeof(SecurityIdentifier)); Require(rules.Count>0);
        foreach(FileSystemAccessRule rule in rules) Require(rule.AccessControlType==AccessControlType.Allow && rule.IdentityReference.Equals(sid));
    }
    private static SafeFileHandle Open(string path,bool directory,bool erase,bool create,SecurityIdentifier sid) {
        var attrs=new Attributes { Length=Marshal.SizeOf(typeof(Attributes)) };
        IntPtr memory=IntPtr.Zero;
        try {
            if(create) {
                var security=new FileSecurity(); security.SetOwner(sid); security.SetAccessRuleProtection(true,false);
                security.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.FullControl,AccessControlType.Allow));
                var bytes=security.GetSecurityDescriptorBinaryForm(); memory=Marshal.AllocHGlobal(bytes.Length); Marshal.Copy(bytes,0,memory,bytes.Length); attrs.Security=memory;
            }
            uint access=directory ? 0x20080U : 0xC0020000U | (erase ? 0x10000U : 0U);
            var handle=CreateFileW(path,access,directory ? 3U : 0U,ref attrs,create ? 1U : 3U,0x00200000U | (directory ? 0x02000000U : 0U),IntPtr.Zero);
            try { var info=Information(handle,path,directory); if(!directory) Require(info.Links==1 && info.SizeHigh==0 && info.SizeLow<=4096); return handle; }
            catch { handle.Dispose(); throw; }
        } finally { if(memory!=IntPtr.Zero) Marshal.FreeHGlobal(memory); }
    }
    private static byte[] Read(SafeFileHandle handle) {
        bool retained=false;
        try {
            handle.DangerousAddRef(ref retained);
            using(var borrowed=new SafeFileHandle(handle.DangerousGetHandle(),false))
            using(var stream=new FileStream(borrowed,FileAccess.ReadWrite)) {
                var buffer=new byte[4097]; int length=0, count;
                while(length<buffer.Length && (count=stream.Read(buffer,length,buffer.Length-length))>0) length+=count;
                Require(length>0 && length<=4096); var result=new byte[length]; Buffer.BlockCopy(buffer,0,result,0,length); return result;
            }
        } finally { if(retained) handle.DangerousRelease(); }
    }
    private static void Delete(SafeFileHandle handle) {
        var disposition=new Disposition {DeleteFile=1};
        Require(SetFileInformationByHandle(handle,4,ref disposition,(uint)Marshal.SizeOf(typeof(Disposition))));
    }
    private static void PublishName(SafeFileHandle handle,string path) {
        byte[] name=Encoding.Unicode.GetBytes(path+"\0");
        int nameOffset=Marshal.OffsetOf(typeof(Rename),"Name").ToInt32();
        int size=Math.Max(Marshal.SizeOf(typeof(Rename)),nameOffset+name.Length);
        IntPtr buffer=Marshal.AllocHGlobal(size);
        try {
            // Zero flags request a same-volume rename without replacement.
            Marshal.StructureToPtr(new Rename {NameLength=(uint)(name.Length-2)},buffer,false);
            Marshal.Copy(name,0,IntPtr.Add(buffer,nameOffset),name.Length);
            Require(SetFileInformationByHandle(handle,3,buffer,(uint)size));
        } finally { Marshal.FreeHGlobal(buffer); }
    }
    private static string CleanupPending(string path,SecurityIdentifier sid) {
        SafeFileHandle handle;
        try { handle=Open(path,false,true,false,sid); }
        catch(InvalidOperationException) { return "SKIP"; } // Active, vanished or unsafe temporary entry.
        using(handle) {
            try { Private(path,sid,false); }
            catch(InvalidOperationException) { return "SKIP"; }
            var write=Information(handle,path,false).Write;
            long modified=((long)write.dwHighDateTime<<32)|(uint)write.dwLowDateTime;
            if(modified>DateTime.UtcNow.AddMinutes(-10).ToFileTimeUtc()) return "SKIP";
            Delete(handle);
            return "OK";
        }
    }
    public static string Delivery(string principal,string policy,string action,string operation,string payload) {
        Require(Regex.IsMatch(operation,"\\A[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\\z") && payload.Length<=4096);
        SecurityIdentifier sid=new SecurityIdentifier(principal.Substring(8));
        Require(principal=="windows:"+sid.Value && WindowsIdentity.GetCurrent().User.Equals(sid));
        string directory=Path.Combine(Path.GetDirectoryName(policy),"delivery");
        var held=new List<SafeFileHandle>();
        try {
            // Retain every ancestor without FILE_SHARE_DELETE, then re-run the
            // reviewed reader while those exact names are pinned. Its ACL and
            // principal checks are reused, not approximated by a DTO/path check.
            string current=Path.GetPathRoot(directory);
            held.Add(Open(current,true,false,false,sid));
            foreach(string part in directory.Substring(current.Length).Split('\\')) { current=Path.Combine(current,part); held.Add(Open(current,true,false,false,sid)); }
            var previous=Console.Out; var capture=new StringWriter(); int code;
            try { Console.SetOut(capture); code=ApolloOwnerPolicyReader.Run("APOLLO_OWNER_POLICY_V1\n"+Convert.ToBase64String(Utf8.GetBytes(principal))+"\n"+Convert.ToBase64String(Utf8.GetBytes(policy))+"\n"); }
            finally { Console.SetOut(previous); capture.Dispose(); }
            Require(code==0); Private(directory,sid,true);
            string grant=Path.Combine(directory,operation+".grant"), taken=Path.Combine(directory,operation+".taken");
            string pending=Path.Combine(directory,operation+".pending");
            if(action=="cleanup-pending") return CleanupPending(pending,sid);
            if(action=="publish") {
                byte[] bytes=Utf8.GetBytes(payload); Require(bytes.Length>0 && bytes.Length<=4096);
                Require(!File.Exists(taken) && !Directory.Exists(taken));
                using(var handle=Open(pending,false,true,true,sid))
                using(var borrowed=new SafeFileHandle(handle.DangerousGetHandle(),false))
                using(var stream=new FileStream(borrowed,FileAccess.ReadWrite)) {
                    Private(pending,sid,false);
                    try {
                        stream.Write(bytes,0,bytes.Length);
                        stream.Flush(true);
                        PublishName(handle,grant);
                    } catch {
                        Delete(handle);
                        throw;
                    }
                }
                return "OK";
            }
            string extension=action.EndsWith("-grant",StringComparison.Ordinal) ? "grant" : "taken";
            string path=extension=="grant" ? grant : taken;
            Require(action=="erase-grant" || action=="erase-taken" || action=="inspect-grant" || action=="inspect-taken");
            bool inspect=action.StartsWith("inspect-",StringComparison.Ordinal);
            using(var handle=Open(path,false,!inspect,false,sid)) {
                Private(path,sid,false);
                var info=Information(handle,path,false);
                string fingerprint=info.Volume.ToString("x8")+info.IndexHigh.ToString("x8")+info.IndexLow.ToString("x8")+Digest(Read(handle));
                if(inspect) return fingerprint;
                Require(fingerprint==payload);
                // DELETE access alone has no side effect. Mark only this held,
                // validated file; a refused digest must survive handle closure.
                Delete(handle);
            }
            return "OK";
        } finally { for(int i=held.Count-1;i>=0;i--) held[i].Dispose(); }
    }

    private static string Quote(string value) {
        Require(value.IndexOf('\0')<0);
        var quoted=new StringBuilder("\""); int slashes=0;
        foreach(char character in value) {
            if(character=='\\') {slashes++;continue;}
            if(character=='\"') quoted.Append('\\',slashes*2+1).Append(character);
            else quoted.Append('\\',slashes).Append(character);
            slashes=0;
        }
        return quoted.Append('\\',slashes*2).Append('"').ToString();
    }
    private static bool RetireJob(IntPtr job,IntPtr accounting) {
        if(!TerminateJobObject(job,124)) return false;
        for(int i=0;i<100;i++) {
            if(!QueryInformationJobObject(job,1,accounting,48,IntPtr.Zero)) return false;
            if(Marshal.ReadInt32(accounting,40)==0) return true;
            Thread.Sleep(50);
        }
        return false;
    }
    public static string Supervise(string executable,string[] arguments,string input,int timeout,Stream lifetime) {
        Require(Path.IsPathRooted(executable) && File.Exists(executable) && arguments!=null && arguments.Length<=64 && timeout>=100 && timeout<=60000 && Utf8.GetByteCount(input)<=16384);
        var command=new StringBuilder(Quote(executable)); int argumentBytes=0;
        foreach(string arg in arguments) { Require(arg!=null); argumentBytes+=Utf8.GetByteCount(arg); Require(argumentBytes<=16384); command.Append(" "+Quote(arg)); }
        Require(command.Length<30000);
        IntPtr job=CreateJobObjectW(IntPtr.Zero,null), limits=Marshal.AllocHGlobal(IntPtr.Size==8?144:112), accounting=Marshal.AllocHGlobal(48);
        IntPtr readIn=IntPtr.Zero, writeIn=IntPtr.Zero, readOut=IntPtr.Zero, writeOut=IntPtr.Zero, readError=IntPtr.Zero, writeError=IntPtr.Zero; ProcessInfo process=new ProcessInfo();
        IntPtr list=IntPtr.Zero, jobSlot=IntPtr.Zero, handles=IntPtr.Zero; bool listReady=false, retired=false;
        object lifetimeLock=new object(); bool lifetimeClosed=false; int disconnected=0;
        try {
            Require(job!=IntPtr.Zero); for(int i=0;i<(IntPtr.Size==8?144:112);i++) Marshal.WriteByte(limits,i,0);
            Marshal.WriteInt32(limits,16,0x2000); Require(SetInformationJobObject(job,9,limits,(uint)(IntPtr.Size==8?144:112)));
            Require(lifetime!=null);
            Task.Factory.StartNew(()=> {
                try { lifetime.ReadByte(); } catch {}
                Interlocked.Exchange(ref disconnected,1);
                lock(lifetimeLock) { if(!lifetimeClosed) TerminateJobObject(job,124); }
            });
            var attrs=new Attributes {Length=Marshal.SizeOf(typeof(Attributes)),Inherit=1};
            Require(CreatePipe(out readIn,out writeIn,ref attrs,0) && CreatePipe(out readOut,out writeOut,ref attrs,0) && CreatePipe(out readError,out writeError,ref attrs,0));
            Require(SetHandleInformation(writeIn,1,0) && SetHandleInformation(readOut,1,0) && SetHandleInformation(readError,1,0));
            IntPtr size=IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size); Require(size.ToInt64()>0);
            list=Marshal.AllocHGlobal(size); Require(InitializeProcThreadAttributeList(list,2,0,ref size)); listReady=true;
            jobSlot=Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(jobSlot,job);
            handles=Marshal.AllocHGlobal(IntPtr.Size*3); Marshal.WriteIntPtr(handles,0,readIn); Marshal.WriteIntPtr(handles,IntPtr.Size,writeOut); Marshal.WriteIntPtr(handles,IntPtr.Size*2,writeError);
            // Windows 10+ assigns the Job during CreateProcess. There is no
            // unowned suspended-child window if this helper is cancelled.
            Require(UpdateProcThreadAttribute(list,0,new IntPtr(JobListAttribute),jobSlot,new IntPtr(IntPtr.Size),IntPtr.Zero,IntPtr.Zero));
            Require(UpdateProcThreadAttribute(list,0,new IntPtr(HandleListAttribute),handles,new IntPtr(IntPtr.Size*3),IntPtr.Zero,IntPtr.Zero));
            var start=new StartupEx {Startup=new Startup {Size=Marshal.SizeOf(typeof(StartupEx)),Flags=0x100,Input=readIn,Output=writeOut,Error=writeError},List=list};
            lock(lifetimeLock) {
                Require(Interlocked.CompareExchange(ref disconnected,0,0)==0);
                Require(CreateProcessW(executable,command,IntPtr.Zero,IntPtr.Zero,true,CreateNoWindow|ExtendedStartupInfo|CreateSuspended,IntPtr.Zero,Path.GetDirectoryName(executable),ref start,out process));
            }
            CloseHandle(readIn);readIn=IntPtr.Zero;CloseHandle(writeOut);writeOut=IntPtr.Zero;CloseHandle(writeError);writeError=IntPtr.Zero;
            using(var source=new FileStream(new SafeFileHandle(readOut,true),FileAccess.Read))
            using(var errors=new FileStream(new SafeFileHandle(readError,true),FileAccess.Read))
            using(var destination=new FileStream(new SafeFileHandle(writeIn,true),FileAccess.Write)) {
                readOut=IntPtr.Zero;readError=IntPtr.Zero;writeIn=IntPtr.Zero;
                var output=Task.Factory.StartNew(()=> {var buffer=new byte[16385];int length=0,count;while(length<buffer.Length && (count=source.Read(buffer,length,buffer.Length-length))>0) length+=count;Require(length<=16384);return Utf8.GetString(buffer,0,length);});
                // Count and discard diagnostics. Even exit 0 with stderr is an
                // uncertain execution, never a successful metadata response.
                var diagnostics=Task.Factory.StartNew(()=> {var buffer=new byte[16385];int length=0,count;while(length<buffer.Length && (count=errors.Read(buffer,length,buffer.Length-length))>0) length+=count;return length;});
                Require(ResumeThread(process.Thread)!=0xffffffff);
                var writer=Task.Factory.StartNew(()=> {byte[] bytes=Utf8.GetBytes(input); destination.Write(bytes,0,bytes.Length); destination.Close();});
                bool timedOut=WaitForSingleObject(process.Process,(uint)timeout)!=0; uint exitCode;Require(GetExitCodeProcess(process.Process,out exitCode));
                retired=RetireJob(job,accounting); Require(retired);
                bool drained=Task.WaitAll(new Task[]{writer,output,diagnostics},2000);
                Require(drained && diagnostics.Result==0 && !timedOut && exitCode==0 && Interlocked.CompareExchange(ref disconnected,0,0)==0);
                // No JSON parser or arbitrary output forwarding in native code:
                // base64 carries only PHP's already-redacted report to Node.
                return "{\"code\":"+exitCode+",\"encoded\":\""+Convert.ToBase64String(Utf8.GetBytes(output.Result))+"\"}";
            }
        } finally {
            bool stopped=job==IntPtr.Zero || retired || RetireJob(job,accounting);
            lock(lifetimeLock) { lifetimeClosed=true; if(job!=IntPtr.Zero) CloseHandle(job); }
            if(process.Process!=IntPtr.Zero) { stopped=WaitForSingleObject(process.Process,5000)==0 && stopped; CloseHandle(process.Process); }
            if(process.Thread!=IntPtr.Zero)CloseHandle(process.Thread);
            foreach(IntPtr handle in new[]{readIn,writeIn,readOut,writeOut,readError,writeError}) if(handle!=IntPtr.Zero)CloseHandle(handle);
            if(listReady) DeleteProcThreadAttributeList(list);
            if(list!=IntPtr.Zero) Marshal.FreeHGlobal(list); if(jobSlot!=IntPtr.Zero) Marshal.FreeHGlobal(jobSlot); if(handles!=IntPtr.Zero) Marshal.FreeHGlobal(handles);
            Marshal.FreeHGlobal(limits);Marshal.FreeHGlobal(accounting);
            Require(stopped);
        }
    }
}
