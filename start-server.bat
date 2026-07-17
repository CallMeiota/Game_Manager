@echo off
title Game Manager Server
cd /d "%~dp0"

echo Starting Game Manager server...
echo Admin: http://localhost:4177/admin
echo.
echo Keep this window open while the server is running.
echo Press Ctrl+C to stop.
echo.

call npm run dev:server

echo.
echo Server stopped.
pause
