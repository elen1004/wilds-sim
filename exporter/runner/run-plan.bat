@echo off
rem 같은 폴더의 plan.json 을 실행한다. 더블클릭 뒤 5초 안에 게임 창을 앞에 띄우면 된다. 멈추려면 Pause 키.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0wilds-run.ps1" -Plan "%~dp0plan.json" -Delay 5
pause