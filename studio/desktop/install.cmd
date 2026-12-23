@echo off
rem makes, or repairs, the "rinverse Studio" shortcuts
cd /d "%~dp0..\.."
where bun >nul 2>nul || (echo bun is not installed or not on PATH. & pause & exit /b 1)
bun studio\desktop\install.ts
pause
