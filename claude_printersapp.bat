@echo off
chcp 65001 >nul
setlocal
title Claude Code - PrintersApp

rem Папка проекта = папка, где лежит этот bat-файл (PrintersApp)
cd /d "%~dp0"

rem Портативный Node 22 LTS из папки проекта — первым в PATH
set "PATH=%~dp0node\node-v22.24.0-win-x64;%PATH%"

set "CLAUDE_EXE=claude"
where claude >nul 2>nul
if errorlevel 1 (
  if exist "%USERPROFILE%\.local\bin\claude.exe" (
    set "CLAUDE_EXE=%USERPROFILE%\.local\bin\claude.exe"
  ) else (
    echo Claude Code не найден на этом компьютере.
    choice /C YN /M "Установить сейчас официальным установщиком Anthropic"
    if errorlevel 2 goto :end
    powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"
    if not exist "%USERPROFILE%\.local\bin\claude.exe" (
      echo Установка не завершилась. Откройте новое окно и запустите этот файл ещё раз.
      goto :end
    )
    set "CLAUDE_EXE=%USERPROFILE%\.local\bin\claude.exe"
  )
)

echo Проект: %CD%
echo.
"%CLAUDE_EXE%" %*

:end
echo.
pause
endlocal
