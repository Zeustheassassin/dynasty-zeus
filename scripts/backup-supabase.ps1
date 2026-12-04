# ============================================================
# Weekly Supabase backup
# ============================================================
# Reads SUPABASE_DB_URL from .env.local, runs pg_dump against the
# public schema, writes a timestamped .sql file to the backup dir.
#
# Usage:
#   Runs on its own every Monday at noon (Windows task "DynastyZeus weekly
#   backup", set up by scripts/install-backup-task.ps1; site revamp R17), or
#   at the next log-on when the computer was off. By hand: double-click
#   backup-supabase.bat.
#
# Once the dump has finished it logs itself in public.backup_runs
# (migration 130) through psql, so Settings & Upkeep -> Upkeep shows the last
# backup. If that table isn't there yet the backup still counts; the log line
# just says it couldn't report. Every run also appends one line to
# backup-log.txt in the backup folder.
#
# To restore (manual): psql "<SUPABASE_DB_URL>" -f dz-YYYY-MM-DD-HHmm.sql
# ============================================================

$ErrorActionPreference = 'Stop'

$pgDump  = 'C:\Program Files\PostgreSQL\18\bin\pg_dump.exe'
$psql    = Join-Path (Split-Path $pgDump) 'psql.exe'
$envFile = Join-Path $PSScriptRoot '..\.env.local'
$outDir  = 'C:\Users\bstefely.NPCSEALANTS\Documents\DynastyZeus Backups'

# A run that fails says so in backup-log.txt too (the scheduled task has no window to read).
trap {
  try {
    if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
    Add-Content -Path (Join-Path $outDir 'backup-log.txt') -Value ("{0}  FAILED  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $_.Exception.Message)
  } catch {}
  break
}

if (-not (Test-Path $pgDump)) {
  throw "pg_dump not found at $pgDump. Update `$pgDump in this script if PostgreSQL is installed elsewhere."
}
if (-not (Test-Path $envFile)) {
  throw ".env.local not found at $envFile"
}

# Parse SUPABASE_DB_URL out of .env.local
$dbUrl = $null
foreach ($raw in Get-Content $envFile) {
  $line = $raw.Trim()
  if (-not $line -or $line.StartsWith('#')) { continue }
  if ($line -match '^SUPABASE_DB_URL\s*=\s*(.+)$') {
    $val = $matches[1].Trim()
    if ($val.StartsWith('"') -and $val.EndsWith('"')) {
      $val = $val.Substring(1, $val.Length - 2)
    } elseif ($val.StartsWith("'") -and $val.EndsWith("'")) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    $dbUrl = $val
    break
  }
}
if (-not $dbUrl) {
  throw "SUPABASE_DB_URL not found in $envFile. Add a line like:`n  SUPABASE_DB_URL=postgresql://postgres.PROJECT_REF:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres"
}

if (-not (Test-Path $outDir)) {
  New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}

$stamp   = Get-Date -Format 'yyyy-MM-dd-HHmm'
$outFile = Join-Path $outDir "dz-$stamp.sql"

Write-Host ""
Write-Host "Dumping public schema..." -ForegroundColor Cyan
Write-Host "  -> $outFile"
Write-Host ""

& $pgDump $dbUrl --schema=public --no-owner --no-privileges --file=$outFile
if ($LASTEXITCODE -ne 0) {
  throw "pg_dump failed with exit code $LASTEXITCODE"
}

$sizeBytes = (Get-Item $outFile).Length
$sizeMb = [math]::Round($sizeBytes / 1MB, 2)
Write-Host ""
Write-Host "Backup complete: $outFile ($sizeMb MB)" -ForegroundColor Green

# Report it to the app (Settings & Upkeep -> Upkeep). A failure here never fails the backup.
$logFile  = Join-Path $outDir 'backup-log.txt'
$fileName = Split-Path $outFile -Leaf
$hostName = ($env:COMPUTERNAME -replace "'", "''")
$reported = 'not reported (psql not found)'
if (Test-Path $psql) {
  $sql = "insert into public.backup_runs (file_name, size_bytes, host) values ('$fileName', $sizeBytes, '$hostName');"
  $ErrorActionPreference = 'Continue'
  & $psql $dbUrl -v ON_ERROR_STOP=1 -q -X -c $sql 2>&1 | Out-Null
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  $reported = if ($code -eq 0) { 'reported to the app' } else { "not reported (psql exit ${code}: is migration 130 applied?)" }
}
Write-Host "  $reported"
Write-Host ""
Add-Content -Path $logFile -Value ("{0}  ok  {1}  {2} MB  {3}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $fileName, $sizeMb, $reported)
