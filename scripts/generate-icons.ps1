# Regenerates the PWA / app icons (tennis ball mark on deep court green).
# Requires Windows PowerShell with System.Drawing. Run from the repo root:
#   pwsh -File scripts/generate-icons.ps1
Add-Type -AssemblyName System.Drawing

function New-TennisIcon {
    param(
        [int]$Size,
        [string]$OutputPath,
        [double]$BallRatio = 0.64
    )

    $bitmap = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $graphics.Clear([System.Drawing.ColorTranslator]::FromHtml('#1f3d33'))

    $diameter = [double]$Size * $BallRatio
    $unit = $diameter / 48.0
    $x0 = ([double]$Size - $diameter) / 2.0
    $y0 = ([double]$Size - $diameter) / 2.0

    $ballRect = New-Object System.Drawing.RectangleF([single]$x0, [single]$y0, [single]$diameter, [single]$diameter)
    $ballBrush = New-Object System.Drawing.SolidBrush([System.Drawing.ColorTranslator]::FromHtml('#c7ef4f'))
    $graphics.FillEllipse($ballBrush, $ballRect)

    # Keep the seams inside the ball.
    $clipPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $clipPath.AddEllipse($ballRect)
    $graphics.SetClip($clipPath)

    $penWidth = [single]([Math]::Max(2.0, 2.4 * $unit))
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, $penWidth)
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

    function Convert-Point([double]$px, [double]$py) {
        return New-Object System.Drawing.PointF([single]($x0 + $px * $unit), [single]($y0 + $py * $unit))
    }

    $leftStart = Convert-Point 9.5 12.5
    $leftC1 = Convert-Point 17 17
    $leftC2 = Convert-Point 21 24.3
    $leftEnd = Convert-Point 21 35
    $graphics.DrawBezier($pen, $leftStart, $leftC1, $leftC2, $leftEnd)

    $rightStart = Convert-Point 38.5 12.5
    $rightC1 = Convert-Point 31 17
    $rightC2 = Convert-Point 27 24.3
    $rightEnd = Convert-Point 27 35
    $graphics.DrawBezier($pen, $rightStart, $rightC1, $rightC2, $rightEnd)

    $graphics.ResetClip()
    $pen.Dispose()
    $clipPath.Dispose()
    $ballBrush.Dispose()
    $graphics.Dispose()

    $directory = Split-Path -Parent $OutputPath
    if (-not (Test-Path $directory)) {
        New-Item -ItemType Directory -Force -Path $directory | Out-Null
    }
    $bitmap.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
    Write-Host "Generated $OutputPath ($Size x $Size)"
}

$root = Split-Path -Parent $PSScriptRoot
New-TennisIcon -Size 192 -OutputPath (Join-Path $root 'public/icons/icon-192.png')
New-TennisIcon -Size 512 -OutputPath (Join-Path $root 'public/icons/icon-512.png')
New-TennisIcon -Size 512 -OutputPath (Join-Path $root 'public/icons/icon-maskable-512.png') -BallRatio 0.50
New-TennisIcon -Size 180 -OutputPath (Join-Path $root 'public/icons/apple-touch-icon.png') -BallRatio 0.66
New-TennisIcon -Size 64 -OutputPath (Join-Path $root 'src/app/icon.png') -BallRatio 0.70
