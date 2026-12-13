# Install the frozen Windows toolchain in the project's ignored setup directory.
$ErrorActionPreference = 'Stop'
$archiveUrl = 'https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2025/tlnet-final'
$installerHash = '4571b00c2ca493b594097355735eb20a07c7ca52871515419ecef4951a59e4d4d24318edd92ccb917a6dc8883366d8930183c8d3173e23d3bd33fdf2a8ca8964'
$databaseHash = '2fb7adc54cff58fa55c5b7c1bd3034e1efd849d0b73535c8dcdf0d8a36f66998b7a578ae036ef24354641be5f3738b0ad1323b7318581d88a0e271d1ac12cb2b'
$engineHash = '938b966fc1e2cd5ccb48a115eaa2d8e3a278f12b39eaa996e40bdfc72b089b1b0f79b06189ac010825872acba9f9d36b6eeb37637a47a87f89e9caa44524cbcc'
$stage = Join-Path $PSScriptRoot '.setup/texlive-2025-installer'
$repository = Join-Path $stage 'tlnet-final'
$archive = Join-Path $repository 'archive'
$metadata = Join-Path $repository 'tlpkg'
$texRoot = Join-Path $PSScriptRoot '.setup/texlive-2025-portable'
$bin = Join-Path $texRoot 'bin/windows'
$curl = Join-Path ([Environment]::SystemDirectory) 'curl.exe'
$tar = Join-Path ([Environment]::SystemDirectory) 'tar.exe'
$engine = Join-Path $bin 'xelatex.exe'
$lookup = Join-Path $bin 'kpsewhich.exe'
$manager = Join-Path $bin 'tlmgr.bat'
$requiredFiles = @(
    'geometry.sty', 'amsmath.sty', 'amssymb.sty', 'graphicx.sty', 'booktabs.sty',
    'tabularx.sty', 'siunitx.sty', 'tikz.sty', 'circuitikz.sty', 'hyperref.sty',
    'xepersian.sty', 'zref-abspage.sty', 'translations.sty'
)

function Test-FileHash([string]$Path, [string]$Hash, [string]$Algorithm = 'SHA512') {
    (Test-Path -LiteralPath $Path -PathType Leaf) -and
        (Get-FileHash -LiteralPath $Path -Algorithm $Algorithm).Hash -eq $Hash
}

