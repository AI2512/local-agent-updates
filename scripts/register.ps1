# register.ps1 — creates or replaces the "Nekuro" Start menu shortcut.
#
# The target, the working folder and the icon are all found from this
# script's own location, so it works from any current folder. -Remove deletes
# the shortcut and is not an error when there is none.

param(
  [string]$StartMenu = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs",
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'

$projectDir = Split-Path -Parent $PSScriptRoot
$programDir = Join-Path $projectDir 'dist\Local Agent'
$exe = Join-Path $programDir 'Nekuro.exe'
$icon = Join-Path $programDir 'resources\app\src\ui\assets\app.ico'
$lnkPath = Join-Path $StartMenu 'Nekuro.lnk'
# Its name up to version 1.0.0. Only a shortcut into this folder is ours to remove.
$oldLnkPath = Join-Path $StartMenu 'Local Agent.lnk'

$shell = New-Object -ComObject WScript.Shell

function Remove-OldShortcut {
  if ((Test-Path -LiteralPath $oldLnkPath) -and ($shell.CreateShortcut($oldLnkPath).TargetPath -like "$programDir\*")) {
    Remove-Item -LiteralPath $oldLnkPath -Force
    Write-Host "Old shortcut removed: $oldLnkPath"
  }
}

if ($Remove) {
  Remove-OldShortcut
  if (Test-Path -LiteralPath $lnkPath) {
    Remove-Item -LiteralPath $lnkPath -Force
    Write-Host "Shortcut removed: $lnkPath"
  }
  exit 0
}

if (-not (Test-Path -LiteralPath $exe)) {
  Write-Host 'Build the app first: npm run package'
  exit 1
}

$lnk = $shell.CreateShortcut($lnkPath)
$lnk.TargetPath = $exe
$lnk.WorkingDirectory = $programDir
$lnk.IconLocation = "$icon,0"
$lnk.Description = 'A coding agent that works only in folders you allow'
$lnk.Save()
Remove-OldShortcut
Write-Host "Shortcut created: $lnkPath"