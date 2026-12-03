@echo off
chcp 65001 >nul
setlocal

echo ========================================
echo   EasyIdea Windows Build Script
echo ========================================
echo.

:: 设置环境变量
set npm_config_build_from_source=false
set NODE_ENV=production

:: 检查参数
set ARCH=%1
if "%ARCH%"=="" set ARCH=x64

echo [1/2] Building application...
call pnpm electron-vite build
if %ERRORLEVEL% neq 0 (
    echo Build failed!
    exit /b %ERRORLEVEL%
)

echo.
echo [2/2] Packaging for Windows %ARCH%...

if "%ARCH%"=="all" (
    call pnpm electron-builder --win --x64 --arm64 -c.npmRebuild=false -c.win.icon=build/icons/256x256.png
) else if "%ARCH%"=="arm64" (
    call pnpm electron-builder --win --arm64 -c.npmRebuild=false -c.win.icon=build/icons/256x256.png
) else (
    call pnpm electron-builder --win --x64 -c.npmRebuild=false -c.win.icon=build/icons/256x256.png
)

if %ERRORLEVEL% neq 0 (
    echo Packaging failed!
    exit /b %ERRORLEVEL%
)

echo.
echo ========================================
echo   Build completed successfully!
echo   Output: dist\
echo ========================================
echo.
dir /b dist\*.exe 2>nul

endlocal
