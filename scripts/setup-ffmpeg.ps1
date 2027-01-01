[CmdletBinding()]
param(
    [string]$DownloadUrl = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$TargetBinDir = Join-Path $ProjectRoot "resources\bin"
New-Item -ItemType Directory -Force -Path $TargetBinDir | Out-Null

$FfmpegExe = Join-Path $TargetBinDir "ffmpeg.exe"
$FfprobeExe = Join-Path $TargetBinDir "ffprobe.exe"

if ((Test-Path $FfmpegExe) -and (Test-Path $FfprobeExe)) {
    Write-Host "[OK] 便携版 FFmpeg 已就绪: $TargetBinDir" -ForegroundColor Green
    exit 0
}

$TempZip = Join-Path ([System.IO.Path]::GetTempPath()) "voxvault-ffmpeg.zip"
$TempExtract = Join-Path ([System.IO.Path]::GetTempPath()) ("voxvault-ffmpeg-" + [guid]::NewGuid().ToString("N"))

try {
    Write-Host "[1/3] 正在下载 FFmpeg Windows 便携包..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $DownloadUrl -OutFile $TempZip -UseBasicParsing

    Write-Host "[2/3] 正在解压提取 ffmpeg.exe 与 ffprobe.exe..." -ForegroundColor Cyan
    Expand-Archive -LiteralPath $TempZip -DestinationPath $TempExtract -Force

    $FoundFfmpeg = Get-ChildItem -Path $TempExtract -Recurse -Filter "ffmpeg.exe" | Select-Object -First 1
    $FoundFfprobe = Get-ChildItem -Path $TempExtract -Recurse -Filter "ffprobe.exe" | Select-Object -First 1

    if (-not $FoundFfmpeg -or -not $FoundFfprobe) {
        throw "压缩包中未找到 ffmpeg.exe 或 ffprobe.exe"
    }

    Copy-Item -LiteralPath $FoundFfmpeg.FullName -Destination $FfmpegExe -Force
    Copy-Item -LiteralPath $FoundFfprobe.FullName -Destination $FfprobeExe -Force

    Write-Host "[3/3] 完成！FFmpeg 已部署至 $TargetBinDir（已被 .gitignore 忽略，不会混入 Git 仓库）" -ForegroundColor Green
} finally {
    if (Test-Path $TempZip) { Remove-Item -LiteralPath $TempZip -Force -ErrorAction SilentlyContinue }
    if (Test-Path $TempExtract) { Remove-Item -LiteralPath $TempExtract -Recurse -Force -ErrorAction SilentlyContinue }
}
