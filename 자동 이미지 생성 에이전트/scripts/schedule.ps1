# 7단계: 매주 월요일 새벽 5시에 배너를 새로 만들도록 Windows 작업 스케줄러에 등록한다.
#   등록:  powershell -ExecutionPolicy Bypass -File scripts\schedule.ps1
#   지우기: powershell -ExecutionPolicy Bypass -File scripts\schedule.ps1 -Remove
#   월요일 05:00 부터 2시간마다 다시 시도(18시간 동안). 이미 만든 주는 건너뛴다.
#   지금 한 번 돌려 보기: Start-ScheduledTask -TaskName "서문시장 주간 배너"
# 컴퓨터가 꺼져 있었으면, 다음에 켰을 때 바로 한 번 돈다(StartWhenAvailable). 결과 기록: out\weekly.log
param([switch]$Remove)
$name = '서문시장 주간 배너'
if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  "지웠어요: $name"
  return
}
$cmd = Join-Path $PSScriptRoot 'weekly.cmd'
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$cmd`""
$trigger = New-ScheduledTaskTrigger -Daily -At 5:00am  # 3일 회차: 매일 깨어나 새 회차일 때만 만든다
# 제미나이 무료 양이 모자라 실패하면 2시간마다 다시 (월요일 하루, 이미 만든 주는 run_weekly 가 건너뜀)
$trigger.Repetition = (New-ScheduledTaskTrigger -Once -At 5:00am -RepetitionInterval (New-TimeSpan -Hours 2) -RepetitionDuration (New-TimeSpan -Hours 18)).Repetition
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description '큰장이음 메인 배너 7장을 매주 새로 만든다 (배너에이전트/scripts/run_weekly.mjs)' -Force | Out-Null
$t = Get-ScheduledTask -TaskName $name
"등록했어요: $name · 다음 실행: $((Get-ScheduledTaskInfo -TaskName $name).NextRunTime)"
