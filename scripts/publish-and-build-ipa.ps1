$ErrorActionPreference = "Stop"
$gh = "C:\Program Files\GitHub CLI\gh.exe"
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$repoName = "goodnotes-ipad-pro"
$tmpJson = Join-Path $env:TEMP "gh_payload.json"

function Invoke-GhJson([string]$endpoint, [string]$method = "GET", $bodyObj = $null) {
  if ($null -ne $bodyObj) {
    $json = $bodyObj | ConvertTo-Json -Depth 10 -Compress
    [System.IO.File]::WriteAllText($tmpJson, $json, [System.Text.UTF8Encoding]::new($false))
    $out = & $gh api $endpoint -X $method --input $tmpJson
  } else {
    $out = & $gh api $endpoint -X $method
  }
  if ($LASTEXITCODE -ne 0) {
    throw "GitHub API call failed: $method $endpoint"
  }
  return ($out | ConvertFrom-Json)
}

Write-Host "1/5 GitHub kullanicisi kontrol ediliyor..." -ForegroundColor Cyan
$userObj = Invoke-GhJson "user"
$owner = $userObj.login
Write-Host "Giris yapildi: $owner" -ForegroundColor Green

Write-Host "2/5 GitHub deposu hazirlaniyor ($owner/$repoName)..." -ForegroundColor Cyan
$repoExists = $false
try {
  $null = & $gh api "repos/$owner/$repoName" 2>$null
  if ($LASTEXITCODE -eq 0) { $repoExists = $true }
} catch {}

if (-not $repoExists) {
  $null = Invoke-GhJson "user/repos" "POST" @{
    name = $repoName
    description = "Goodnotes 6 iPad App - Automated IPA Builder"
    private = $false
    auto_init = $true
  }
  Start-Sleep -Seconds 4
}

$refObj = Invoke-GhJson "repos/$owner/$repoName/git/ref/heads/main"
$parentSha = $refObj.object.sha

Write-Host "3/5 Proje dosyalari yukleniyor..." -ForegroundColor Cyan
$allFiles = Get-ChildItem -Path $projectRoot -Recurse -File | Where-Object {
  $rel = $_.FullName.Substring($projectRoot.Length + 1)
  ($rel -notmatch '^(node_modules|ios|build|dist|www\\vendor)\\') -and
  ($_.Extension -ne '.ipa') -and
  ($_.Extension -ne '.zip')
}

$treeItems = @()
foreach ($f in $allFiles) {
  $relPosix = $f.FullName.Substring($projectRoot.Length + 1).Replace('\', '/')
  $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
  $b64 = [Convert]::ToBase64String($bytes)
  $blob = Invoke-GhJson "repos/$owner/$repoName/git/blobs" "POST" @{
    content = $b64
    encoding = "base64"
  }
  $treeItems += @{
    path = $relPosix
    mode = "100644"
    type = "blob"
    sha  = $blob.sha
  }
  Write-Host "  Yuklendi: $relPosix"
}

$newTree = Invoke-GhJson "repos/$owner/$repoName/git/trees" "POST" @{
  tree = $treeItems
}

$newCommit = Invoke-GhJson "repos/$owner/$repoName/git/commits" "POST" @{
  message = "Build GoodNotes Pro Unsigned iPad IPA"
  tree    = $newTree.sha
  parents = @($parentSha)
}

$null = Invoke-GhJson "repos/$owner/$repoName/git/refs/heads/main" "PATCH" @{
  sha   = $newCommit.sha
  force = $true
}

Write-Host "4/5 GitHub Actions macOS Xcode derlemesi baslatiliyor..." -ForegroundColor Cyan
Start-Sleep -Seconds 6

$runsRaw = & $gh run list -R "$owner/$repoName" --limit 1 --json databaseId,status,conclusion,headSha
$runs = $runsRaw | ConvertFrom-Json
if (-not $runs -or $runs.Count -eq 0 -or $runs[0].headSha -ne $newCommit.sha) {
  & $gh workflow run "build-ios.yml" -R "$owner/$repoName"
  Start-Sleep -Seconds 6
  $runs = (& $gh run list -R "$owner/$repoName" --limit 1 --json databaseId,status,conclusion,headSha) | ConvertFrom-Json
}

$runId = $runs[0].databaseId
Write-Host "Derleme ID: $runId (macOS sunucusunda Xcode ile derleniyor, ~3-4 dk surer)..." -ForegroundColor Yellow

while ($true) {
  Start-Sleep -Seconds 15
  $r = (& $gh run view $runId -R "$owner/$repoName" --json status,conclusion) | ConvertFrom-Json
  Write-Host "  Durum: $($r.status) ..."
  if ($r.status -eq "completed") {
    if ($r.conclusion -ne "success") {
      Write-Host "DERLEME HATASI! Loglar aliniyor:" -ForegroundColor Red
      & $gh run view $runId -R "$owner/$repoName" --log-failed
      exit 1
    }
    break
  }
}

Write-Host "5/5 Derleme basarili! IPA dosyasi klasore indiriliyor..." -ForegroundColor Cyan
$existingIpa = Join-Path $projectRoot "GoodNotesPro-Unsigned.ipa"
if (Test-Path $existingIpa) { Remove-Item $existingIpa -Force }

& $gh run download $runId -R "$owner/$repoName" -n "GoodNotesPro-Sideloadly-IPA" -D $projectRoot

if (Test-Path $existingIpa) {
  $sizeMb = [Math]::Round(((Get-Item $existingIpa).Length / 1MB), 2)
  Write-Host "TAMAMLANDI! Hazir IPA Dosyasi: $existingIpa ($sizeMb MB)" -ForegroundColor Green
} else {
  throw "IPA dosyasi beklenen konumda bulunamadi!"
}
