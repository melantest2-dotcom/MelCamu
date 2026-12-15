@echo off
setlocal
title MelCamu7 Cloud (servidor local)
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [MelCamu7 Cloud] No se encontro Node.js. Instala Node 22 o superior desde https://nodejs.org.
  pause
  exit /b 1
)

if not exist "node_modules\fastify" (
  echo [MelCamu7 Cloud] Instalando dependencias...
  call npm install
  if errorlevel 1 goto :error
)

echo [MelCamu7 Cloud] Servidor en http://127.0.0.1:8787
echo [MelCamu7 Cloud] En la app, entra a "Equipo y nube" y usa esa direccion.
echo [MelCamu7 Cloud] Los datos se guardan en packages\server\.data. Cierra esta ventana para detenerlo.
cd /d "%~dp0packages\server"
node src\index.js
if errorlevel 1 goto :error
exit /b 0

:error
echo.
echo [MelCamu7 Cloud] Algo fallo. Si el puerto 8787 esta ocupado, cierra la otra ventana del servidor.
pause
exit /b 1
