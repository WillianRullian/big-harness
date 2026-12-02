param(
  [switch]$SkillsOnly,
  [switch]$PluginOnly,
  [string]$ConfigRoot = (Join-Path $HOME ".gemini\config")
)

$ErrorActionPreference = "Stop"

if ($SkillsOnly -and $PluginOnly) {
  throw "Use apenas uma das flags por vez: -SkillsOnly ou -PluginOnly."
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$ScratchDir = Join-Path $HOME ".gemini\antigravity\scratch"

if (-not $PluginOnly) {
  $TargetSkillsDir = Join-Path $ConfigRoot "skills"
  New-Item -ItemType Directory -Force -Path $TargetSkillsDir | Out-Null

  $SkillDirs = Get-ChildItem (Join-Path $RepoRoot "skills") -Directory
  foreach ($dir in $SkillDirs) {
    $dest = Join-Path $TargetSkillsDir $dir.Name
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Copy-Item -Path (Join-Path $dir.FullName "*") -Destination $dest -Recurse -Force
  }
  Write-Host "[OK] $($SkillDirs.Count) skills globais instaladas em: $TargetSkillsDir" -ForegroundColor Green
}

if (-not $SkillsOnly) {
  $TargetPluginDir = Join-Path $ConfigRoot "plugins\harness-orchestrator"
  New-Item -ItemType Directory -Force -Path $TargetPluginDir | Out-Null
  Copy-Item -Path (Join-Path $RepoRoot "plugins\harness-orchestrator\*") -Destination $TargetPluginDir -Recurse -Force

  New-Item -ItemType Directory -Force -Path $ScratchDir | Out-Null
  $TargetCli = Join-Path $ScratchDir "agent-monitor-cli.mjs"
  Copy-Item -Path (Join-Path $RepoRoot "scripts\agent-monitor-cli.mjs") -Destination $TargetCli -Force

  Write-Host "[OK] Plugin harness-orchestrator instalado em: $TargetPluginDir" -ForegroundColor Green
  Write-Host "[OK] CLI do Agent Monitor instalado em: $TargetCli" -ForegroundColor Green
}

Write-Host ""
Write-Host "Proximos passos:" -ForegroundColor Cyan
Write-Host "  1. Reinicie ou abra uma nova sessao no Antigravity para carregar skills, regras e hooks."
Write-Host "  2. Para consultar telemetria no terminal:"
Write-Host "     node `"$HOME\.gemini\antigravity\scratch\agent-monitor-cli.mjs`""
Write-Host "  3. Para abrir o Agent Monitor no navegador / VS Code Simple Browser:"
Write-Host "     node `"$ConfigRoot\plugins\harness-orchestrator\sidecars\agent_monitor\main.mjs`""
