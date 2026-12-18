param([string]$OutFile)
# Read the Windows foreground window title + process name for the course panel.
# Writes to a file (not stdout) to avoid the GBK/UTF-8 console encoding problem.
# NOTE: keep this file ASCII-only -- Windows PowerShell 5.1 reads BOM-less .ps1 as ANSI.
Add-Type -ErrorAction SilentlyContinue @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class FGWinPanel {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
"@
$h = [FGWinPanel]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 512
[void][FGWinPanel]::GetWindowText($h, $sb, 512)
$procId = 0
[void][FGWinPanel]::GetWindowThreadProcessId($h, [ref]$procId)
$pname = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName
$text = "TITLE=" + $sb.ToString() + "`nPROC=" + $pname
[System.IO.File]::WriteAllText($OutFile, $text, (New-Object System.Text.UTF8Encoding($false)))
