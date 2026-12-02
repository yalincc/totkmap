@echo off
cd /d "%~dp0"
go build -o totknavi-core.exe .
if errorlevel 1 exit /b 1
echo Built totknavi-core.exe OK
