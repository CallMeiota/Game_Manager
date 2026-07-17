Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$buildDir = Join-Path $root "build"
$publicDir = Join-Path $root "public"
$outPng = Join-Path $buildDir "icon.png"
$outIco = Join-Path $buildDir "icon.ico"
$publicPng = Join-Path $publicDir "icon.png"

New-Item -ItemType Directory -Force -Path $buildDir | Out-Null
New-Item -ItemType Directory -Force -Path $publicDir | Out-Null

# Match titlebar mark: purple double-chevron (>>), no box.
# SVG viewBox 0 0 24 24 paths:
#   M6.75 5.5 12.75 12 6.75 18.5
#   M12.75 5.5 18.75 12 12.75 18.5
$accent = [System.Drawing.Color]::FromArgb(255, 138, 114, 255)

function New-MarkBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $bmp.SetResolution(96, 96)
  $graphics = [System.Drawing.Graphics]::FromImage($bmp)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.Clear([System.Drawing.Color]::Transparent)

  $scale = $size / 24.0
  $penWidth = [Math]::Max(1.5, 2.35 * $scale)
  $pen = New-Object System.Drawing.Pen $accent, $penWidth
  $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

  $graphics.DrawLines($pen, @(
    (New-Object System.Drawing.PointF (6.75 * $scale), (5.5 * $scale)),
    (New-Object System.Drawing.PointF (12.75 * $scale), (12.0 * $scale)),
    (New-Object System.Drawing.PointF (6.75 * $scale), (18.5 * $scale))
  ))
  $graphics.DrawLines($pen, @(
    (New-Object System.Drawing.PointF (12.75 * $scale), (5.5 * $scale)),
    (New-Object System.Drawing.PointF (18.75 * $scale), (12.0 * $scale)),
    (New-Object System.Drawing.PointF (12.75 * $scale), (18.5 * $scale))
  ))

  $pen.Dispose()
  $graphics.Dispose()
  return $bmp
}

# Master PNG for electron-builder / public
$master = New-MarkBitmap 1024
try {
  $master.Save($outPng, [System.Drawing.Imaging.ImageFormat]::Png)
  Copy-Item $outPng $publicPng -Force
  Write-Host "Generated $outPng"
}
finally {
  $master.Dispose()
}

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$images = New-Object System.Collections.Generic.List[System.Drawing.Bitmap]

try {
  foreach ($size in $sizes) {
    $images.Add((New-MarkBitmap $size))
  }

  $streams = New-Object System.Collections.Generic.List[byte[]]
  foreach ($bmp in $images) {
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $streams.Add($ms.ToArray())
    $ms.Dispose()
  }

  $msOut = New-Object System.IO.MemoryStream
  $bw = New-Object System.IO.BinaryWriter $msOut
  $bw.Write([UInt16]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]$streams.Count)

  $offset = 6 + (16 * $streams.Count)
  for ($i = 0; $i -lt $streams.Count; $i++) {
    $size = $sizes[$i]
    $data = $streams[$i]
    $dimension = 0
    if ($size -lt 256) { $dimension = $size }
    $bw.Write([byte]$dimension)
    $bw.Write([byte]$dimension)
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]$data.Length)
    $bw.Write([UInt32]$offset)
    $offset += $data.Length
  }

  foreach ($data in $streams) {
    $bw.Write($data)
  }

  [System.IO.File]::WriteAllBytes($outIco, $msOut.ToArray())
  $bw.Dispose()
  $msOut.Dispose()
  Write-Host "Generated $outIco ($($sizes -join ', ') px)"
}
finally {
  foreach ($bmp in $images) { $bmp.Dispose() }
}
