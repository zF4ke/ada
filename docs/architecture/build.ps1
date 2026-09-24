$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$intermediate = Join-Path $repoRoot 'tmp/pdfs'
$outputDirectory = Join-Path $repoRoot 'output/pdf'
New-Item -ItemType Directory -Force $intermediate, $outputDirectory | Out-Null
Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'diagrams') -Filter '*.dot' | ForEach-Object {
    & dot -Tpdf $_.FullName -o (Join-Path $intermediate ($_.BaseName + '.pdf'))
    if ($LASTEXITCODE -ne 0) { throw "Diagram rendering failed: $($_.Name)" }
}
Push-Location $PSScriptRoot
try {
    & tectonic --keep-logs --outdir $intermediate 'ada-architecture.tex'
    if ($LASTEXITCODE -ne 0) { throw 'LaTeX build failed.' }
    Copy-Item -LiteralPath (Join-Path $intermediate 'ada-architecture.pdf') -Destination $outputDirectory
} finally {
    Pop-Location
}
