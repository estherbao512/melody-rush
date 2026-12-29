param(
  [int]$Port = 8080
)

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Prefix = "http://localhost:$Port/"

$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add($Prefix)

try {
  $Listener.Start()
} catch {
  $Port = 8088
  $Prefix = "http://localhost:$Port/"
  $Listener = New-Object System.Net.HttpListener
  $Listener.Prefixes.Add($Prefix)
  $Listener.Start()
}

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".ico"  = "image/x-icon"
}

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  MelodyRush dang chay tai: $Prefix" -ForegroundColor Green
Write-Host "  Giu cua so nay mo khi dang choi. Dong de tat." -ForegroundColor Yellow
Write-Host "==================================================" -ForegroundColor Cyan

Start-Process $Prefix

try {
  while ($Listener.IsListening) {
    $Context = $Listener.GetContext()
    $ReqPath = $Context.Request.Url.AbsolutePath
    if ($ReqPath -eq "/" -or [string]::IsNullOrEmpty($ReqPath)) {
      $ReqPath = "/index.html"
    }

    $RelPath = $ReqPath.TrimStart("/").Replace("/", "\")
    $FullPath = Join-Path $Root $RelPath
    $Res = $Context.Response

    if ((Test-Path $FullPath -PathType Leaf) -and ($FullPath.StartsWith($Root))) {
      $Ext = [System.IO.Path]::GetExtension($FullPath).ToLower()
      $Res.ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
      $Bytes = [System.IO.File]::ReadAllBytes($FullPath)
      $Res.ContentLength64 = $Bytes.Length
      $Res.OutputStream.Write($Bytes, 0, $Bytes.Length)
    } else {
      $Res.StatusCode = 404
      $NotFound = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
      $Res.OutputStream.Write($NotFound, 0, $NotFound.Length)
    }
    $Res.OutputStream.Close()
  }
} finally {
  $Listener.Stop()
  $Listener.Close()
}
