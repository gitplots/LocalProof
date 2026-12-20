# Makes LocalProof start quietly in the tray when you sign in to Windows.
# Run again any time to recreate the shortcut. To undo: run with -Remove.
param([switch]$Remove)
$root = Split-Path $PSScriptRoot -Parent
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'LocalProof.lnk'
if ($Remove) {
  Remove-Item $lnk -ErrorAction SilentlyContinue
  "LocalProof will no longer start at sign-in."
  return
}
$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($lnk)
$s.TargetPath = Join-Path $root 'node_modules\electron\dist\electron.exe'
$s.Arguments = '. --hidden'
$s.WorkingDirectory = $root
$s.IconLocation = (Join-Path $root 'renderer\icon.ico') + ',0'
$s.Description = 'LocalProof grammar checker (starts in the tray)'
$s.Save()
"Startup shortcut created: $lnk"
