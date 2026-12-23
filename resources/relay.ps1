if (-not $env:PAWDECK_SLOT) { exit 0 }
# PawDeck hook relay: forwards the hook JSON on stdin to the local PawDeck window.
# ASCII only on purpose: Windows PowerShell 5.1 reads BOM-less scripts with the ANSI code page.
try {
    $started = [Diagnostics.Process]::GetCurrentProcess().StartTime.ToUniversalTime()
    $ms = [long]($started - [DateTime]'1970-01-01').TotalMilliseconds
    # Per-slot increasing number, taken before anything can fail, so PawDeck can notice lost events.
    $seq = 0
    $dir = Join-Path $PSScriptRoot 'seq'
    if ($env:PAWDECK_RUN -and (Test-Path -LiteralPath $dir)) {
        $file = Join-Path $dir $env:PAWDECK_RUN
        for ($i = 0; $i -lt 60 -and $seq -eq 0; $i++) {
            try {
                $f = [IO.File]::Open($file, 'OpenOrCreate', 'ReadWrite', 'None')
                try {
                    $old = New-Object byte[] 20
                    $n = $f.Read($old, 0, 20)
                    $text = [Text.Encoding]::ASCII.GetString($old, 0, $n)
                    $next = 1
                    if ($text) { $next = [int]$text + 1 }
                    $new = [Text.Encoding]::ASCII.GetBytes("$next")
                    $f.Position = 0
                    $f.Write($new, 0, $new.Length)
                    $seq = $next
                } finally { $f.Dispose() }
            } catch { Start-Sleep -Milliseconds 15 }
        }
    }
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    try { [Console]::InputEncoding = $utf8 } catch { }

    # Copy raw bytes so the text is never re-encoded on the way through.
    $in = [Console]::OpenStandardInput()
    $buf = New-Object System.IO.MemoryStream
    $in.CopyTo($buf)
    $body = $buf.ToArray()
    if ($body.Length -eq 0) { exit 0 }

    $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$($env:PAWDECK_PORT)/hook")
    $req.Method = 'POST'
    $req.Proxy = $null
    $req.Timeout = 2000
    $req.ReadWriteTimeout = 2000
    $req.ServicePoint.Expect100Continue = $false
    $req.ContentType = 'application/json; charset=utf-8'
    $req.Headers.Add('X-PawDeck-Slot', $env:PAWDECK_SLOT)
    $req.Headers.Add('X-PawDeck-Token', $env:PAWDECK_TOKEN)
    $req.Headers.Add('X-PawDeck-Time', "$ms")
    if ($seq) { $req.Headers.Add('X-PawDeck-Seq', "$seq"); $req.Headers.Add('X-PawDeck-Run', $env:PAWDECK_RUN) }
    $req.ContentLength = $body.Length
    $out = $req.GetRequestStream()
    $out.Write($body, 0, $body.Length)
    $out.Close()
    $req.GetResponse().Close()
} catch { }
exit 0
