@echo off
rem FlowTick launcher — self-contained PATH (works even in stale/broken shells).
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;C:\Users\ShubhamJain\AppData\Roaming\npm;%PATH%"
echo Starting FlowTick... open http://localhost:8787 when the API reports "listening".
call "C:\Users\ShubhamJain\AppData\Roaming\npm\pnpm.cmd" dev
