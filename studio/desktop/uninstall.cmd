@echo off
rem removes the shortcuts and the launcher. your project and backups stay
cd /d "%~dp0..\.."
where bun >nul 2>nul || (echo bun is not installed or not on PATH. & pause & exit /b 1)
bun studio\desktop\install.ts uninstall
pause
