@echo off
setlocal
start "POS Backend" /D "D:\SW\POS Showroom\backend" cmd /k ""C:\Program Files\nodejs\npm.cmd" run dev"
start "POS Frontend" /D "D:\SW\POS Showroom\frontend" cmd /k ""C:\Program Files\nodejs\npm.cmd" run dev"
timeout /t 8 >nul
start "" chrome "http://190.168.81.91:5190"
endlocal
