# Receiver for Windows, where superbrothers/opener does not build (it uses syscall.Umask).
# Reads one URL per connection and opens it in the default browser. See README.md.
# Keep this file ASCII: Windows PowerShell 5.1 reads files without a BOM in the ANSI code page.
$ErrorActionPreference = 'Stop'

# Same port as xdg-open.sh. Loopback only, so other machines cannot connect.
$port = 14714
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)
$listener.Start()
Write-Host "Listening on 127.0.0.1:$port (Ctrl+C to stop)"

try {
    while ($true) {
        # Poll instead of blocking in AcceptTcpClient, which would ignore Ctrl+C
        if (-not $listener.Pending()) { Start-Sleep -Milliseconds 100; continue }
        $client = $listener.AcceptTcpClient()
        try {
            $client.ReceiveTimeout = 3000
            $stream = $client.GetStream()
            [string]$line = [System.IO.StreamReader]::new($stream).ReadLine()
            $uri = $null
            # Start-Process also runs programs and files, so accept http and https URLs only
            if ([uri]::TryCreate($line, [UriKind]::Absolute, [ref]$uri) -and $uri.Scheme -in 'http', 'https') {
                Start-Process $uri.AbsoluteUri
                Write-Host "Opened $($uri.AbsoluteUri)"
            } else {
                $reply = [System.Text.Encoding]::ASCII.GetBytes("rejected: not an http(s) URL`n")
                $stream.Write($reply, 0, $reply.Length)
                Write-Host 'Rejected a request that is not an http(s) URL'
            }
        } catch {
            Write-Host "Failed: $_"
        } finally {
            $client.Close()
        }
    }
} finally {
    $listener.Stop()
}
