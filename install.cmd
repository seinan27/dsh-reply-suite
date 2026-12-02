@echo off
setlocal
set "HERE=%~dp0"
if "%HERE:~-1%"=="\" set "HERE=%HERE:~0,-1%"
set "DSHDIR=%~1"
if "%DSHDIR%"=="" set "DSHDIR=%LOCALAPPDATA%\Programs\DeepSeek Harness"
if not exist "%DSHDIR%\resources\runtime\cli\bin\dsh.cmd" goto :manual
echo Installing %HERE% into the desktop profile...
call "%DSHDIR%\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "link:%HERE%"
if errorlevel 1 goto :manual
echo.
echo Installed. Reload the app (or restart it), then enable the bundle under Plugins.
exit /b 0
:manual
echo.
echo Could not install automatically.
echo Open DeepSeek Harness, go to Plugins - Add plugin, and choose this folder:
echo   %HERE%
echo Or run: dsh plugin --profile desktop add "link:%HERE%"
exit /b 1
