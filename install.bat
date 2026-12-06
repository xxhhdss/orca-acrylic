@echo off
setlocal EnableExtensions
title Orca Acrylic Installer

set "NO_PAUSE=0"
for %%A in (%*) do (
  if /i "%%~A"=="--no-pause" set "NO_PAUSE=1"
  if /i "%%~A"=="-NoPause" set "NO_PAUSE=1"
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"

if "%NO_PAUSE%"=="0" (
  echo.
  pause
)
exit /b %EXIT_CODE%
