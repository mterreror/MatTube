Add-Type -AssemblyName System.Drawing

$res = "D:\MatTube\android\app\src\main\res"
$src = "D:\MatTube\build\icon.png"
$img = [System.Drawing.Image]::FromFile($src)

function Resize-Png($image, $w, $h, $out) {
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.DrawImage($image, 0, 0, $w, $h)
  $g.Dispose()
  $dir = Split-Path $out -Parent
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

$sizes = @{ 'mdpi' = 48; 'hdpi' = 72; 'xhdpi' = 96; 'xxhdpi' = 144; 'xxxhdpi' = 192 }
foreach ($k in $sizes.Keys) {
  Resize-Png $img $sizes[$k] $sizes[$k] (Join-Path $res "mipmap-$k\ic_launcher.png")
}

# Banner TV 320x180 (xhdpi)
$w = 320; $h = 180
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$r = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
$c1 = [System.Drawing.Color]::FromArgb(255, 14, 18, 28)
$c2 = [System.Drawing.Color]::FromArgb(255, 32, 20, 22)
$bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush($r, $c1, $c2, 20)
$g.FillRectangle($bg, $r)
# logo redondeado
$logo = New-Object System.Drawing.Rectangle(16, 45, 90, 90)
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$rad = 24
$path.AddArc($logo.X, $logo.Y, $rad, $rad, 180, 90)
$path.AddArc($logo.Right - $rad, $logo.Y, $rad, $rad, 270, 90)
$path.AddArc($logo.Right - $rad, $logo.Bottom - $rad, $rad, $rad, 0, 90)
$path.AddArc($logo.X, $logo.Bottom - $rad, $rad, $rad, 90, 90)
$path.CloseFigure()
$l1 = [System.Drawing.Color]::FromArgb(255, 255, 84, 70)
$l2 = [System.Drawing.Color]::FromArgb(255, 255, 145, 60)
$lg = New-Object System.Drawing.Drawing2D.LinearGradientBrush($logo, $l1, $l2, 50)
$g.FillPath($lg, $path)
$pen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, 9)
$pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
$g.DrawPolygon($pen, @(
  (New-Object System.Drawing.PointF(48, 68)),
  (New-Object System.Drawing.PointF(48, 112)),
  (New-Object System.Drawing.PointF(82, 90))
))
# texto
$font = New-Object System.Drawing.Font('Segoe UI', 30, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$brushW = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$brushA = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 93, 77))
$g.DrawString('Mat', $font, $brushW, 118, 58)
$len = $g.MeasureString('Mat', $font).Width
$g.DrawString('Tube', $font, $brushA, 118 + $len - 2, 58)
$fontV = New-Object System.Drawing.Font('Segoe UI', 14, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$brushM = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 150, 160, 180))
$g.DrawString('v0.5.0', $fontV, $brushM, 121, 98)
$g.Dispose()
$outDir = Join-Path $res "drawable-xhdpi"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$bmp.Save((Join-Path $outDir "tv_banner.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
$img.Dispose()
Write-Output "iconos y banner listos"
