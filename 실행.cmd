@echo off
rem Starts the ledger server. The PowerShell script finds Node.js 24 or later.
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-ledger.ps1"
if errorlevel 1 pause
