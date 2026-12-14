@echo off
cd /d "%~dp0" || exit /b 1
py -3 -I register.py
set "installer_status=%errorlevel%"
pause
exit /b %installer_status%
