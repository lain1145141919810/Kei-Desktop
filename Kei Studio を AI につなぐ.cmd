@echo off
setlocal
chcp 65001 >nul
echo Kei Studio を AI エージェント（Claude Code・Codex など）につなぐ設定です。
echo 下の1行（または設定）を、使うエージェントに登録してください。
echo.
"%~dp0runtime\node\node.exe" "%~dp0scripts\kei-studio-mcp.mjs" --setup
echo.
pause