function Test-Toolchain {
    if (-not (Test-FileHash $engine $engineHash) -or -not (Test-Path -LiteralPath $lookup)) { return $false }
    $format = & $lookup --engine=xetex --progname=xelatex --format=fmt xelatex.fmt
    $localPrefix = $texRoot.Replace('\', '/') + '/'
    if (-not $format -or -not $format.StartsWith($localPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        return $false
    }
    foreach ($file in $requiredFiles) {
        $resolved = & $lookup $file
        if (-not $resolved -or -not $resolved.StartsWith($localPrefix, [StringComparison]::OrdinalIgnoreCase)) {
            return $false
        }
    }
    return $true
}

function Get-VerifiedFile([string]$Url, [string]$Path, [string]$Hash) {
    if (Test-FileHash $Path $Hash) { return }
    & $curl --fail --silent --show-error --location --retry 2 --connect-timeout 15 --max-time 180 --output "$Path.part" $Url
    if ($LASTEXITCODE -ne 0 -or -not (Test-FileHash "$Path.part" $Hash)) {
        throw "Download or SHA-512 verification failed: $Url"
    }
    Move-Item -LiteralPath "$Path.part" -Destination $Path -Force
}

$fontDirectory = Join-Path $PSScriptRoot 'config/fonts'
$fontHashes = Import-PowerShellDataFile -LiteralPath (Join-Path $fontDirectory 'checksums.psd1')
foreach ($relativePath in $fontHashes.Keys) {
    $path = Join-Path $fontDirectory $relativePath
    $hash = $fontHashes[$relativePath]
    if (Test-FileHash $path $hash 'SHA256') { continue }
    if ($relativePath -notlike 'arial/*' -or (Test-Path -LiteralPath $path)) {
        throw "Project font is missing or has the wrong SHA-256: $path. Expected $hash."
    }
    # Stage the existing Windows font on this PC. These copies are excluded from Git.
    $installedFont = Join-Path (Join-Path $env:SystemRoot 'Fonts') (Split-Path -Leaf $relativePath)
    if (-not (Test-FileHash $installedFont $hash 'SHA256')) {
        throw "The installed Arial font does not match $relativePath. Supply an authorized local copy with SHA-256 $hash."
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force | Out-Null
    Copy-Item -LiteralPath $installedFont -Destination $path
    if (-not (Test-FileHash $path $hash 'SHA256')) { throw "Could not verify the staged font: $path" }
}

if (Test-Toolchain) {
    Write-Output "TeX Live 2025 Portable is ready in $texRoot"
    return
}

New-Item -ItemType Directory -Path $archive, $metadata -Force | Out-Null
$installerZip = Join-Path $stage 'install-tl.zip'
$database = Join-Path $metadata 'texlive.tlpdb'
Get-VerifiedFile "$archiveUrl/install-tl.zip" $installerZip $installerHash
Get-VerifiedFile "$archiveUrl/tlpkg/texlive.tlpdb" $database $databaseHash

# Resolve dependencies from the pinned index and include Windows defaults selected by install-tl.
$records = @{}
foreach ($record in ([IO.File]::ReadAllText($database) -split '\r?\n\r?\n')) {
    if ($record -match '\Aname (\S+)') { $records[$Matches[1]] = $record }
}
$pending = [Collections.Generic.Stack[string]]::new()
$roots = @(
    'scheme-basic', 'collection-wintools', 'tlperl.windows', 'tlgs.windows',
    'luatex', 'hyphen-base', 'texlive.infra', 'texlive-scripts',
    'xetex', 'xepersian', 'bidi', 'fontspec', 'pgf', 'circuitikz', 'siunitx',
    'booktabs', 'zref', 'translations'
)
foreach ($name in $roots) { $pending.Push($name) }
$visited = [Collections.Generic.HashSet[string]]::new()
$packages = @{}
while ($pending.Count -gt 0) {
    $name = $pending.Pop().Replace('.ARCH', '.windows')
    if (-not $visited.Add($name)) { continue }
    if (-not $records.ContainsKey($name)) {
        if ($name.EndsWith('.windows') -and $name -notin $roots) { continue }
        throw "Package not present in the pinned TeX Live index: $name"
    }
    $record = $records[$name]
    foreach ($dependency in [regex]::Matches($record, '(?m)^depend ([^\s:]+)\r?$')) {
        $pending.Push($dependency.Groups[1].Value)
    }
    if ($record -match '(?m)^containerchecksum ([a-f0-9]{128})\r?$') {
        $packages[$name] = $Matches[1]
    }
}

$downloads = @($packages.Keys | Sort-Object | Where-Object {
    -not (Test-FileHash (Join-Path $archive "$_.tar.xz") $packages[$_])
})
for ($offset = 0; $offset -lt $downloads.Count; $offset += 12) {
    $last = [Math]::Min($offset + 11, $downloads.Count - 1)
    $batch = $downloads[$offset..$last]
    $arguments = @('--parallel', '--parallel-max', '8', '--fail', '--silent', '--show-error',
        '--location', '--retry', '2', '--connect-timeout', '15', '--max-time', '90')
    foreach ($name in $batch) {
        $arguments += @('--output', (Join-Path $archive "$name.tar.xz.part"), "$archiveUrl/archive/$name.tar.xz")
    }
    & $curl @arguments
    foreach ($name in $batch) {
        $path = Join-Path $archive "$name.tar.xz"
        if (-not (Test-FileHash "$path.part" $packages[$name])) {
            throw "Package download or SHA-512 verification failed: $name"
        }
        Move-Item -LiteralPath "$path.part" -Destination $path -Force
    }
    Write-Output "Verified $($last + 1) of $($downloads.Count) missing archives."
}

$installer = Join-Path $stage 'install-tl-20260301/install-tl-windows.bat'
if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
    & $tar -xf $installerZip -C $stage
    if ($LASTEXITCODE -ne 0) { throw 'Could not extract the TeX Live installer.' }
}

$installedDb = Join-Path $texRoot 'tlpkg/texlive.tlpdb'
$installerArguments = @(
    '-no-gui', '-no-interaction', '-portable', '-scheme', 'scheme-basic',
    '-no-doc-install', '-no-src-install', '-texdir', $texRoot.Replace('\', '/'),
    '-repository', $repository, '-logfile', (Join-Path $stage 'install-from-cache.log')
)
$baseFormat = Join-Path $texRoot 'texmf-var/web2c/pdftex/pdflatex.fmt'
if (-not (Test-Path -LiteralPath $baseFormat) -or -not (Test-Path -LiteralPath $manager)) {
    $previousResumeSetting = $env:TEXLIVE_INSTALL_NO_RESUME
    try {
        $env:TEXLIVE_INSTALL_NO_RESUME = '1'
        Push-Location -LiteralPath (Split-Path -Parent $installer)
        try {
            & $installer @installerArguments
            if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $installedDb)) {
                throw "TeX Live base installation failed. See $stage/install-from-cache.log."
            }
        } finally { Pop-Location }
    } finally {
        $env:TEXLIVE_INSTALL_NO_RESUME = $previousResumeSetting
    }
}

$installed = @(Select-String -LiteralPath $installedDb -Pattern '^name (\S+)$' |
    ForEach-Object { $_.Matches[0].Groups[1].Value })
$remaining = @($packages.Keys | Sort-Object | Where-Object { $_ -notin $installed } |
    ForEach-Object { "$_.tar.xz" })
if ($remaining.Count -gt 0) {
    Push-Location -LiteralPath $archive
    try {
        # tlmgr treats spaces as repository separators. Use the verified archive filenames.
        & $manager install --file @remaining
        if ($LASTEXITCODE -ne 0) { throw 'Installation of the project TeX packages failed.' }
    } finally { Pop-Location }
}
if (-not (Test-Toolchain)) { throw 'The installed TeX Live toolchain did not pass verification.' }
Write-Output "TeX Live 2025 Portable is ready in $texRoot"
