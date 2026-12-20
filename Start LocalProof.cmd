@echo off
rem Starts LocalProof. Close the window to keep it in the tray; quit from the tray icon.
cd /d "%~dp0"
start "" "node_modules\electron\dist\electron.exe" .
