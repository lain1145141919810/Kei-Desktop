@echo off
setlocal
chcp 65001 >nul
"%~dp0runtime\node\node.exe" "%~dp0scripts\studio.mjs" model
if %errorlevel%==2 pause
