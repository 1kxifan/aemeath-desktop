<#
.SYNOPSIS
  一套源码双版本构建脚本：产出 Pure 开源纯净桌宠版与 Agent 反重力联动版。
.EXAMPLE
  pwsh -NoProfile -File scripts/build_releases.ps1 -Edition pure
  pwsh -NoProfile -File scripts/build_releases.ps1 -Edition agent
  pwsh -NoProfile -File scripts/build_releases.ps1 -Edition all
#>
param(
    [ValidateSet("pure", "agent", "all")]
    [string]$Edition = "all"
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$TauriDir = Join-Path $RepoRoot "src-tauri"
$OutDir = Join-Path $RepoRoot "dist-release"
$AgentToolsDir = Join-Path $OutDir "agent-tools"

New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

function Invoke-Checked {
    param(
        [string]$Label,
        [scriptblock]$Action
    )
    Write-Host "`n==> $Label" -ForegroundColor Cyan
    & $Action
    if ($LASTEXITCODE -ne 0) {
        throw "步骤失败 ($LASTEXITCODE): $Label"
    }
}

function Build-Edition {
    param([ValidateSet("pure", "agent")][string]$Target)

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    Write-Host "`n============================================================" -ForegroundColor Magenta
    Write-Host "  Building Aemeath Desktop [$($Target.ToUpper())]" -ForegroundColor Magenta
    Write-Host "============================================================" -ForegroundColor Magenta

    Push-Location $RepoRoot
    try {
        $env:VITE_EDITION = $Target
        Invoke-Checked "前端 TypeScript 检查 + Vite 构建 (VITE_EDITION=$Target)" {
            npx tsc --noEmit
            if ($LASTEXITCODE -ne 0) { return }
            npx vite build
        }
    } finally {
        Remove-Item Env:VITE_EDITION -ErrorAction SilentlyContinue
        Pop-Location
    }

    Push-Location $TauriDir
    try {
        if ($Target -eq "pure") {
            Invoke-Checked "Rust Release 构建 (Pure: --no-default-features --features custom-protocol)" {
                cargo build --release --no-default-features --features custom-protocol --bin aemeath-desktop
            }
            $srcExe = Join-Path $TauriDir "target\release\aemeath-desktop.exe"
            $dstExe = Join-Path $OutDir "Aemeath-Desktop-Pure.exe"
            Copy-Item -Path $srcExe -Destination $dstExe -Force
            $info = Get-Item $dstExe
            if ($info.Length -lt 5MB) {
                throw "构建校验失败：Pure 版体积过小 ($([math]::Round($info.Length/1MB,2)) MB)，可能未嵌入前端资源！"
            }
            $hash = (Get-FileHash -Path $dstExe -Algorithm SHA256).Hash
            Write-Host ("[OK] Pure 版构建完成 -> {0} ({1:N2} MB, {2:N1}s)`n     SHA256: {3}" -f $dstExe, ($info.Length / 1MB), $sw.Elapsed.TotalSeconds, $hash) -ForegroundColor Green
        } else {
            Invoke-Checked "Rust Release 构建 (Agent: agy-bridge + custom-protocol)" {
                cargo build --release --features custom-protocol
            }
            $srcExe = Join-Path $TauriDir "target\release\aemeath-desktop.exe"
            $dstExe = Join-Path $OutDir "Aemeath-Desktop-Agent.exe"
            Copy-Item -Path $srcExe -Destination $dstExe -Force

            New-Item -ItemType Directory -Path $AgentToolsDir -Force | Out-Null
            foreach ($binName in @("aemeath-hook.exe", "aemeath-bridge.exe")) {
                $binPath = Join-Path $TauriDir "target\release\$binName"
                if (Test-Path $binPath) {
                    Copy-Item -Path $binPath -Destination (Join-Path $AgentToolsDir $binName) -Force
                }
            }

            $info = Get-Item $dstExe
            if ($info.Length -lt 5MB) {
                throw "构建校验失败：Agent 版体积过小 ($([math]::Round($info.Length/1MB,2)) MB)，可能未嵌入前端资源！"
            }
            $hash = (Get-FileHash -Path $dstExe -Algorithm SHA256).Hash
            Write-Host ("[OK] Agent 版构建完成 -> {0} ({1:N2} MB, {2:N1}s)`n     SHA256: {3}" -f $dstExe, ($info.Length / 1MB), $sw.Elapsed.TotalSeconds, $hash) -ForegroundColor Green
        }
    } finally {
        Pop-Location
    }
}

if ($Edition -eq "all" -or $Edition -eq "pure") {
    Build-Edition -Target "pure"
}
if ($Edition -eq "all" -or $Edition -eq "agent") {
    Build-Edition -Target "agent"
}

Write-Host "`n全部构建产物位于: $OutDir" -ForegroundColor Green
Get-ChildItem $OutDir -File | Format-Table Name, @{Label="Size(MB)"; Expression={"{0:N2}" -f ($_.Length / 1MB)}}, LastWriteTime -AutoSize
