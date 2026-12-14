$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../..')).Path
Push-Location -LiteralPath $root
try {
    $env:DIDAUTH_EVM_TOOLS = (Resolve-Path -LiteralPath 'build/didauth-evm-tools').Path
    $env:DIDAUTH_IPFS = (Resolve-Path -LiteralPath 'build/didauth-kubo/kubo/ipfs.exe').Path
    $env:DIDAUTH_PYTHON = (Resolve-Path -LiteralPath 'build/didauth-venv/Scripts/python.exe').Path
    $node = Join-Path $env:DIDAUTH_EVM_TOOLS 'node.exe'
    if (-not (Test-Path -LiteralPath $node -PathType Leaf)) {
        $node = (Get-Command node.exe -CommandType Application).Source
    }
    & $node (Join-Path $PSScriptRoot 'integration-demo.mjs') --experiments
    $demoExitCode = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $demoExitCode
