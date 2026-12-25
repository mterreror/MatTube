Add-Type -AssemblyName System.Drawing

$outDir = "D:\MatTube\build"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$size = 512
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::Transparent)

# fondo redondeado con degradado
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$x = 20; $y = 20; $w = 472; $h = 472; $r = 112
$path.AddArc($x, $y, $r, $r, 180, 90)
$path.AddArc($x + $w - $r, $y, $r, $r, 270, 90)
$path.AddArc($x + $w - $r, $y + $h - $r, $r, $r, 0, 90)
$path.AddArc($x, $y + $h - $r, $r, $r, 90, 90)
$path.CloseFigure()

$rect = New-Object System.Drawing.Rectangle($x, $y, $w, $h)
$c1 = [System.Drawing.Color]::FromArgb(255, 255, 84, 70)
$c2 = [System.Drawing.Color]::FromArgb(255, 255, 145, 60)
$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $c1, $c2, 50)
$g.FillPath($brush, $path)

# triángulo de reproducción con puntas redondeadas
$pen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, 34)
$pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
$pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$p1 = New-Object System.Drawing.PointF(196, 158)
$p2 = New-Object System.Drawing.PointF(196, 354)
$p3 = New-Object System.Drawing.PointF(362, 256)
$g.DrawPolygon($pen, @($p1, $p2, $p3))

$bmp.Save((Join-Path $outDir "icon.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "icon.png listo"
