<#
.SYNOPSIS
  Encrypted scheduled backup runner for MediNexora (wraps existing backup-db.mjs,
  backup-files.mjs, and restore-backup.mjs dry-run verification).

.DESCRIPTION
  - Zero new backup format or duplicate engine.
  - Requires BACKUP_DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
    and BACKUP_ENCRYPTION_KEY (16+ chars) in the process environment.
  - Never writes secrets or plaintext medical records to disk or logs.
  - Optionally copies encrypted (.enc) backup files ONLY to BACKUP_OFFSITE_DIR
    (for example a separate encrypted sync folder outside the Git repository).
  - Prunes local/offsite encrypted snapshots older than RetentionDays (default: 14).
  - Writes a non-PHI status line to backups/backup-status.log (gitignored).
#>
[CmdletBinding()]
param(
  [int]$RetentionDays = 14,
  [switch]$SkipFiles,
  [switch]$PruneOnly
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$BackupsDir = Join-Path $RepoRoot 'backups'
$StatusLog = Join-Path $BackupsDir 'backup-status.log'
New-Item -ItemType Directory -Path $BackupsDir -Force | Out-Null

function Write-Status([string]$Message) {
  $ts = (Get-Date).ToUniversalTime().ToString('o')
  $line = "[$ts] $Message"
  Add-Content -Path $StatusLog -Value $line -Encoding UTF8
  Write-Output $line
}

function Ensure-BackupEnv {
  if (-not $env:BACKUP_DATABASE_URL -or -not $env:BACKUP_ENCRYPTION_KEY -or $env:BACKUP_ENCRYPTION_KEY.Length -lt 16) {
    Write-Status 'ABORTED: BACKUP_DATABASE_URL and BACKUP_ENCRYPTION_KEY (16+ chars) must be set in environment.'
    exit 1
  }
  if (-not $env:BACKUP_DB_CA_FILE) {
    Write-Status 'WARNING: BACKUP_DB_CA_FILE is not set. The database connection will be encrypted, but the server certificate will not be verified.'
  }
}

function Prune-MediNexoraBackups {
  param(
    [Parameter(Mandatory = $true)][string]$DirectoryPath,
    [Parameter(Mandatory = $true)][int]$KeepDays
  )
  if (-not $DirectoryPath -or -not (Test-Path -LiteralPath $DirectoryPath)) {
    return @{ deletedFiles = 0; deletedDirs = 0; keptNewest = @() }
  }

  # Strict exact MediNexora filename/folder patterns — NEVER touch unrelated files!
  $dbPattern = '^medinexora-db-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json\.enc$'
  $manifestPattern = '^files-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.manifest\.json\.enc$'
  $filesDirPattern = '^files-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$'

  $cutoff = (Get-Date).AddDays(-$KeepDays)
  $deletedFiles = 0
  $deletedDirs = 0
  $keptNewest = @()

  # Always preserve the single newest valid DB snapshot (even if older than KeepDays)
  $dbFiles = @(Get-ChildItem -LiteralPath $DirectoryPath -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match $dbPattern } |
    Sort-Object Name -Descending)
  $newestDbName = if ($dbFiles.Count -gt 0) { $dbFiles[0].Name } else { $null }
  if ($newestDbName) { $keptNewest += $newestDbName }

  foreach ($f in $dbFiles) {
    if ($f.Name -eq $newestDbName) { continue }
    if ($f.LastWriteTime -lt $cutoff) {
      Remove-Item -LiteralPath $f.FullName -Force -ErrorAction Stop
      $deletedFiles += 1
    }
  }

  # Always preserve the single newest valid file manifest AND its matching directory
  $manifestFiles = @(Get-ChildItem -LiteralPath $DirectoryPath -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match $manifestPattern } |
    Sort-Object Name -Descending)
  $newestManifestName = if ($manifestFiles.Count -gt 0) { $manifestFiles[0].Name } else { $null }
  $newestFilesDirName = if ($newestManifestName) {
    $newestManifestName -replace '\.manifest\.json\.enc$', ''
  } else {
    $null
  }
  if ($newestManifestName) { $keptNewest += $newestManifestName }

  foreach ($f in $manifestFiles) {
    if ($f.Name -eq $newestManifestName) { continue }
    if ($f.LastWriteTime -lt $cutoff) {
      Remove-Item -LiteralPath $f.FullName -Force -ErrorAction Stop
      $deletedFiles += 1
    }
  }

  $backupDirs = @(Get-ChildItem -LiteralPath $DirectoryPath -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match $filesDirPattern } |
    Sort-Object Name -Descending)
  if (-not $newestFilesDirName -and $backupDirs.Count -gt 0) {
    $newestFilesDirName = $backupDirs[0].Name
  }
  if ($newestFilesDirName) { $keptNewest += $newestFilesDirName }

  foreach ($d in $backupDirs) {
    if ($d.Name -eq $newestFilesDirName) { continue }
    if ($d.LastWriteTime -lt $cutoff) {
      Remove-Item -LiteralPath $d.FullName -Recurse -Force -ErrorAction Stop
      $deletedDirs += 1
    }
  }

  return @{ deletedFiles = $deletedFiles; deletedDirs = $deletedDirs; keptNewest = $keptNewest }
}

if ($PruneOnly) {
  $pruneTargets = @()
  if ($env:BACKUP_PRUNE_DIR) { $pruneTargets += $env:BACKUP_PRUNE_DIR }
  else {
    $pruneTargets += $BackupsDir
    if ($env:BACKUP_OFFSITE_DIR) { $pruneTargets += $env:BACKUP_OFFSITE_DIR }
  }
  foreach ($t in $pruneTargets) {
    $res = Prune-MediNexoraBackups -DirectoryPath $t -KeepDays $RetentionDays
    Write-Output "PRUNE_RESULT dir=$t deletedFiles=$($res.deletedFiles) deletedDirs=$($res.deletedDirs) kept=$($res.keptNewest -join ',')"
  }
  exit 0
}

