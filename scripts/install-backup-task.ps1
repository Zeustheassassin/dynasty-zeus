# ============================================================
# Sets up the automatic weekly Supabase backup (site revamp R17; the user's
# O-7). Registers a Windows scheduled task, "DynastyZeus weekly backup", that
# runs scripts/backup-supabase.ps1 every Monday at 12:00 for the signed-in
# Windows account, and at the next log-on if the computer was off then
# (StartWhenAvailable). Hidden window, one hour at most.
#
# Run once (no admin needed):  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-backup-task.ps1
# Running it again replaces the task. To remove it:
#   Unregister-ScheduledTask -TaskName 'DynastyZeus weekly backup' -Confirm:$false
# To run it now:  Start-ScheduledTask -TaskName 'DynastyZeus weekly backup'
# ============================================================

$ErrorActionPreference = 'Stop'

$taskName = 'DynastyZeus weekly backup'
$script   = (Resolve-Path (Join-Path $PSScriptRoot 'backup-supabase.ps1')).Path

$action   = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`"" `
  -WorkingDirectory (Split-Path $script)
$trigger  = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At '12:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
  -Description 'Dumps the DynastyZeus Supabase public schema to Documents\DynastyZeus Backups and logs it for the app (scripts\backup-supabase.ps1).' `
  -Force | Out-Null

$task = Get-ScheduledTask -TaskName $taskName
$info = Get-ScheduledTaskInfo -TaskName $taskName
Write-Host "Registered '$taskName' ($($task.State)). Next run: $($info.NextRunTime)" -ForegroundColor Green
