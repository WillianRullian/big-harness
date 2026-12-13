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
$ScratchCli = Join-Path $HOME ".gemini\antigravity\scratch\agent-monitor-cli.mjs"

if (-not $PluginOnly) {
  $LocalSkillsDir = Join-Path $ConfigRoot "skills"
  if (Test-Path $LocalSkillsDir) {
    $SkillDirs = Get-ChildItem $LocalSkillsDir -Directory
    foreach ($dir in $SkillDirs) {
      $skillMd = Join-Path $dir.FullName "SKILL.md"
      if (-not (Test-Path $skillMd)) { continue }

      $destSkillDir = Join-Path $RepoRoot "skills\$($dir.Name)"
      New-Item -ItemType Directory -Force -Path $destSkillDir | Out-Null

      $skillFiles = Get-ChildItem -LiteralPath $dir.FullName -File -Recurse -Force | Where-Object {
        $_.FullName -notmatch "[\\/]node_modules[\\/]" -and
        $_.Extension -notin @(".log", ".tmp")
      }
      foreach ($sf in $skillFiles) {
        $rel = $sf.FullName.Substring($dir.FullName.Length).TrimStart('\', '/')
        $target = Join-Path $destSkillDir $rel
        $parent = Split-Path -Parent $target
        if (-not (Test-Path -LiteralPath $parent)) {
          New-Item -ItemType Directory -Force -Path $parent | Out-Null
        }
        Copy-Item -LiteralPath $sf.FullName -Destination $target -Force
      }
    }
    Write-Host "[OK] Skills sincronizadas de: $LocalSkillsDir" -ForegroundColor Green
  }
}

if (-not $SkillsOnly) {
  $LocalPluginDir = Join-Path $ConfigRoot "plugins\harness-orchestrator"
  $DestPluginDir = Join-Path $RepoRoot "plugins\harness-orchestrator"
  if (Test-Path $LocalPluginDir) {
    New-Item -ItemType Directory -Force -Path $DestPluginDir | Out-Null
    $files = Get-ChildItem $LocalPluginDir -Recurse -File | Where-Object {
      $_.FullName -notmatch "[\\/]node_modules[\\/]" -and
      $_.Extension -notin @(".log", ".tmp") -and
      $_.Name -ne "telemetry_state.json"
    }
    foreach ($f in $files) {
      $rel = $f.FullName.Substring($LocalPluginDir.Length).TrimStart('\', '/')
      $target = Join-Path $DestPluginDir $rel
      $parent = Split-Path -Parent $target
      New-Item -ItemType Directory -Force -Path $parent | Out-Null
      Copy-Item -Path $f.FullName -Destination $target -Force
    }
    Write-Host "[OK] Plugin harness-orchestrator sincronizado de: $LocalPluginDir" -ForegroundColor Green
  }

  if (Test-Path $ScratchCli) {
    Copy-Item -Path $ScratchCli -Destination (Join-Path $RepoRoot "scripts\agent-monitor-cli.mjs") -Force
    Write-Host "[OK] CLI sincronizado de: $ScratchCli" -ForegroundColor Green
  }
}

Write-Host ""
Write-Host "Executando validacao..." -ForegroundColor Cyan
node (Join-Path $RepoRoot "scripts\validate.mjs")

Write-Host ""
Write-Host "Alteracoes detectadas no repositorio:" -ForegroundColor Cyan
git -C $RepoRoot status -s
git -C $RepoRoot diff --stat
