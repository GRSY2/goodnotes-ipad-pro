param([int]$Port = 8080, [switch]$NoOpen)

$wwwRoot = Join-Path $PSScriptRoot "..\www"
$wwwRoot = (Resolve-Path $wwwRoot).Path

$tcpListener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
$tcpListener.Start()

$url = "http://localhost:$Port/"
Write-Host "Goodnotes 6 Onizleme Sunucusu Calisiyor: $url" -ForegroundColor Cyan
if (-not $NoOpen) {
  Start-Process $url
}

$mimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".mjs"  = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".gif"  = "image/gif"
  ".svg"  = "image/svg+xml"
}

try {
  while ($true) {
    $client = $tcpListener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
      $requestLine = $reader.ReadLine()
      if (-not $requestLine) { $client.Close(); continue }
      while ($true) {
        $line = $reader.ReadLine()
        if ([string]::IsNullOrEmpty($line)) { break }
      }
      $parts = $requestLine.Split(' ')
      $rawUrl = if ($parts.Length -ge 2) { $parts[1] } else { "/" }
      $reqPath = ($rawUrl -split '\?')[0]
      if ($reqPath -eq "/") { $reqPath = "/index.html" }
      $localFile = Join-Path $wwwRoot ([System.Uri]::UnescapeDataString($reqPath.TrimStart('/')).Replace('/', '\'))

      if (Test-Path $localFile -PathType Leaf) {
        $ext = [System.IO.Path]::GetExtension($localFile).ToLower()
        $contentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
        $bytes = [System.IO.File]::ReadAllBytes($localFile)
        $header = "HTTP/1.1 200 OK`r`nContent-Type: $contentType`r`nContent-Length: $($bytes.Length)`r`nCache-Control: no-store, no-cache, must-revalidate`r`nConnection: close`r`n`r`n"
        $hBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
        $stream.Write($hBytes, 0, $hBytes.Length)
        $stream.Write($bytes, 0, $bytes.Length)
      } else {
        $notFound = [System.Text.Encoding]::ASCII.GetBytes("HTTP/1.1 404 Not Found`r`nContent-Length: 0`r`nConnection: close`r`n`r`n")
        $stream.Write($notFound, 0, $notFound.Length)
      }
      $stream.Flush()
    } finally {
      $client.Close()
    }
  }
} finally {
  $tcpListener.Stop()
}
