<#
UpdateWeb - Dong goi cap nhat va dua len web TimesTravelCTV (commit + push force).

Cach dung (chay trong thu muc repo):
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\UpdateWeb.ps1
  ... -Source "D:\duong\dan\TimesTravelCTV-v0.4"   (chep ban moi de len repo truoc khi commit)
  ... -Message "Cap nhat v0.4"                     (noi dung commit)
  ... -SkipTests                                   (bo qua buoc chay test)
  ... -DryRun                                      (chi kiem tra, KHONG commit / push)
#>
param(
  [string]$Message = "",
  [string]$Source = "",
  [switch]$SkipTests,
  [switch]$DryRun,
  [string]$Branch = "main"
)

$ErrorActionPreference = 'Continue'
$SiteUrl = 'https://quycryparis-cyber.github.io/TimesTravelCTV/'
$PrimarySiteUrl = 'https://ctv.timestravel.vn/'
$RepoDir = Split-Path -Parent $PSScriptRoot

function Step($m) { Write-Host ""; Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "    OK: $m" -ForegroundColor Green }
function Warn($m) { Write-Host "    CANH BAO: $m" -ForegroundColor Yellow }
function Fail($m) { Write-Host "    LOI: $m" -ForegroundColor Red; exit 1 }
function RunGit {
  & git @args
  if ($LASTEXITCODE -ne 0) { Fail ("git " + ($args -join ' ') + " that bai (ma loi $LASTEXITCODE)") }
}
function GitQ { $o = & git @args 2>$null; if ($LASTEXITCODE -ne 0) { return $null }; return ($o -join "`n").Trim() }

# ---------- 1. Kiem tra moi truong ----------
Step "Kiem tra moi truong"
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Fail "Chua cai Git. Chay scripts\SetupMay.ps1 truoc."
}
Set-Location $RepoDir
if (-not (Test-Path (Join-Path $RepoDir '.git'))) { Fail "Thu muc $RepoDir khong phai repo git." }
if (-not (GitQ config user.name) -or -not (GitQ config user.email)) {
  Fail "Chua cau hinh ten/email Git. Chay: git config --global user.name ""Ten"" va git config --global user.email ""email"""
}
Ok "Repo: $RepoDir"

# ---------- 2. Kiem tra quyen truy cap cac Remote GitHub (origin + private-app) ----------
$DeployRemotes = @('origin')
$existingRemotes = (GitQ remote) -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ }
if ($existingRemotes -contains 'private-app') {
  $DeployRemotes += 'private-app'
}
Step ("Kiem tra quyen ghi len tat ca remote trien khai: " + ($DeployRemotes -join ', '))
foreach ($rm in $DeployRemotes) {
  & git push --dry-run $rm "HEAD:$Branch" 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Fail "Khong co quyen ghi len remote '$rm' hoac chua dang nhap GitHub. Vui long kiem tra quyen Collaborator / dang nhap Git."
  }
  Ok "Co quyen ghi len remote: $rm"
}

