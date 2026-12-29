# Chrome exposes the native link menu to Windows UI Automation. Only inspect
# top-level windows owned by the browser PID returned by this test's CDP session.
param([Parameter(Mandatory)][int]$BrowserId, [Parameter(Mandatory)][string]$Label)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$element = [System.Windows.Automation.AutomationElement]
$tree = [System.Windows.Automation.TreeScope]
$owner = [System.Windows.Automation.PropertyCondition]::new($element::ProcessIdProperty,$BrowserId)
$menuItem = [System.Windows.Automation.PropertyCondition]::new(
  $element::ControlTypeProperty,[System.Windows.Automation.ControlType]::MenuItem)
$deadline = [DateTime]::UtcNow.AddSeconds(6)
do {
  $windows = $element::RootElement.FindAll($tree::Children,$owner)
  foreach ($window in $windows) {
    $items = $window.FindAll($tree::Descendants,$menuItem)
    $matchesFound = @($items | Where-Object { $_.Current.Name -eq $Label })
    if ($matchesFound.Count -eq 1) {
      $target = $matchesFound[0]
      if ($target.Current.IsEnabled -and !$target.Current.IsOffscreen) {
        $target.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        exit 0
      }
    }
  }
  Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $deadline)
throw 'Foltide native link menu not found in isolated Chrome.'
