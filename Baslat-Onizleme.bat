@echo off
chcp 65001 >nul
echo GoodNotes Pro yerel onizleme baslatiliyor...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\local-server.ps1"
pause
