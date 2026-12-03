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

$userObj = Invoke-GhJson "user"
$owner = $userObj.login
Write-Host "Kullanici: $owner" -ForegroundColor Green

# Cancel any old queued runs so runner slots stay completely free
try {
  $oldRuns = (& $gh run list -R "$owner/$repoName" --status queued --json databaseId) | ConvertFrom-Json
  foreach ($or in $oldRuns) {
    & $gh run cancel $or.databaseId -R "$owner/$repoName" 2>$null
  }
} catch {}

$refObj = Invoke-GhJson "repos/$owner/$repoName/git/ref/heads/main"
$parentSha = $refObj.object.sha

Write-Host "Dosyalar senkronize ediliyor..." -ForegroundColor Cyan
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
}

$newTree = Invoke-GhJson "repos/$owner/$repoName/git/trees" "POST" @{ tree = $treeItems }
$newCommit = Invoke-GhJson "repos/$owner/$repoName/git/commits" "POST" @{
  message = "GRSY Notes v2.3.0: Native Share Sheet, Canvas Virtualization, Open-in Bridge, Live Cover Previews, Tags & Night Eye-Care Mode"
  tree    = $newTree.sha
  parents = @($parentSha)
}
$null = Invoke-GhJson "repos/$owner/$repoName/git/refs/heads/main" "PATCH" @{
  sha   = $newCommit.sha
  force = $true
}

Write-Host "Coklu macOS havuzunda derleme baslatildi, en hizli bos sunucu yakalaniyor..." -ForegroundColor Cyan
Start-Sleep -Seconds 6

$runs = (& $gh run list -R "$owner/$repoName" --limit 1 --json databaseId,headSha) | ConvertFrom-Json
$runId = $runs[0].databaseId
Write-Host "Aktif Derleme Run ID: $runId" -ForegroundColor Yellow

$winningArtifact = $null
while ($true) {
  Start-Sleep -Seconds 15
  $jobsResp = Invoke-GhJson "repos/$owner/$repoName/actions/runs/$runId/jobs"
  $statuses = @()
  $allDone = $true
  foreach ($j in $jobsResp.jobs) {
    $statuses += "$($j.name):$($j.status)($($j.conclusion))"
    if ($j.status -ne "completed") { $allDone = $false }
    if ($j.status -eq "completed" -and $j.conclusion -eq "success") {
      if ($j.name -match '\((.+)\)') {
        $winningArtifact = "GRSY-Notes-Sideloadly-IPA-$($Matches[1])"
      }
      break
    }
  }
  Write-Host ("  " + ($statuses -join " | "))
  if ($winningArtifact) {
    Write-Host "Kazanan havuz tamamladi: $winningArtifact !" -ForegroundColor Green
    break
  }
  if ($allDone) {
    Write-Host "TUM HAVUZLAR HATA VERDI! Loglar:" -ForegroundColor Red
    & $gh run view $runId -R "$owner/$repoName" --log-failed
    exit 1
  }
}

$existingIpa = Join-Path $projectRoot "GRSY-Notes-Unsigned.ipa"
if (Test-Path $existingIpa) { Remove-Item $existingIpa -Force }

& $gh run download $runId -R "$owner/$repoName" -n $winningArtifact -D $projectRoot

# Cancel remaining slower matrix jobs so we save GitHub resources
try { & $gh run cancel $runId -R "$owner/$repoName" 2>$null } catch {}

if (Test-Path $existingIpa) {
  $sizeMb = [Math]::Round(((Get-Item $existingIpa).Length / 1MB), 2)
  Write-Host "TAMAMLANDI! Hazir IPA Dosyasi: $existingIpa ($sizeMb MB)" -ForegroundColor Green
} else {
  throw "IPA dosyasi beklenen konumda bulunamadi!"
}
