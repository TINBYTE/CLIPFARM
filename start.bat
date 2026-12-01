@echo off
rem Lanceur CLIPFARM : toute la logique est dans launcher\start.ps1.
rem Avec Windows Terminal : une seule fenetre, un onglet par service + tableau de bord.
rem "start.bat classic" force l'ancien mode (une fenetre par service).
cd /d "%~dp0"
set "LAUNCHER=%~dp0launcher\start.ps1"

if /i "%~1"=="classic" goto classic
where wt >nul 2>nul
if errorlevel 1 goto classic

start "" wt -w clipfarm new-tab --title "CLIPFARM" --tabColor "#0EA5E9" --suppressApplicationTitle powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%LAUNCHER%"
exit /b 0

:classic
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%LAUNCHER%" -Classic
