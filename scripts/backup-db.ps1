<#
.SYNOPSIS
  Creates a custom-format PostgreSQL backup of the `imac` database from the `imac-postgres` container.
.DESCRIPTION
  Runs `pg_dump -Fc` inside the container, copies the binary dump out via `docker cp`
  (avoiding PowerShell `>` redirection), verifies the file is non-empty and passes `pg_restore --list`,
  and retains only the newest 14 dumps in `./backups`.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackupDir = Join-Path $RepoRoot 'backups'
$ContainerName = 'imac-postgres'
$DatabaseName = 'imac'
$KeepCount = 14

function Get-DbUser {
  # 1. Check container POSTGRES_USER without printing any secrets
  $envLines = docker exec $ContainerName env 2>$null
  if ($LASTEXITCODE -eq 0 -and $envLines) {
    foreach ($line in $envLines) {
      if ($line -match '^POSTGRES_USER=(.+)$') {
        return $Matches[1].Trim()
      }
    }
  }

  # 2. Fallback: parse username from root .env DATABASE_URL without printing it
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

$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dumpFileName = "imac-$timestamp.dump"
$containerDumpPath = "/tmp/$dumpFileName"
$containerVerifyPath = "/tmp/verify-$dumpFileName"
$localDumpPath = Join-Path $BackupDir $dumpFileName

try {
  $running = docker ps --filter "name=^/$ContainerName$" --format '{{.Names}}'
  if ($LASTEXITCODE -ne 0 -or ($running -notcontains $ContainerName)) {
    throw "Container '$ContainerName' is not running."
  }

  $dbUser = Get-DbUser

  if (-not (Test-Path $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir | Out-Null
  }

  Write-Host "Creating custom-format dump of database '$DatabaseName' inside '$ContainerName'..."
  docker exec $ContainerName pg_dump -U $dbUser -d $DatabaseName -Fc -f $containerDumpPath
  if ($LASTEXITCODE -ne 0) {
    throw "pg_dump failed inside container '$ContainerName' (exit code $LASTEXITCODE)."
  }

  Write-Host "Copying dump to $localDumpPath..."
  docker cp "${ContainerName}:${containerDumpPath}" $localDumpPath
  if ($LASTEXITCODE -ne 0) {
    throw "docker cp failed (exit code $LASTEXITCODE)."
  }

  docker exec $ContainerName rm -f $containerDumpPath | Out-Null

  if (-not (Test-Path $localDumpPath)) {
    throw "Backup file was not created at $localDumpPath."
  }

  $fileInfo = Get-Item $localDumpPath
  if ($fileInfo.Length -le 0) {
    throw "Backup file $localDumpPath is empty (0 bytes)."
  }

  Write-Host "Verifying archive integrity with pg_restore --list..."
  docker cp $localDumpPath "${ContainerName}:${containerVerifyPath}"
  if ($LASTEXITCODE -ne 0) {
    throw "docker cp for verification failed (exit code $LASTEXITCODE)."
  }

  docker exec $ContainerName pg_restore --list $containerVerifyPath > $null
  $verifyExit = $LASTEXITCODE
  docker exec $ContainerName rm -f $containerVerifyPath | Out-Null
  if ($verifyExit -ne 0) {
    throw "pg_restore --list failed on $localDumpPath (exit code $verifyExit)."
  }

  # Retention: keep the newest 14 dumps, delete older ones
  $allDumps = Get-ChildItem -Path $BackupDir -Filter 'imac-*.dump' -File |
    Sort-Object -Property LastWriteTime -Descending
  if ($allDumps.Count -gt $KeepCount) {
    $toDelete = $allDumps | Select-Object -Skip $KeepCount
    foreach ($old in $toDelete) {
      Write-Host "Removing old backup: $($old.Name)"
      Remove-Item -Path $old.FullName -Force
    }
  }

  # Back up the whole uploads volume/directory (attachments + employee photos)
  $dockerUploadsVol = docker volume ls --format '{{.Name}}' | Where-Object { $_ -in @('imac-system_uploads', 'uploads') } | Select-Object -First 1
  if ($dockerUploadsVol) {
    $uploadsArchiveName = "uploads-$timestamp.tar.gz"
    $uploadsArchivePath = Join-Path $BackupDir $uploadsArchiveName
    Write-Host "Backing up Docker volume '$dockerUploadsVol' to $uploadsArchivePath..."
    docker run --rm -v "${dockerUploadsVol}:/data:ro" -v "${BackupDir}:/backup" alpine tar czf "/backup/$uploadsArchiveName" -C /data .
    if ($LASTEXITCODE -ne 0) {
      throw "Uploads volume backup failed (exit code $LASTEXITCODE)."
    }
  } else {
    $localUploadsDir = Join-Path $RepoRoot 'uploads'
    if (Test-Path $localUploadsDir) {
      $uploadsZipPath = Join-Path $BackupDir "uploads-$timestamp.zip"
      Write-Host "Backing up local uploads directory '$localUploadsDir' to $uploadsZipPath..."
      Compress-Archive -Path (Join-Path $localUploadsDir '*') -DestinationPath $uploadsZipPath -Force
    } else {
      Write-Host "No Docker uploads volume or local uploads directory found; skipping uploads backup."
    }
  }

  $allUploads = Get-ChildItem -Path $BackupDir -Filter 'uploads-*' -File |
    Sort-Object -Property LastWriteTime -Descending
  if ($allUploads.Count -gt $KeepCount) {
    $toDeleteUploads = $allUploads | Select-Object -Skip $KeepCount
    foreach ($oldUpload in $toDeleteUploads) {
      Write-Host "Removing old uploads backup: $($oldUpload.Name)"
      Remove-Item -Path $oldUpload.FullName -Force
    }
  }

  Write-Host "Backup succeeded: $localDumpPath ($($fileInfo.Length) bytes)"
  exit 0
}
catch {
  Write-Host "Backup failed: $_" -ForegroundColor Red
  if (Test-Path $localDumpPath) {
    Remove-Item -Path $localDumpPath -Force -ErrorAction SilentlyContinue
  }
  docker exec $ContainerName rm -f $containerDumpPath $containerVerifyPath 2>$null | Out-Null
  exit 1
}
