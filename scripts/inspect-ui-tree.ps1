param(
    [string]$WindowTitle = "",
    [int]$MaxDepth = 3
)

try {
    Add-Type -AssemblyName UIAutomationClient -ErrorAction Stop
    Add-Type -AssemblyName UIAutomationTypes -ErrorAction Stop
} catch {
    Write-Output "Error: Windows UIAutomationClient assembly could not be loaded: $($_.Exception.Message)"
    exit 1
}

$root = [System.Windows.Automation.AutomationElement]::RootElement
if ($null -eq $root) {
    Write-Output "Error: AutomationElement.RootElement is unavailable."
    exit 1
}

$winCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window
)
$windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)
$out = New-Object System.Collections.Generic.List[string]

if ([string]::IsNullOrEmpty($WindowTitle)) {
    $out.Add("=== Open Windows Desktop Applications (Live UIAutomation) ===")
    $count = 0
    foreach ($w in $windows) {
        try {
            $wName = [string]$w.Current.Name
            $wCls  = [string]$w.Current.ClassName
            $pidVal = [int]$w.Current.ProcessId
            if ([string]::IsNullOrWhiteSpace($wName)) { continue }
            $procName = "unknown.exe"
            try {
                $pObj = [System.Diagnostics.Process]::GetProcessById($pidVal)
                if ($pObj -and $pObj.ProcessName) { $procName = "$($pObj.ProcessName).exe" }
            } catch {}
            $count++
            $out.Add(("  [{0}] Title: '{1}' | App: {2} | Class: {3}" -f $count, $wName, $procName, $wCls))
            $out.Add(("      UiPath Window Selector: <wnd app='{0}' cls='{1}' title='{2}' />" -f $procName, $wCls, $wName))
        } catch {}
    }
    if ($count -eq 0) { $out.Add("  (No visible top-level desktop windows found)") }
    $out.Add("Tip: Call inspect_ui_tree with window_title='*PartOfTitle*' and max_depth=3 to inspect controls inside a window.")
    Write-Output ($out -join "`n")
    exit 0
}

$pattern = "^" + ([regex]::Escape($WindowTitle) -replace "\\\*", ".*" -replace "\\\?", ".") + "$"
$matchedWin = $null
foreach ($w in $windows) {
    try {
        $wName = [string]$w.Current.Name
        if (-not [string]::IsNullOrEmpty($wName) -and ($wName -match "(?i)$pattern" -or $wName.IndexOf($WindowTitle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0)) {
            $matchedWin = $w
            break
        }
    } catch {}
}

if ($null -eq $matchedWin) {
    Write-Output "No open desktop window matched title '$WindowTitle'. Call inspect_ui_tree with window_title='' to list all open windows."
    exit 0
}

$wTitle = [string]$matchedWin.Current.Name
$wClass = [string]$matchedWin.Current.ClassName
$wPid   = [int]$matchedWin.Current.ProcessId
$appExe = "app.exe"
try {
    $pObj = [System.Diagnostics.Process]::GetProcessById($wPid)
    if ($pObj -and $pObj.ProcessName) { $appExe = "$($pObj.ProcessName).exe" }
} catch {}

$out.Add("=== Desktop UI Control Tree for '$wTitle' ($appExe) ===")
$out.Add("TargetApp Selector: <wnd app='$appExe' cls='$wClass' title='$wTitle' />")
$out.Add("Controls:")

$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$script:nodeCount = 0
$maxNodes = 120

function Walk-UiElement {
    param($Element, [int]$Depth)
    if ($null -eq $Element -or $Depth -gt $MaxDepth -or $script:nodeCount -ge $maxNodes) { return }
    $child = $null
    try { $child = $walker.GetFirstChild($Element) } catch {}
    while ($null -ne $child -and $script:nodeCount -lt $maxNodes) {
        try {
            $cName = [string]$child.Current.Name
            $cId   = [string]$child.Current.AutomationId
            $cCls  = [string]$child.Current.ClassName
            $cType = [string]$child.Current.ControlType.ProgrammaticName -replace "^ControlType\.", ""
            $role  = $cType.ToLower()
            $indent = "  " * $Depth
            $selParts = New-Object System.Collections.Generic.List[string]
            if (-not [string]::IsNullOrEmpty($cId)) { $selParts.Add("automationid='$cId'") }
            if (-not [string]::IsNullOrEmpty($cName)) {
                $cleanName = $cName.Replace("'", "")
                $selParts.Add("name='$cleanName'")
            }
            $selParts.Add("role='$role'")
            $uiaSel = "<uia " + ($selParts -join " ") + " />"
            if (-not [string]::IsNullOrEmpty($cName) -or -not [string]::IsNullOrEmpty($cId)) {
                $script:nodeCount++
                $out.Add(("{0}- [{1}] Name='{2}' AutomationId='{3}' Class='{4}' -> {5}" -f $indent, $cType, $cName, $cId, $cCls, $uiaSel))
            }
            Walk-UiElement -Element $child -Depth ($Depth + 1)
        } catch {}
        try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
    }
}

Walk-UiElement -Element $matchedWin -Depth 1
Write-Output ($out -join "`n")
