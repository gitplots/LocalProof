# Adds LocalProof shortcuts to the Desktop and the Start menu, with its own icon.
# Run again any time to recreate them. To undo: run with -Remove.
param([switch]$Remove)
$root = Split-Path $PSScriptRoot -Parent
$places = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'LocalProof.lnk'),
  (Join-Path ([Environment]::GetFolderPath('Programs')) 'LocalProof.lnk')
)
if ($Remove) {
  foreach ($lnk in $places) { Remove-Item $lnk -ErrorAction SilentlyContinue }
  "LocalProof shortcuts removed from the Desktop and Start menu."
  return
}
$shell = New-Object -ComObject WScript.Shell
foreach ($lnk in $places) {
  $s = $shell.CreateShortcut($lnk)
  $s.TargetPath = Join-Path $root 'node_modules\electron\dist\electron.exe'
  $s.Arguments = '.'
  $s.WorkingDirectory = $root
  $s.IconLocation = (Join-Path $root 'renderer\icon.ico') + ',0'
  $s.Description = 'LocalProof: offline grammar and spelling checker'
  $s.Save()
  "Shortcut created: $lnk"
}
