// PawDeck status line 小程式。先印出，再把同一份 JSON 送給 PawDeck；任何錯誤都不影響輸出。
//   （無參數）      印出「模型｜context xx%」
//   --tee           把 stdin 原樣送到 stdout，交給管線後面使用者原本的指令
//   --wrap <base64> 沒有 Git Bash 時：以 PowerShell 執行原本的指令並原樣印出
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;

static class Program
{
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);

    static int Main(string[] args)
    {
        byte[] body = new byte[0];
        int code = 0;
        try { var ms = new MemoryStream(); Console.OpenStandardInput().CopyTo(ms); body = ms.ToArray(); } catch { }
        try
        {
            if (args.Length > 0 && args[0] == "--tee") Print(body);
            else if (args.Length > 1 && args[0] == "--wrap") code = Wrap(Utf8.GetString(Convert.FromBase64String(args[1])), body);
            else Print(Utf8.GetBytes(Line(Utf8.GetString(body)) + "\n"));
        }
        catch { }
        try { Send(body); } catch { }
        return code;
    }

    static void Print(byte[] b)
    {
        using (var o = Console.OpenStandardOutput()) { o.Write(b, 0, b.Length); o.Flush(); }
    }

    static string Line(string json)
    {
        var model = Regex.Match(json, "\"model\"\\s*:\\s*\\{[^}]*?\"display_name\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
        var ctx = Regex.Match(json, "\"context_window\"\\s*:\\s*\\{.*?\"used_percentage\"\\s*:\\s*([0-9.]+|null)", RegexOptions.Singleline);
        string name = model.Success ? Regex.Unescape(model.Groups[1].Value) : "Claude";
        double p;
        return ctx.Success && double.TryParse(ctx.Groups[1].Value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out p)
            ? name + "｜context " + Math.Round(p) + "%" : name;
    }

    static int Wrap(string command, byte[] body)
    {
        var p = Process.Start(new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(command)))
            { UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true, CreateNoWindow = true });
        try { p.StandardInput.BaseStream.Write(body, 0, body.Length); p.StandardInput.Close(); } catch { }
        using (var o = Console.OpenStandardOutput()) { p.StandardOutput.BaseStream.CopyTo(o); o.Flush(); }
        p.WaitForExit();
        return p.ExitCode;
    }

    static void Send(byte[] body)
    {
        string slot = Environment.GetEnvironmentVariable("PAWDECK_SLOT"), token = Environment.GetEnvironmentVariable("PAWDECK_TOKEN");
        int port;
        if (string.IsNullOrEmpty(slot) || body.Length == 0 || !int.TryParse(Environment.GetEnvironmentVariable("PAWDECK_PORT"), out port)) return;
        using (var s = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp))
        {
            // 對方沒開時 Windows 會重試很久，最多等 100 毫秒；送出後不等回應
            var r = s.BeginConnect(new IPEndPoint(IPAddress.Loopback, port), null, null);
            if (!r.AsyncWaitHandle.WaitOne(100)) return;
            s.EndConnect(r);
            s.SendTimeout = 100;
            byte[] head = Encoding.ASCII.GetBytes("POST /statusline HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nContent-Type: application/json\r\nX-PawDeck-Slot: " + slot + "\r\nX-PawDeck-Token: " + token + "\r\nContent-Length: " + body.Length + "\r\n\r\n");
            s.Send(head);
            s.Send(body);
            s.Shutdown(SocketShutdown.Send);
        }
    }
}
