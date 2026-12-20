# End-to-end hotkey test: Notepad -> Ctrl+Alt+G -> LocalProof fixes -> paste back -> read Notepad.
# Takes keyboard focus for about 20 seconds. Run from the project folder with LocalProof closed.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -Namespace W -Name U -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
'@
$root = Split-Path $PSScriptRoot -Parent
$log = Join-Path $PSScriptRoot 'autotest.log'
$txt = Join-Path $PSScriptRoot 'hotkey-sample.txt'
Remove-Item $log -ErrorAction SilentlyContinue
Set-Content -Path $txt -Value 'Thiss is a test of the hotkey.' -Encoding ascii -NoNewline
$savedClip = Get-Clipboard -Raw
$before = @(Get-Process notepad -ErrorAction SilentlyContinue | ForEach-Object Id)
$app = $null; $np = $null

function Get-NotepadText($proc) {
  $el = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
  foreach ($type in [System.Windows.Automation.ControlType]::Document, [System.Windows.Automation.ControlType]::Edit) {
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $type)
    $doc = $el.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if ($doc) { return $doc.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1) }
  }
  return '<could not read Notepad>'
}

try {
  # A picture plus text on the clipboard: both must still be there afterwards.
  $bmp = New-Object System.Drawing.Bitmap 8, 8
  $dobj = New-Object System.Windows.Forms.DataObject
  $dobj.SetText('CLIPBOARD-SENTINEL'); $dobj.SetImage($bmp)
  [System.Windows.Forms.Clipboard]::SetDataObject($dobj, $true)
  $ud = Join-Path $env:TEMP 'lp-hotkey-test-userdata'
  $env:LOCALPROOF_AUTOTEST = $log
  $app = Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList '.', "--user-data-dir=`"$ud`"" -WorkingDirectory $root -PassThru
  Start-Sleep -Seconds 6

  Start-Process notepad.exe -ArgumentList "`"$txt`""
  for ($i = 0; $i -lt 40 -and -not $np; $i++) {
    Start-Sleep -Milliseconds 300
    $np = Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*hotkey-sample*' } | Select-Object -First 1
  }
  if (-not $np) { throw 'Notepad window not found' }
  Start-Sleep -Milliseconds 800
  [void][W.U]::SetForegroundWindow($np.MainWindowHandle)
  Start-Sleep -Milliseconds 600
  "notepad is foreground: " + ([W.U]::GetForegroundWindow() -eq $np.MainWindowHandle)
  [System.Windows.Forms.SendKeys]::SendWait('^a')
  Start-Sleep -Milliseconds 400
  # real key events for Ctrl+Alt+G (0x11 Ctrl, 0x12 Alt, 0x47 G; flag 2 = key up)
  [W.U]::keybd_event(0x11,0,0,[UIntPtr]::Zero); [W.U]::keybd_event(0x12,0,0,[UIntPtr]::Zero); [W.U]::keybd_event(0x47,0,0,[UIntPtr]::Zero)
  Start-Sleep -Milliseconds 80
  [W.U]::keybd_event(0x47,0,2,[UIntPtr]::Zero); [W.U]::keybd_event(0x12,0,2,[UIntPtr]::Zero); [W.U]::keybd_event(0x11,0,2,[UIntPtr]::Zero)
  Start-Sleep -Seconds 16

  "--- app log"; if (Test-Path $log) { Get-Content $log } else { 'no log written (hotkey did not fire)' }
  $np.Refresh()
  "--- notepad text: " + (Get-NotepadText $np)
  "--- clipboard after: " + (Get-Clipboard -Raw)
  "--- clipboard still has the picture: " + [System.Windows.Forms.Clipboard]::ContainsImage()
  "--- kept out of clipboard history: " + ([System.Windows.Forms.Clipboard]::GetDataObject().GetFormats() -contains 'ExcludeClipboardContentFromMonitorProcessing')
}
finally {
  # close what this script started, restore the clipboard
  Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id } | Stop-Process -Force -ErrorAction SilentlyContinue
  if ($app) { Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue }
  # also any copy this test started that outlived its first process (it would keep holding the hotkey)
  Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*lp-hotkey-test-userdata*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($null -ne $savedClip) { Set-Clipboard -Value $savedClip }
  Remove-Item $txt -ErrorAction SilentlyContinue
  Remove-Item $ud -Recurse -Force -ErrorAction SilentlyContinue
}