Ensure-BackupEnv
Push-Location $RepoRoot
try {
  Write-Status 'Starting encrypted database backup.'
  & npm.cmd run backup:db
  if ($LASTEXITCODE -ne 0) {
    Write-Status 'FAILED: backup:db exited non-zero.'
    exit $LASTEXITCODE
  }

  $latestDb = Get-ChildItem -Path $BackupsDir -Filter 'medinexora-db-*.json.enc' |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if (-not $latestDb) {
    Write-Status 'FAILED: No encrypted DB backup file found after backup:db.'
    exit 1
  }

  Write-Status "Verifying DB backup integrity (dry-run): $($latestDb.Name)"
  & node scripts/restore-backup.mjs --file $latestDb.FullName
  if ($LASTEXITCODE -ne 0) {
    Write-Status "FAILED: DB backup dry-run verification failed for $($latestDb.Name)."
    exit $LASTEXITCODE
  }

  # Copy the verified database backup off this machine first, so one missing
  # document in the file backup below can never block it.
  if ($env:BACKUP_OFFSITE_DIR) {
    if (-not (Test-Path -LiteralPath $env:BACKUP_OFFSITE_DIR)) {
      New-Item -ItemType Directory -Path $env:BACKUP_OFFSITE_DIR -Force | Out-Null
    }
    Copy-Item -LiteralPath $latestDb.FullName -Destination (Join-Path $env:BACKUP_OFFSITE_DIR $latestDb.Name) -Force
    Write-Status 'Off-machine encrypted database copy completed.'
  }

  $latestManifest = $null
  $latestFilesDir = $null
  if (-not $SkipFiles) {
    if (-not $env:NEXT_PUBLIC_SUPABASE_URL -or -not $env:SUPABASE_SERVICE_ROLE_KEY) {
      Write-Status 'ABORTED: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY required unless -SkipFiles is set.'
      exit 1
    }
    Write-Status 'Starting encrypted file backup.'
    & npm.cmd run backup:files
    if ($LASTEXITCODE -ne 0) {
      Write-Status 'FAILED: backup:files exited non-zero.'
      exit $LASTEXITCODE
    }

    $latestManifest = Get-ChildItem -Path $BackupsDir -Filter 'files-*.manifest.json.enc' |
      Sort-Object LastWriteTime -Descending |
      Select-Object -First 1
    if (-not $latestManifest) {
      Write-Status 'FAILED: No encrypted file manifest found after backup:files.'
      exit 1
    }
    $stampDirName = $latestManifest.Name -replace '\.manifest\.json\.enc$', ''
    $latestFilesDir = Join-Path $BackupsDir $stampDirName

    Write-Status "Verifying file backup integrity (dry-run): $($latestManifest.Name)"
    & node scripts/restore-backup.mjs --manifest $latestManifest.FullName --files-dir $latestFilesDir
    if ($LASTEXITCODE -ne 0) {
      Write-Status "FAILED: File backup dry-run verification failed for $($latestManifest.Name)."
      exit $LASTEXITCODE
    }
  }

  # Optional off-machine encrypted copy (only .enc files — never logs or plaintext)
  if ($env:BACKUP_OFFSITE_DIR) {
    $copiedFiles = 0
    if ($latestManifest -and $latestFilesDir -and (Test-Path -LiteralPath $latestFilesDir)) {
      Copy-Item -LiteralPath $latestManifest.FullName -Destination (Join-Path $env:BACKUP_OFFSITE_DIR $latestManifest.Name) -Force
      $offsiteFilesDir = Join-Path $env:BACKUP_OFFSITE_DIR (Split-Path $latestFilesDir -Leaf)
      if (-not (Test-Path -LiteralPath $offsiteFilesDir)) {
        New-Item -ItemType Directory -Path $offsiteFilesDir -Force | Out-Null
      }
      $encFiles = @(Get-ChildItem -LiteralPath $latestFilesDir -File -ErrorAction Stop |
        Where-Object { $_.Extension -eq '.enc' })
      foreach ($encFile in $encFiles) {
        Copy-Item -LiteralPath $encFile.FullName -Destination (Join-Path $offsiteFilesDir $encFile.Name) -Force
        $copiedFiles += 1
      }
    }
    if ($copiedFiles -gt 0) {
      Write-Status "Off-machine encrypted copy completed ($copiedFiles document file(s))."
    } elseif ($SkipFiles) {
      Write-Status 'Off-machine document file copy skipped (-SkipFiles); no document files were copied.'
    } else {
      Write-Status 'Off-machine document file copy: no encrypted document files were copied.'
    }
  }

  # Safe exact-pattern retention pruning (never touches unrelated files; preserves newest valid backup)
  foreach ($dirToPrune in @($BackupsDir, $env:BACKUP_OFFSITE_DIR)) {
    if (-not $dirToPrune -or -not (Test-Path -LiteralPath $dirToPrune)) { continue }
    $pruned = Prune-MediNexoraBackups -DirectoryPath $dirToPrune -KeepDays $RetentionDays
    Write-Status "Pruned $dirToPrune (deletedFiles=$($pruned.deletedFiles), deletedDirs=$($pruned.deletedDirs))."
  }

  Write-Status "SUCCEEDED: Backup, dry-run integrity check, and ${RetentionDays}-day retention complete."
} finally {
  Pop-Location
}
