#!/usr/bin/env bash
set -euo pipefail

SKILLS_ONLY=false
PLUGIN_ONLY=false
CONFIG_ROOT="${CONFIG_ROOT:-$HOME/.gemini/config}"

for arg in "$@"; do
  case "$arg" in
    --skills-only) SKILLS_ONLY=true ;;
    --plugin-only) PLUGIN_ONLY=true ;;
    *)
      echo "Opcao desconhecida: $arg" >&2
      echo "Uso: $0 [--skills-only | --plugin-only]" >&2
      exit 1
      ;;
  esac
done

if [ "$SKILLS_ONLY" = true ] && [ "$PLUGIN_ONLY" = true ]; then
  echo "Use apenas uma flag por vez: --skills-only ou --plugin-only." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SCRATCH_CLI="$HOME/.gemini/antigravity/scratch/agent-monitor-cli.mjs"

if [ "$PLUGIN_ONLY" = false ] && [ -d "$CONFIG_ROOT/skills" ]; then
  for dir in "$CONFIG_ROOT/skills"/*/; do
    [ -d "$dir" ] || continue
    [ -f "${dir}SKILL.md" ] || continue
    name="$(basename "$dir")"
    mkdir -p "$REPO_ROOT/skills/$name"
    (
      cd "${dir%/}"
      find . -type f \
        ! -path '*/node_modules/*' \
        ! -name '*.log' \
        ! -name '*.tmp' | while IFS= read -r rel; do
          rel_clean="${rel#./}"
          mkdir -p "$REPO_ROOT/skills/$name/$(dirname "$rel_clean")"
          cp "$rel_clean" "$REPO_ROOT/skills/$name/$rel_clean"
        done
    )
  done
  echo "[OK] Skills sincronizadas de: $CONFIG_ROOT/skills"
fi

if [ "$SKILLS_ONLY" = false ]; then
  if [ -d "$CONFIG_ROOT/plugins/harness-orchestrator" ]; then
    mkdir -p "$REPO_ROOT/plugins/harness-orchestrator"
    (
      cd "$CONFIG_ROOT/plugins/harness-orchestrator"
      find . -type f \
        ! -path '*/node_modules/*' \
        ! -name '*.log' \
        ! -name '*.tmp' \
        ! -name 'telemetry_state.json' | while IFS= read -r rel; do
          rel_clean="${rel#./}"
          mkdir -p "$REPO_ROOT/plugins/harness-orchestrator/$(dirname "$rel_clean")"
          cp "$rel_clean" "$REPO_ROOT/plugins/harness-orchestrator/$rel_clean"
        done
    )
    echo "[OK] Plugin harness-orchestrator sincronizado de: $CONFIG_ROOT/plugins/harness-orchestrator"
  fi

  if [ -f "$SCRATCH_CLI" ]; then
    cp "$SCRATCH_CLI" "$REPO_ROOT/scripts/agent-monitor-cli.mjs"
    echo "[OK] CLI sincronizado de: $SCRATCH_CLI"
  fi
fi

echo ""
echo "Executando validacao..."
node "$REPO_ROOT/scripts/validate.mjs"

echo ""
echo "Alteracoes detectadas no repositorio:"
git -C "$REPO_ROOT" status -s
git -C "$REPO_ROOT" diff --stat
