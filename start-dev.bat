@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ========================================================
echo   VoxVault — 纯离线本地音视频转写与音频工作站 (Windows 11)
echo ========================================================

where node >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo [错误] 未检测到 Node.js，请先安装 Node.js 20+ ^(https://nodejs.org/^)
    pause
    exit /b 1
)

if not exist "node_modules\" (
    echo [1/3] 首次运行，正在安装本地依赖与校验 TinyASR WASM 内核...
    call npm install
    if %ERRORLEVEL% neq 0 (
        echo [错误] 依赖安装失败。
        pause
        exit /b 1
    )
) else (
    call node scripts/setup-runtime.mjs
)

where ffmpeg >nul 2>nul
if %ERRORLEVEL% neq 0 (
    if not exist "resources\bin\ffmpeg.exe" (
        echo [提示] 系统 PATH 中未检测到全局 FFmpeg，客户端将尝试自动扫描 WinGet 目录。
        echo        若仍未安装，可运行: powershell -ExecutionPolicy Bypass -File scripts\setup-ffmpeg.ps1
    )
)

echo [启动] 正在启动 VoxVault 本地桌面工作站...
call npm run dev
endlocal
