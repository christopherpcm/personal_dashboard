@echo off
rem FlowTick launcher — works even when PATH/%%APPDATA%% are broken in the shell.
cd /d "%~dp0"
set "PATH=%PATH%;C:\Users\ShubhamJain\AppData\Roaming\npm"
echo Starting FlowTick... open http://localhost:8787 when the API reports "listening".
call "C:\Users\ShubhamJain\AppData\Roaming\npm\pnpm.cmd" dev
