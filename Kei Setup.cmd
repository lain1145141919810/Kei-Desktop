@echo off
setlocal
chcp 65001 >nul
"%~dp0runtime\node\node.exe" "%~dp0scripts\setup-wizard.mjs" %*
if %errorlevel% neq 0 pause
