@echo off
cd /d "%~dp0"
node ".\scripts\system-backup.mjs"
if errorlevel 1 (
  echo.
  echo Yedek tamamlanmadi.
  pause
  exit /b 1
)
echo.
echo Yedek basariyla tamamlandi.
pause
