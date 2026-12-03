$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Await-Operation($operation, $resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    return $task.GetAwaiter().GetResult()
}
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$memory = [IO.MemoryStream]::new($bytes)
$stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
try {
    $decoderType = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $resultType = [Windows.Media.Ocr.OcrResult,Windows.Media.Ocr,ContentType=WindowsRuntime]
    $engineType = [Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime]
    $language = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]::new('ko')
    $engine = $engineType::TryCreateFromLanguage($language)
    if (!$engine) { throw 'Korean OCR language is unavailable.' }
    $decoder = Await-Operation ($decoderType::CreateAsync($stream)) $decoderType
    $maxScale = $engineType::MaxImageDimension / [Math]::Max($decoder.OrientedPixelWidth, $decoder.OrientedPixelHeight)
    $scans = foreach ($requestedScale in @(1, 0.72, 0.85, 1.2, 1.45, 2)) {
    $scale = [Math]::Min($requestedScale, $maxScale)
    $transform = [Windows.Graphics.Imaging.BitmapTransform,Windows.Graphics.Imaging,ContentType=WindowsRuntime]::new()
    $transform.ScaledWidth = [Math]::Max(1, [Math]::Floor($decoder.PixelWidth * $scale))
    $transform.ScaledHeight = [Math]::Max(1, [Math]::Floor($decoder.PixelHeight * $scale))
    $bitmap = Await-Operation ($decoder.GetSoftwareBitmapAsync('Bgra8', 'Ignore', $transform, 'RespectExifOrientation', 'DoNotColorManage')) $bitmapType
    try {
        $result = Await-Operation ($engine.RecognizeAsync($bitmap)) $resultType
        $lines = foreach ($line in $result.Lines) {
            @{text=$line.Text; words=@(foreach ($word in $line.Words) {
                $rect=$word.BoundingRect
                @{text=$word.Text; x=$rect.X/$scale; y=$rect.Y/$scale; width=$rect.Width/$scale; height=$rect.Height/$scale}
            })}
        }
        @{lines=@($lines)}
    } finally { $bitmap.Dispose() }
    }
    ConvertTo-Json -InputObject @($scans) -Depth 6 -Compress
} finally { $stream.Dispose(); $memory.Dispose() }
