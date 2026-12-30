@echo off
setlocal
if defined MAESTRO_NODE (
  set "ELECTRON_RUN_AS_NODE=1"
  "%MAESTRO_NODE%" "%~dp0enviar.js" %*
  exit /b %ERRORLEVEL%
)
node "%~dp0enviar.js" %*
exit /b %ERRORLEVEL%
