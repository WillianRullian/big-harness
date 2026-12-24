param(
  [switch]$SkillsOnly,
  [switch]$PluginOnly,
  [switch]$SkipValidate,
  [switch]$Prune,
  [string]$ConfigRoot = (Join-Path $HOME ".gemini\config")
)

$ErrorActionPreference = "Stop"

if ($SkillsOnly -and $PluginOnly) {
  throw "Use apenas uma das flags por vez: -SkillsOnly ou -PluginOnly."
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$ScratchDir = Join-Path $HOME ".gemini\antigravity\scratch"

function Sync-DirectoryFiles {
  param(
    [string]$SourceRoot,
    [string]$DestRoot,
    [switch]$PruneExtra
  )

  New-Item -ItemType Directory -Force -Path $DestRoot | Out-Null
  $srcFiles = Get-ChildItem -LiteralPath $SourceRoot -File -Recurse -Force
  $expectedRel = @{}
  $copied = 0

  foreach ($file in $srcFiles) {
    $rel = $file.FullName.Substring($SourceRoot.Length).TrimStart('\', '/')
    $expectedRel[$rel] = $true
    $dest = Join-Path $DestRoot $rel
    $parent = Split-Path -Parent $dest
    if (-not (Test-Path -LiteralPath $parent)) {
      New-Item -ItemType Directory -Force -Path $parent | Out-Null
    }
    Copy-Item -LiteralPath $file.FullName -Destination $dest -Force
    $copied++
  }

  if ($PruneExtra -and (Test-Path -LiteralPath $DestRoot)) {
    $dstFiles = Get-ChildItem -LiteralPath $DestRoot -File -Recurse -Force
    foreach ($df in $dstFiles) {
      $rel = $df.FullName.Substring($DestRoot.Length).TrimStart('\', '/')
      if (-not $expectedRel.ContainsKey($rel)) {
        Remove-Item -LiteralPath $df.FullName -Force
      }
    }
  }

  return $copied
}

if (-not $SkipValidate) {
  Write-Host "Validando repositorio antes da instalacao..." -ForegroundColor Cyan
  & node (Join-Path $RepoRoot "scripts\validate.mjs")
  if ($LASTEXITCODE -ne 0) {
    throw "Validacao falhou (exit code $LASTEXITCODE). Use -SkipValidate apenas se souber o que esta fazendo."
  }
}

if (-not $PluginOnly) {
  $TargetSkillsDir = Join-Path $ConfigRoot "skills"
  New-Item -ItemType Directory -Force -Path $TargetSkillsDir | Out-Null

  $SkillDirs = Get-ChildItem (Join-Path $RepoRoot "skills") -Directory
  foreach ($dir in $SkillDirs) {
    $dest = Join-Path $TargetSkillsDir $dir.Name
    Sync-DirectoryFiles -SourceRoot $dir.FullName -DestRoot $dest -PruneExtra:$Prune | Out-Null
  }

  if ($Prune) {
    $validNames = @{}
    foreach ($d in $SkillDirs) { $validNames[$d.Name] = $true }
    foreach ($existing in (Get-ChildItem -LiteralPath $TargetSkillsDir -Directory)) {
      if (-not $validNames.ContainsKey($existing.Name)) {
        Remove-Item -LiteralPath $existing.FullName -Recurse -Force
      }
    }
  }

  Write-Host "[OK] $($SkillDirs.Count) skills globais instaladas em: $TargetSkillsDir" -ForegroundColor Green

  $MemoryVaultScript = Join-Path $RepoRoot "skills\session-memory\scripts\memory-vault.mjs"
  if (Test-Path -LiteralPath $MemoryVaultScript) {
    & node $MemoryVaultScript init
  }
}

if (-not $SkillsOnly) {
  $TargetPluginDir = Join-Path $ConfigRoot "plugins\harness-orchestrator"
  $pluginCount = Sync-DirectoryFiles -SourceRoot (Join-Path $RepoRoot "plugins\harness-orchestrator") -DestRoot $TargetPluginDir -PruneExtra:$Prune

  New-Item -ItemType Directory -Force -Path $ScratchDir | Out-Null
  $TargetCli = Join-Path $ScratchDir "agent-monitor-cli.mjs"
  Copy-Item -LiteralPath (Join-Path $RepoRoot "scripts\agent-monitor-cli.mjs") -Destination $TargetCli -Force

  Write-Host "[OK] Plugin harness-orchestrator instalado ($pluginCount arquivos) em: $TargetPluginDir" -ForegroundColor Green
  Write-Host "[OK] CLI do Agent Monitor instalado em: $TargetCli" -ForegroundColor Green
}

Write-Host ""
Write-Host "Proximos passos:" -ForegroundColor Cyan
Write-Host "  1. Reinicie ou abra uma nova sessao no Antigravity para carregar skills, regras e hooks."
Write-Host "  2. Para consultar telemetria no terminal:"
Write-Host "     node `"$HOME\.gemini\antigravity\scratch\agent-monitor-cli.mjs`""
Write-Host "  3. Para abrir o Agent Monitor no navegador / VS Code Simple Browser:"
Write-Host "     node `"$ConfigRoot\plugins\harness-orchestrator\sidecars\agent_monitor\main.mjs`""
Write-Host "  4. Para abrir o cofre gratuito de memoria no Obsidian (Abrir pasta como um cofre):"
Write-Host "     $HOME\.gemini\antigravity\scratch\harness_memory"