# ---------- 3. Chep ban cap nhat moi (neu co) ----------
if ($Source) {
  Step "Chep ban cap nhat tu: $Source"
  if (-not (Test-Path $Source -PathType Container)) { Fail "Khong tim thay thu muc nguon: $Source" }
  $src = (Resolve-Path $Source).Path
  if ($src.TrimEnd('\') -ieq $RepoDir.TrimEnd('\')) { Fail "Thu muc nguon trung voi thu muc repo." }
  Get-ChildItem -LiteralPath $src -Force | Where-Object { $_.Name -ne '.git' } |
    Copy-Item -Destination $RepoDir -Recurse -Force
  Ok "Da chep xong (cac file cung ten duoc ghi de)"
}

# GitHub Pages phan biet hoa thuong: trang chu phai la index.html
$cap = Get-ChildItem -LiteralPath $RepoDir -File | Where-Object { $_.Name -ceq 'Index.html' }
if ($cap) {
  Step "Doi Index.html thanh index.html"
  $tmp = Join-Path $RepoDir 'index.html.tmp'
  if (Test-Path (Join-Path $RepoDir 'index.html')) {
    # Windows khong phan biet hoa thuong: chep noi dung moi vao index.html
    Copy-Item -LiteralPath $cap.FullName -Destination $tmp -Force
    Remove-Item -LiteralPath $cap.FullName -Force
    Move-Item -LiteralPath $tmp -Destination (Join-Path $RepoDir 'index.html') -Force
  } else {
    Rename-Item -LiteralPath $cap.FullName -NewName 'index.html'
  }
  Ok "Da doi ten"
}
if (-not (Test-Path (Join-Path $RepoDir 'index.html'))) { Fail "Thieu index.html - web se khong hien thi." }
if (-not (Test-Path (Join-Path $RepoDir '.nojekyll')))  { New-Item (Join-Path $RepoDir '.nojekyll') -ItemType File | Out-Null }

# ---------- 4. Chay 4 cong chan QA (ESLint, esbuild, Unit Tests, DOM Smoke Test) ----------
if (-not $SkipTests -and (Get-Command node -ErrorAction SilentlyContinue)) {
  $ToolsModules = Join-Path $RepoDir '_work\tools\node_modules'

  # Cong 1: ESLint static check (no-undef, no-redeclare, no-unreachable)
  $EslintBin = Join-Path $ToolsModules 'eslint\bin\eslint.js'
  if (Test-Path $EslintBin) {
    Step "QA Cong 1/4: ESLint static check (no-undef)"
    & node $EslintBin --config (Join-Path $RepoDir 'eslint.config.mjs') src functions assets/prompt4.js assets/pwa.js assets/pilot5.js assets/company-footer.js
    if ($LASTEXITCODE -ne 0) { Fail "Cong 1/4 ESLint that bai (co bien chua khai bao / loi tinh). Da huy commit/push!" }
    Ok "Cong 1/4 ESLint dat"
  }

  # Cong 2: esbuild ESM bundle check (zero disk output)
  $EsbuildEntry = Join-Path $ToolsModules 'esbuild\lib\main.js'
  if (Test-Path $EsbuildEntry) {
    Step "QA Cong 2/4: esbuild ESM bundle check"
    $esbuildCode = "const esbuild = require(process.argv[1]); esbuild.build({ entryPoints: ['assets/prompt4.js','assets/pwa.js','assets/pilot5.js'], bundle: true, format: 'esm', platform: 'browser', write: false, outdir: 'out' }).then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });"
    & node -e $esbuildCode $EsbuildEntry
    if ($LASTEXITCODE -ne 0) { Fail "Cong 2/4 esbuild that bai (loi import/export ESM). Da huy commit/push!" }
    Ok "Cong 2/4 esbuild dat"
  }

  # Cong 3: Toan bo Unit Tests (*.test.cjs tru dom_smoke)
  $UnitTests = Get-ChildItem -Path (Join-Path $RepoDir 'tests') -Filter '*.test.cjs' | Where-Object { $_.Name -ne 'dom_smoke.test.cjs' } | Sort-Object Name | ForEach-Object { $_.FullName }
  if ($UnitTests.Count -gt 0) {
    Step ("QA Cong 3/4: Unit Tests (" + $UnitTests.Count + " suites)")
    & node --test @UnitTests
    if ($LASTEXITCODE -ne 0) { Fail "Cong 3/4 Unit Tests khong dat. Khong dua len web!" }
    Ok "Cong 3/4 Unit Tests dat"
  }

  # Cong 4: DOM Smoke Test (happy-dom: 3 KS mau x 2 vai tro + Error Boundary)
  $DomSmoke = Join-Path $RepoDir 'tests\dom_smoke.test.cjs'
  if (Test-Path $DomSmoke) {
    Step "QA Cong 4/4: DOM Smoke Test (happy-dom: 3 KS x 2 roles + Error Boundary)"
    & node --test $DomSmoke
    if ($LASTEXITCODE -ne 0) { Fail "Cong 4/4 DOM Smoke Test khong dat. Khong dua len web!" }
    Ok "Cong 4/4 DOM Smoke Test dat"
  }
} else {
  Step "Bo qua test (khong co Node.js hoac dung -SkipTests)"
}

# ---------- 5. Commit ----------
Step "Commit"
RunGit add -A
$changes = GitQ status --porcelain
if ($changes) {
  if (-not $Message) { $Message = "Cap nhat web " + (Get-Date -Format 'yyyy-MM-dd HH:mm') }
  if ($DryRun) {
    Warn "DryRun: se commit cac thay doi sau:"; Write-Host $changes
  } else {
    RunGit commit -m $Message
    Ok "Da commit: $Message"
  }
} else {
  Ok "Khong co thay doi moi de commit"
}

# ---------- 6. Push force dong bo len TAT CA remote trien khai (origin + private-app) ----------
$headSha = GitQ rev-parse HEAD
foreach ($rm in $DeployRemotes) {
  Step "Push force dong bo len $rm/$Branch"
  RunGit fetch $rm $Branch
  $remoteSha = GitQ rev-parse "$rm/$Branch"
  if ($remoteSha) {
    $lost = GitQ rev-list --count "HEAD..$rm/$Branch"
    if ([int]$lost -gt 0) {
      $backup = "backup-truoc-khi-cap-nhat-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
      Warn "Tren $rm co $lost commit ma may nay chua co; push force se ghi de chung."
      Warn "Tao nhanh sao luu '$backup' tren $rm de khoi phuc khi can."
      if (-not $DryRun) { RunGit push $rm "${rm}/${Branch}:refs/heads/$backup" }
    }
    Write-Host "    Ban tren $rm truoc khi cap nhat: $remoteSha"
  }
  if ($DryRun) {
    Ok "DryRun ($rm) hoan tat - chua day gi len $rm."
    continue
  }
  if ($remoteSha -eq $headSha) {
    Ok "$rm da la ban moi nhat ($headSha), khong can push."
  } else {
    RunGit push --force $rm "HEAD:$Branch"
    Ok "Da push force len ${rm}/${Branch}: $headSha"
  }
}
if ($DryRun) {
  Ok "DryRun toan bo hoan tat - chua day gi len GitHub / Cloudflare Pages."
  exit 0
}

# ---------- 7. Doi ca 2 ten mien (ctv.timestravel.vn + quycryparis) cap nhat dong bo ----------
Step "Cho ca 2 ten mien (ctv.timestravel.vn va GitHub Pages) dong bo version.json (toi da ~3 phut)"
$expectedVer = ""
try {
  $vObj = Get-Content -LiteralPath (Join-Path $RepoDir 'version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $expectedVer = [string]$vObj.version
} catch { }
function Norm($s) { return ($s -replace "`r", '' -replace [char]0xFEFF, '').Trim() }
$localHtml = Norm ([IO.File]::ReadAllText((Join-Path $RepoDir 'index.html'), [Text.Encoding]::UTF8))
$deadline = (Get-Date).AddMinutes(3)
$ghMatched = $false
$cfMatched = (-not ($DeployRemotes -contains 'private-app'))
do {
  $ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if (-not $cfMatched) {
    try {
      $rCf = Invoke-WebRequest -Uri ($PrimarySiteUrl + 'version.json?t=' + $ts) -UseBasicParsing -Headers @{ 'Cache-Control' = 'no-cache' }
      $jCf = ([Text.Encoding]::UTF8.GetString($rCf.RawContentStream.ToArray()) | ConvertFrom-Json)
      if ($rCf.StatusCode -eq 200 -and $expectedVer -and [string]$jCf.version -eq $expectedVer) { $cfMatched = $true }
    } catch { }
  }
  if (-not $ghMatched) {
    try {
      $rGh = Invoke-WebRequest -Uri ($SiteUrl + 'version.json?t=' + $ts) -UseBasicParsing -Headers @{ 'Cache-Control' = 'no-cache' }
      $jGh = ([Text.Encoding]::UTF8.GetString($rGh.RawContentStream.ToArray()) | ConvertFrom-Json)
      if ($rGh.StatusCode -eq 200 -and $expectedVer -and [string]$jGh.version -eq $expectedVer) {
        $ghMatched = $true
      } elseif (-not $expectedVer) {
        $rIdx = Invoke-WebRequest -Uri ($SiteUrl + '?t=' + $ts) -UseBasicParsing -Headers @{ 'Cache-Control' = 'no-cache' }
        $remoteHtml = Norm ([Text.Encoding]::UTF8.GetString($rIdx.RawContentStream.ToArray()))
        if ($rIdx.StatusCode -eq 200 -and $remoteHtml -eq $localHtml) { $ghMatched = $true }
      }
    } catch { }
  }
  if ($cfMatched -and $ghMatched) { break }
  Start-Sleep -Seconds 10
} while ((Get-Date) -lt $deadline)

if ($cfMatched) {
  Ok "Ten mien chinh da dong bo ban $expectedVer : $PrimarySiteUrl"
} else {
  Warn "Da push force private-app nhung $PrimarySiteUrl chua doi sang $expectedVer trong 3 phut."
}
if ($ghMatched) {
  Ok "Trang tinh GitHub Pages da dong bo ban $expectedVer : $SiteUrl"
} else {
  Warn "Da push force origin nhung $SiteUrl chua doi sang $expectedVer trong 3 phut."
}
Write-Host ""
Write-Host "HOAN TAT UpdateWeb (Dual-Remote Sync)." -ForegroundColor Green
exit 0

