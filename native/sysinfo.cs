// PawDeck 行程清單小程式：常駐，每收到一行就回一行；stdin 關閉（主程式結束）就跟著結束。
// 只讀取作業系統的行程統計，不開啟、不修改、不結束任何行程；不需要系統管理員權限，沒有視窗。
//   輸出：是否接電源|電量|無電池旗標 \x1e pid \t 父pid \t 建立時間 \t CPU時間(100ns) \t 私有工作集(bytes) \t 名稱 \x1e ...
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class Program
{
    [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int cls, IntPtr buf, int len, out int need);
    [StructLayout(LayoutKind.Sequential)] struct Power { public byte Ac, Flag, Percent, Reserved; public int Life, Full; }
    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out Power p);

    static IntPtr buf = IntPtr.Zero;
    static int size = 1 << 20;

    static void Main()
    {
        var input = new StreamReader(Console.OpenStandardInput());
        var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        while (input.ReadLine() != null)
        {
            string line;
            try { line = Read(); } catch { line = ""; }
            output.Write(line); output.Write('\n'); output.Flush();
        }
    }

    static string Read()
    {
        Power p;
        var s = new StringBuilder(65536);
        if (GetSystemPowerStatus(out p)) s.Append(p.Ac).Append('|').Append(p.Percent).Append('|').Append((p.Flag & 128) != 0 ? 1 : 0);
        for (int i = 0; ; i++)
        {
            if (buf == IntPtr.Zero) buf = Marshal.AllocHGlobal(size);
            int need, r = NtQuerySystemInformation(5, buf, size, out need);
            if (r == 0) break;
            if (r != unchecked((int)0xC0000004) || i > 5) return "";
            Marshal.FreeHGlobal(buf); buf = IntPtr.Zero;
            size = Math.Max(size * 2, need + 65536);
        }
        // SYSTEM_PROCESS_INFORMATION（x64）
        long at = buf.ToInt64();
        while (true)
        {
            IntPtr q = new IntPtr(at);
            int next = Marshal.ReadInt32(q), n = Marshal.ReadInt16(q, 56);
            IntPtr name = Marshal.ReadIntPtr(q, 64);
            long pid = Marshal.ReadInt64(q, 80);
            if (pid != 0)
                s.Append('\x1e').Append(pid).Append('\t').Append(Marshal.ReadInt64(q, 88)).Append('\t').Append(Marshal.ReadInt64(q, 32)).Append('\t')
                 .Append(Marshal.ReadInt64(q, 40) + Marshal.ReadInt64(q, 48)).Append('\t').Append(Marshal.ReadInt64(q, 8)).Append('\t')
                 .Append(name == IntPtr.Zero || n <= 0 ? "" : Marshal.PtrToStringUni(name, n / 2).Replace('\t', ' ').Replace('\n', ' ').Replace('\r', ' '));
            if (next == 0) break;
            at += next;
        }
        return s.ToString();
    }
}
