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

# ---------- 2. Kiem tra quyen truy cap GitHub ----------
Step "Kiem tra quyen ghi len GitHub (neu hien cua so dang nhap, hay dang nhap bang tai khoan duoc cap quyen)"
& git push --dry-run origin "HEAD:$Branch" 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  Fail "Khong co quyen ghi len repo hoac chua dang nhap GitHub. Nho chu repo them tai khoan nay lam Collaborator (quyen Write) va dang nhap lai."
}
Ok "Co quyen ghi"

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

# ---------- 4. Chay test ----------
if (-not $SkipTests -and (Test-Path 'tests\test.cjs') -and (Get-Command node -ErrorAction SilentlyContinue)) {
  Step "Chay test"
  & node --test tests/test.cjs
  if ($LASTEXITCODE -ne 0) { Fail "Test khong dat. Khong dua len web. (Dung -SkipTests neu van muon bo qua.)" }
  Ok "Test dat"
} else {
  Step "Bo qua test (khong co Node.js, khong co tests, hoac dung -SkipTests)"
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

# ---------- 6. Push force ----------
Step "Push force len origin/$Branch"
RunGit fetch origin $Branch
$remoteSha = GitQ rev-parse "origin/$Branch"
$headSha = GitQ rev-parse HEAD
if ($remoteSha) {
  $lost = GitQ rev-list --count "HEAD..origin/$Branch"
  if ([int]$lost -gt 0) {
    $backup = "backup-truoc-khi-cap-nhat-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
    Warn "Tren GitHub co $lost commit ma may nay chua co; push force se ghi de chung."
    Warn "Tao nhanh sao luu '$backup' tren GitHub de khoi phuc khi can."
    if (-not $DryRun) { RunGit push origin "origin/${Branch}:refs/heads/$backup" }
  }
  Write-Host "    Ban tren GitHub truoc khi cap nhat: $remoteSha"
}
if ($DryRun) {
  Ok "DryRun hoan tat - chua day gi len GitHub."
  exit 0
}
if ($remoteSha -eq $headSha) {
  Ok "GitHub da la ban moi nhat, khong can push."
} else {
  RunGit push --force origin "HEAD:$Branch"
  Ok "Da push force: $headSha"
}

# ---------- 7. Doi web cap nhat va doi chieu ----------
Step "Cho GitHub Pages cap nhat (toi da ~3 phut)"
function Norm($s) { return ($s -replace "`r", '' -replace [char]0xFEFF, '').Trim() }
$local = Norm ([IO.File]::ReadAllText((Join-Path $RepoDir 'index.html'), [Text.Encoding]::UTF8))
$deadline = (Get-Date).AddMinutes(3)
$matched = $false
do {
  try {
    $r = Invoke-WebRequest -Uri ($SiteUrl + '?t=' + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) -UseBasicParsing -Headers @{ 'Cache-Control' = 'no-cache' }
    $remote = Norm ([Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()))
    if ($r.StatusCode -eq 200 -and $remote -eq $local) { $matched = $true; break }
  } catch { }
  Start-Sleep -Seconds 10
} while ((Get-Date) -lt $deadline)

if ($matched) {
  Ok "Web da cap nhat dung ban moi: $SiteUrl"
} else {
  Warn "Da push xong nhung web chua doi sang ban moi trong 3 phut. Thu mo lai $SiteUrl sau 1-2 phut (Ctrl+F5)."
}
Write-Host ""
Write-Host "HOAN TAT UpdateWeb." -ForegroundColor Green
exit 0

