<#
.SYNOPSIS
  Verifies the newest backup dump by restoring it into a throwaway database (`imac_restore_test`).
.DESCRIPTION
  Restores the latest `./backups/imac-*.dump` into `imac_restore_test`, counts tables and sample
  row counts, prints the results, and drops `imac_restore_test`.
  Refuses to run against any database name other than `imac_restore_test`.
#>
[CmdletBinding()]
param(
  [string]$TargetDatabase = 'imac_restore_test'
)

$ErrorActionPreference = 'Stop'

# Hard safety guard: never touch `imac`, `imac_demo`, or anything other than `imac_restore_test`
if ($TargetDatabase -ne 'imac_restore_test' -or $TargetDatabase -eq 'imac' -or $TargetDatabase -eq 'imac_demo') {
  Write-Host "REFUSED: restore-test.ps1 may ONLY target 'imac_restore_test'. Received '$TargetDatabase'." -ForegroundColor Red
  exit 1
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackupDir = Join-Path $RepoRoot 'backups'
$ContainerName = 'imac-postgres'
$ContainerDumpPath = '/tmp/imac_restore_test.dump'

function Get-DbUser {
  $envLines = docker exec $ContainerName env 2>$null
  if ($LASTEXITCODE -eq 0 -and $envLines) {
    foreach ($line in $envLines) {
      if ($line -match '^POSTGRES_USER=(.+)$') {
        return $Matches[1].Trim()
      }
    }
  }

  $dotEnvPath = Join-Path $RepoRoot '.env'
  if (Test-Path $dotEnvPath) {
    foreach ($line in (Get-Content $dotEnvPath)) {
      if ($line -match '^\s*DATABASE_URL\s*=\s*"?([^"\s]+)"?') {
        try {
          $uri = [System.Uri]$Matches[1]
          if ($uri.UserInfo) {
            $userPart = ($uri.UserInfo -split ':', 2)[0]
            if ($userPart) { return $userPart }
          }
        } catch {
          # Ignore parse errors and fall through
        }
      }
    }
  }

  return 'postgres'
}

$dbCreated = $false
$dbUser = $null

try {
  $running = docker ps --filter "name=^/$ContainerName$" --format '{{.Names}}'
  if ($LASTEXITCODE -ne 0 -or ($running -notcontains $ContainerName)) {
    throw "Container '$ContainerName' is not running."
  }

  if (-not (Test-Path $BackupDir)) {
    throw "Backups directory not found at $BackupDir. Run backup-db.ps1 first."
  }

  $newestDump = Get-ChildItem -Path $BackupDir -Filter 'imac-*.dump' -File |
    Sort-Object -Property LastWriteTime -Descending |
    Select-Object -First 1

  if (-not $newestDump) {
    throw "No backup dumps found in $BackupDir matching 'imac-*.dump'."
  }

  $dbUser = Get-DbUser

  Write-Host "Testing restore of newest dump: $($newestDump.Name) -> $TargetDatabase"

  docker cp $newestDump.FullName "${ContainerName}:${ContainerDumpPath}"
  if ($LASTEXITCODE -ne 0) {
    throw "docker cp failed (exit code $LASTEXITCODE)."
  }

  docker exec $ContainerName psql -U $dbUser -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $TargetDatabase;"
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to drop pre-existing $TargetDatabase."
  }

  docker exec $ContainerName psql -U $dbUser -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $TargetDatabase;"
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to create throwaway database $TargetDatabase."
  }
  $dbCreated = $true

  docker exec $ContainerName pg_restore -U $dbUser -d $TargetDatabase --no-owner --no-acl $ContainerDumpPath
  if ($LASTEXITCODE -ne 0) {
    throw "pg_restore into $TargetDatabase failed (exit code $LASTEXITCODE)."
  }

  Write-Host ""
  Write-Host "=== Restore Verification Summary ($TargetDatabase) ==="
  $tableCount = docker exec $ContainerName psql -U $dbUser -d $TargetDatabase -t -A -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';"
  if ($LASTEXITCODE -ne 0) { throw "Failed to count tables." }
  Write-Host "Public tables: $tableCount"

  $sql = @'
SELECT 'User: ' || count(*) FROM "User"
UNION ALL
SELECT 'Project: ' || count(*) FROM "Project"
UNION ALL
SELECT 'Task: ' || count(*) FROM "Task"
UNION ALL
SELECT 'WorkLogDay: ' || count(*) FROM "WorkLogDay"
UNION ALL
SELECT 'AuditLog: ' || count(*) FROM "AuditLog";
'@
  $rowCounts = $sql | docker exec -i $ContainerName psql -U $dbUser -d $TargetDatabase -t -A -v ON_ERROR_STOP=1
  if ($LASTEXITCODE -ne 0) { throw "Failed to query sample row counts." }
  foreach ($line in $rowCounts) {
    Write-Host "  $line"
  }
  Write-Host "====================================================="

  exit 0
}
catch {
  Write-Host "Restore test failed: $_" -ForegroundColor Red
  exit 1
}
finally {
  if ($dbCreated -and $dbUser) {
    Write-Host "Dropping throwaway database '$TargetDatabase'..."
    docker exec $ContainerName psql -U $dbUser -d postgres -c "DROP DATABASE IF EXISTS $TargetDatabase;" 2>$null | Out-Null
  }
  docker exec $ContainerName rm -f $ContainerDumpPath 2>$null | Out-Null
}
