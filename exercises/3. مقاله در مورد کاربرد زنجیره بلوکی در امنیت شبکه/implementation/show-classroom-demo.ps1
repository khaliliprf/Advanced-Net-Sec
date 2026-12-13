$ErrorActionPreference = 'Stop'

$launcher = Join-Path $PSScriptRoot 'evm/run-classroom-demo.ps1'
$raw = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $launcher
if ($LASTEXITCODE -ne 0) {
    throw "DIDAuth-IoTFW demo failed with exit code $LASTEXITCODE."
}

$result = ($raw -join [Environment]::NewLine) | ConvertFrom-Json
$decisions = 'ACCEPT', 'HASH_MISMATCH', 'REVOKED'
$cases = @($result.experiment.cases | Where-Object { $_.decision -in $decisions })
if (($cases.decision -join ',') -ne ($decisions -join ',')) {
    throw 'The demo did not return the three expected decisions in order.'
}

$cases | Select-Object Decision,
    @{Name = 'Signed'; Expression = { $_.checks.signature }},
    @{Name = 'Merkle'; Expression = { $_.checks.merkleProof }},
    @{Name = 'HashMatch'; Expression = { $_.checks.firmwareHash }},
    @{Name = 'Revoked'; Expression = {
        if ($null -eq $_.checks.revoked) { '--' } else { $_.checks.revoked }
    }} | Format-Table -AutoSize

'Block {0} | Tx {1}' -f $result.experiment.revocation.block, $result.transactions.revocation
