param(
    [string]$Document = 'setup-check.tex'
)
$ErrorActionPreference = 'Stop'
$texRoot = Join-Path $PSScriptRoot '.setup/texlive-2025-portable'
$bin = Join-Path $texRoot 'bin/windows'
$enginePath = Join-Path $bin 'xelatex.exe'
if (-not (Test-Path -LiteralPath $enginePath -PathType Leaf)) {
    throw 'The project TeX Live toolchain is missing. Run setup-tex.ps1 from this checkout.'
}
$expectedEngineHash = '938b966fc1e2cd5ccb48a115eaa2d8e3a278f12b39eaa996e40bdfc72b089b1b0f79b06189ac010825872acba9f9d36b6eeb37637a47a87f89e9caa44524cbcc'
if ((Get-FileHash -LiteralPath $enginePath -Algorithm SHA512).Hash -ne $expectedEngineHash) {
    throw 'The installed XeLaTeX binary does not match the project toolchain. Run setup-tex.ps1.'
}
$fontDirectory = Join-Path $PSScriptRoot 'config/fonts'
$fontHashes = Import-PowerShellDataFile -LiteralPath (Join-Path $fontDirectory 'checksums.psd1')
foreach ($relativePath in $fontHashes.Keys) {
    $fontPath = Join-Path $fontDirectory $relativePath
    if (-not (Test-Path -LiteralPath $fontPath -PathType Leaf) -or
        (Get-FileHash -LiteralPath $fontPath -Algorithm SHA256).Hash -ne $fontHashes[$relativePath]) {
        throw "Project font is missing or has the wrong SHA-256: $fontPath. Run setup-tex.ps1."
    }
}

$savedEnvironment = @{}
$buildVariables = @{
    Path = "$bin;$([Environment]::SystemDirectory)"
    TZ = 'UTC'
    SOURCE_DATE_EPOCH = '1772323200'
    FORCE_SOURCE_DATE = '1'
    TEXMFCNF = "$texRoot;$texRoot/texmf-dist/web2c"
    OSFONTDIR = Join-Path $texRoot 'texmf-dist/fonts'
    FONTCONFIG_FILE = Join-Path $PSScriptRoot 'config/fonts.conf'
    XDG_CACHE_HOME = Join-Path $texRoot 'texmf-var/fonts/cache'
}
Push-Location -LiteralPath $PSScriptRoot
try {
    # Scope TeX configuration and timestamps to this build process.
    $ambient = Get-ChildItem Env: | Where-Object {
        $_.Name -match '^(TEX|VARTEX|FONTCONFIG|MKTEX|DVIPDFMX|BIBINPUTS$|BSTINPUTS$)'
    }
    foreach ($variable in $ambient) {
        $savedEnvironment[$variable.Name] = $variable.Value
        [Environment]::SetEnvironmentVariable($variable.Name, $null, 'Process')
    }
    foreach ($name in $buildVariables.Keys) {
        if (-not $savedEnvironment.ContainsKey($name)) {
            $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        }
        [Environment]::SetEnvironmentVariable($name, $buildVariables[$name], 'Process')
    }
    if (-not (Test-Path -LiteralPath $Document -PathType Leaf)) { throw "Document not found: $Document" }
    New-Item -ItemType Directory -Path (Join-Path $texRoot 'texmf-var/fonts/cache') -Force | Out-Null
    New-Item -ItemType Directory -Path build -Force | Out-Null
    for ($pass = 1; $pass -le 2; $pass++) {
        # Windows PowerShell can turn redirected native stderr into exceptions.
        # Judge the compiler by its exit code while preserving its diagnostics.
        $ErrorActionPreference = 'Continue'
        & $enginePath -no-shell-escape -interaction=nonstopmode -halt-on-error -file-line-error -synctex=1 -output-directory=build $Document
        $compilerExitCode = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
        if ($compilerExitCode -ne 0) { throw "XeLaTeX failed on pass $pass. See build/*.log." }
    }
} finally {
    foreach ($name in $savedEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process')
    }
    Pop-Location
}
