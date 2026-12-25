param(
  [string]$TitleMatch = "*MatTube*",
  [string]$Out = "$env:TEMP\mattube-shot.png",
  [switch]$FullScreen
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class Win32Shot {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint flags);
  public static List<IntPtr> WindowsOfProcess(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) list.Add(h); return true; }, IntPtr.Zero);
    return list;
  }
}
"@
[Win32Shot]::SetProcessDPIAware() | Out-Null

$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$topmost = @()
$hwndTop = [IntPtr](-1)
$hwndNotTop = [IntPtr](-2)
$FLAGS = 0x0043 # SWP_NOSIZE | SWP_NOMOVE | SWP_SHOWWINDOW

if (-not $FullScreen) {
  $proc = Get-Process | Where-Object { $_.MainWindowTitle -like $TitleMatch -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($proc) {
    $topmost = [Win32Shot]::WindowsOfProcess([uint32]$proc.Id)
    foreach ($h in $topmost) { [Win32Shot]::SetWindowPos($h, $hwndTop, 0, 0, 0, 0, $FLAGS) | Out-Null }
    [Win32Shot]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
    [Win32Shot]::SetForegroundWindow($proc.MainWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 650
    $r = New-Object Win32Shot+RECT
    [Win32Shot]::GetWindowRect($proc.MainWindowHandle, [ref]$r) | Out-Null
    $bounds = New-Object System.Drawing.Rectangle($r.Left, $r.Top, ($r.Right - $r.Left), ($r.Bottom - $r.Top))
    Write-Output "window: $($proc.MainWindowTitle) [$($bounds.Width)x$($bounds.Height)] ($($topmost.Count) ventana(s))"
  } else {
    Write-Output "no window matching $TitleMatch; capturando pantalla completa"
  }
}

try {
  $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
  $gfx = [System.Drawing.Graphics]::FromImage($bmp)
  $gfx.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  $gfx.Dispose(); $bmp.Dispose()
} finally {
  foreach ($h in $topmost) { [Win32Shot]::SetWindowPos($h, $hwndNotTop, 0, 0, 0, 0, $FLAGS) | Out-Null }
}
Write-Output $Out

