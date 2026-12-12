@echo off
chcp 65001 >nul
rem UpdateWeb - nhap doi 2 lan de cap nhat web TimesTravelCTV.
rem Co the keo tha thu muc ban moi len file nay, hoac: UpdateWeb.cmd -Source "D:\TimesTravelCTV-v0.4" -Message "Cap nhat v0.4"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\UpdateWeb.ps1" %*
echo.
pause
