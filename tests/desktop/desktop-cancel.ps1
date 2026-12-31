# Invoke only the cancel button of the isolated WinForms process started by the test.
param([Parameter(Mandatory)][int]$DesktopId,[Parameter(Mandatory)][string]$CancelText,[switch]$InspectOnly)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$element = [System.Windows.Automation.AutomationElement]
$tree = [System.Windows.Automation.TreeScope]
$owner = [System.Windows.Automation.PropertyCondition]::new($element::ProcessIdProperty,$DesktopId)
$button = [System.Windows.Automation.PropertyCondition]::new($element::ControlTypeProperty,[System.Windows.Automation.ControlType]::Button)
$deadline = [DateTime]::UtcNow.AddSeconds(15)
$activated = $false
do {
    foreach ($dialog in $element::RootElement.FindAll($tree::Children,$owner)) {
        if ($dialog.Current.Name -ne 'Foltide' -or $dialog.Current.IsOffscreen) { continue }
        $matchesFound = @($dialog.FindAll($tree::Descendants,$button) | Where-Object { $_.Current.Name -eq $CancelText })
        if ($matchesFound.Count -ne 1) { continue }
        $cancel = $matchesFound[0]
        if (!$cancel.Current.IsEnabled -or $cancel.Current.IsOffscreen) { continue }
        $safe = $cancel.Current.HasKeyboardFocus
        # The isolated menu is invoked without a real tray click. Activate only
        # its dialog if another process owns the keyboard, never the button.
        if (!$safe -and !$activated -and $element::FocusedElement.Current.ProcessId -ne $DesktopId) {
            $activated = $true
            try { $dialog.SetFocus() } catch [System.InvalidOperationException] { }
            continue
        }
        if (!$safe -and [DateTime]::UtcNow.AddSeconds(12) -lt $deadline) { continue }
        if (!$InspectOnly -or !$safe) { $cancel.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
        if (!$safe) { throw 'The default focus was not on Cancel.' }
        exit 0
    }
    Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $deadline)
throw 'Isolated exit dialog was not found.'
