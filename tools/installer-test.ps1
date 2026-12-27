# Installs LocalProof from dist\ into a throwaway folder, checks it, self-tests it,
# uninstalls it, and puts your own LocalProof shortcuts back. Results go to tools\installer-test.log.
# Run it from a normal PowerShell window:  & .\tools\installer-test.ps1
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
$log = Join-Path $PSScriptRoot 'installer-test.log'
Set-Content $log '' -Encoding utf8
function Write-Result($msg) { Add-Content $log $msg -Encoding utf8; Write-Host $msg }

$setup = Get-ChildItem (Join-Path $root 'dist') -Filter 'LocalProof-Setup-*.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$installDir = Join-Path $env:TEMP 'lp-install-test'
$backup = Join-Path $env:TEMP 'lp-shortcut-backup'
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'LocalProof.lnk'
$startLnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'LocalProof.lnk'
$shell = New-Object -ComObject WScript.Shell

# 1. Back up your shortcuts
New-Item -ItemType Directory -Force $backup | Out-Null
foreach ($l in $desktopLnk, $startLnk) { if (Test-Path $l) { Copy-Item $l (Join-Path $backup ((Split-Path $l -Parent | Split-Path -Leaf) + '-LocalProof.lnk')) -Force } }
Write-Result "BACKUP $((Get-ChildItem $backup).Name -join ', ')"

# 2. Install quietly into the throwaway folder
if (Test-Path $installDir) { Remove-Item -Recurse -Force $installDir }
$p = Start-Process $setup.FullName -ArgumentList '/S', "/D=$installDir" -Wait -PassThru
Write-Result "INSTALL exit $($p.ExitCode)"
$exe = Join-Path $installDir 'LocalProof.exe'
Write-Result "INSTALL exe present $(Test-Path $exe)"
foreach ($l in $desktopLnk, $startLnk) { if (Test-Path $l) { Write-Result "INSTALL shortcut $l -> $($shell.CreateShortcut($l).TargetPath)" } else { Write-Result "INSTALL shortcut MISSING $l" } }
$key = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -like 'LocalProof*' } | Select-Object -First 1
if ($key) { $k = Get-ItemProperty $key.PSPath; Write-Result "INSTALL Apps list entry: $($k.DisplayName) $($k.DisplayVersion)" } else { Write-Result 'INSTALL Apps list entry MISSING' }

# 3. Self-test the installed copy (own settings folder, so it does not clash with your running LocalProof)
$ud = Join-Path $env:TEMP 'lp-install-test-userdata'
$out = Join-Path $env:TEMP 'lp-install-test-out.txt'
$p = Start-Process $exe -ArgumentList '--selftest', '--deep', '--extra', '--login-live', "--user-data-dir=$ud" -Wait -PassThru -RedirectStandardOutput $out
Write-Result "SELFTEST exit $($p.ExitCode)"
Get-Content $out | Where-Object { $_ -like 'SELFTEST*' } | ForEach-Object { Write-Result $_ }

# 4. Uninstall
$uninst = Join-Path $installDir 'Uninstall LocalProof.exe'
$p = Start-Process $uninst -ArgumentList '/S', "_?=$installDir" -Wait -PassThru
Write-Result "UNINSTALL exit $($p.ExitCode)"
Start-Sleep 3
Write-Result "UNINSTALL program removed $(-not (Test-Path $exe))"
$left = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -like 'LocalProof*' }
Write-Result "UNINSTALL Apps list entry removed $(-not $left)"
Write-Result "UNINSTALL desktop shortcut removed $(-not (Test-Path $desktopLnk))"

# 5. Put your shortcuts back and tidy up
$bd = Join-Path $backup 'Desktop-LocalProof.lnk'; if (Test-Path $bd) { Copy-Item $bd $desktopLnk -Force }
$bs = Join-Path $backup 'Programs-LocalProof.lnk'; if (Test-Path $bs) { Copy-Item $bs $startLnk -Force }
foreach ($l in $desktopLnk, $startLnk) { if (Test-Path $l) { Write-Result "RESTORED $l -> $($shell.CreateShortcut($l).TargetPath)" } }
Remove-Item -Recurse -Force $installDir, $ud -ErrorAction SilentlyContinue
Write-Result 'DONE'
