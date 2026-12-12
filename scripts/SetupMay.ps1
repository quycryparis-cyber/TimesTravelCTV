<#
SetupMay - Cai dat toan bo cong cu tren may moi de cap nhat web TimesTravelCTV.
Chay (khong can quyen Admin, Windows 10/11 co winget):
  powershell -NoProfile -ExecutionPolicy Bypass -File SetupMay.ps1 -GitName "Ten" -GitEmail "email@gmail.com"
#>
param(
  [Parameter(Mandatory = $true)][string]$GitName,
  [Parameter(Mandatory = $true)][string]$GitEmail,
  [string]$Dir = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'TimesTravelCTV'),
  [switch]$SkipNode,
  [switch]$SkipVSCode
)
$ErrorActionPreference = 'Continue'
$RepoUrl = 'https://github.com/quycryparis-cyber/TimesTravelCTV.git'

function Step($m) { Write-Host ""; Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "    OK: $m" -ForegroundColor Green }
function Fail($m) { Write-Host "    LOI: $m" -ForegroundColor Red; exit 1 }
function RefreshPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Ensure($cmd, $wingetId, $label) {
  RefreshPath
  if (Get-Command $cmd -ErrorAction SilentlyContinue) { Ok "$label da co san"; return }
  Step "Cai $label"
  & winget install --id $wingetId -e --silent --accept-package-agreements --accept-source-agreements
  RefreshPath
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    # VS Code va mot so goi can mo lai cua so; kiem tra thu muc cai dat pho bien
    Write-Host "    Luu y: '$cmd' chua nhan ra trong cua so nay. Co the can mo lai cua so PowerShell sau khi cai." -ForegroundColor Yellow
  } else { Ok "$label da cai xong" }
}

Step "Kiem tra winget"
if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  Fail "May chua co winget. Mo Microsoft Store, cap nhat 'App Installer', roi chay lai."
}
Ok "winget san sang"

Ensure 'git' 'Git.Git' 'Git'
if (-not $SkipVSCode) { Ensure 'code' 'Microsoft.VisualStudioCode' 'Visual Studio Code' }
if (-not $SkipNode)   { Ensure 'node' 'OpenJS.NodeJS.LTS' 'Node.js LTS (de chay test)' }

RefreshPath
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Fail "Git vua cai nhung chua dung duoc. Hay DONG cua so nay, mo lai PowerShell va chay lai lenh Setup."
}

Step "Cau hinh Git"
& git config --global user.name $GitName
& git config --global user.email $GitEmail
& git config --global init.defaultBranch main
& git config --global core.autocrlf true
Ok "Ten: $GitName | Email: $GitEmail"

Step "Tai ma nguon ve $Dir"
if (Test-Path (Join-Path $Dir '.git')) {
  Ok "Da co san, cap nhat"
  & git -C $Dir fetch origin
  & git -C $Dir checkout main
  & git -C $Dir reset --hard origin/main
} else {
  & git clone $RepoUrl $Dir
  if ($LASTEXITCODE -ne 0) { Fail "Khong clone duoc repo." }
  Ok "Da tai xong"
}

Step "Dang nhap GitHub (se mo trinh duyet - dang nhap bang tai khoan da duoc cap quyen)"
& git -C $Dir push --dry-run origin HEAD:main
if ($LASTEXITCODE -ne 0) {
  Write-Host "    Chua co quyen ghi. Kiem tra: (1) da bam chap nhan loi moi Collaborator trong email GitHub; (2) dang nhap dung tai khoan." -ForegroundColor Yellow
} else { Ok "Dang nhap va co quyen ghi" }

if (-not $SkipVSCode -and (Get-Command code -ErrorAction SilentlyContinue)) { & code $Dir }

Write-Host ""
Write-Host "CAI DAT XONG. Thu muc lam viec: $Dir" -ForegroundColor Green
Write-Host "Tu nay chi can chay UpdateWeb (xem HUONG-DAN-CHI-GAI.md)."
