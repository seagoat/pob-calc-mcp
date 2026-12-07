$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot\..
pnpm run build
pnpm run selftest
pnpm test
