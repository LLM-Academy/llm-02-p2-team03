@echo off
rem 7단계: 작업 스케줄러가 매주 부르는 파일. 이 파일이 있는 폴더 기준으로 움직여서 경로에 한글이 있어도 된다.
cd /d "%~dp0.."
if not exist out mkdir out
echo ===== %date% %time% >> out\weekly.log
node scripts\run_weekly.mjs >> out\weekly.log 2>&1
