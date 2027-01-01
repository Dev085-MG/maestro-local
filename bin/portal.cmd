@echo off
setlocal
if not defined MAESTRO_NODE goto system_node
set "ELECTRON_RUN_AS_NODE=1"
"%MAESTRO_NODE%" "%~dp0portal.js" %*
exit /b %ERRORLEVEL%
:system_node
node "%~dp0portal.js" %*
exit /b %ERRORLEVEL%
