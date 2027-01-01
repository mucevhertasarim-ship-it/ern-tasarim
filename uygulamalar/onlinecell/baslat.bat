@echo off
chcp 65001 >nul
title OnlineCell / OzelCell Sunucusu
cd /d "%~dp0"

echo ========================================================
echo   OnlineCell / OzelCell baslatiliyor...
echo ========================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
    echo [HATA] Python bulunamadi. Lutfen Python kurulu oldugundan emin ol.
    pause
    exit /b 1
)

start /min cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8090"
python server.py

echo.
echo Sunucu durduruldu.
pause
