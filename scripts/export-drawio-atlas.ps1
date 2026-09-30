param(
  [string]$Drawio = "$(Join-Path $PSScriptRoot '../tmp/tools/drawio/draw.io.exe')",
  [string]$Canvas = '*'
)
# Optional draw.io editor exports. Current publication uses the HTML manifest
# and scripts/render-system-maps.mjs so typography and geometry stay identical.
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$directory = Join-Path $repo 'docs/architecture/drawio'
$executable = (Resolve-Path $Drawio).Path
$inheritedMode = $env:ELECTRON_RUN_AS_NODE
try {
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  $sources = @(Get-ChildItem -LiteralPath $directory -Filter '*.drawio' | Where-Object { $_.Name -ne 'ada-system.drawio' -and $_.BaseName -like $Canvas })
  if ($sources.Count -eq 0) { throw "No draw.io canvas matches '$Canvas'." }
  foreach ($source in $sources) {
    foreach ($format in @('svg', 'png')) {
      $destination = Join-Path $directory "$($source.BaseName).$format"
      $arguments = @('--export', '--format', $format, '--scale', '1', '--border', '25', '--output', "`"$destination`"", "`"$($source.FullName)`"")
      $export = Start-Process -FilePath $executable -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
      if ($export.ExitCode -ne 0 -or !(Test-Path -LiteralPath $destination)) { throw "draw.io failed to export $($source.Name) as $format" }
    }
    Write-Output "Exported $($source.BaseName)"
  }
} finally {
  if ($null -ne $inheritedMode) { $env:ELECTRON_RUN_AS_NODE = $inheritedMode }
}
