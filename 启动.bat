@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 引文工坊 - 开发预览

if not exist "node_modules" (
    echo [1/2] 首次运行，正在安装依赖，请稍候...
    call npm install --no-audit --no-fund
    if errorlevel 1 (
        echo.
        echo 依赖安装失败，请检查网络后重试。
        pause
        exit /b 1
    )
)

echo [2/2] 正在启动，浏览器会自动打开...
start "" cmd /c "timeout /t 3 >nul & start http://localhost:5273"
call npm run dev

echo.
echo 服务已停止。
pause
