@echo off
setlocal
title MelCamu7
cd /d "%~dp0"

rem ---- Node.js ----
where node >nul 2>nul
if errorlevel 1 (
  echo [MelCamu7] No se encontro Node.js. Instala Node 22 o superior desde https://nodejs.org y vuelve a abrir este archivo.
  pause
  exit /b 1
)

rem ---- Dependencias (solo la primera vez) ----
if not exist "node_modules\electron\dist\electron.exe" (
  echo [MelCamu7] Instalando dependencias, puede tardar unos minutos...
  call npm install
  if errorlevel 1 goto :error
  call npm install-scripts approve electron >nul 2>nul
  node node_modules\electron\install.js
  if errorlevel 1 goto :error
)

rem ---- Navegador Camoufox (solo la primera vez) ----
if not exist "%LOCALAPPDATA%\camoufox\camoufox\Cache\browsers" (
  echo [MelCamu7] Descargando el navegador Camoufox, unos 200 MB...
  call npx camoufox-js fetch
  if errorlevel 1 goto :error
)

rem ---- Interfaz ----
echo [MelCamu7] Preparando la interfaz...
call npm run build -w @melcamu/desktop >nul
if errorlevel 1 goto :error

rem ---- Abrir la app ----
echo [MelCamu7] Abriendo MelCamu7. No cierres esta ventana mientras uses la app.
call npx electron "%~dp0apps\desktop"
if errorlevel 1 goto :error
exit /b 0

:error
echo.
echo [MelCamu7] Algo fallo. Revisa los mensajes de arriba.
pause
exit /b 1
