@echo off
setlocal
cd /d "%~dp0"

rem MatTube - iniciar.bat
rem 1) Si hay una version compilada (dist\win-unpacked) la abre directo (arranque rapido).
if exist "dist\win-unpacked\MatTube.exe" (
  start "" "dist\win-unpacked\MatTube.exe"
  exit /b 0
)

rem 2) Si no, el portable mas reciente de dist\ (si hay varios, el de nombre mayor).
for /f "delims=" %%F in ('dir /b /o-n "dist\MatTube-*-portable.exe" 2^>nul') do (
  start "" "dist\%%F"
  exit /b 0
)

rem 3) Si no hay nada compilado, ejecuta desde el codigo fuente con Electron.
where npx >nul 2>nul
if %errorlevel%==0 (
  start "" cmd /c "npx electron ."
  exit /b 0
)

echo No se encontro una version compilada de MatTube ni Node.js/npm instalado.
echo Ejecuta "npm install" y "npm run dist" en esta carpeta, o instala Node.js.
pause
exit /b 1
