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
SCRATCH_DIR="$HOME/.gemini/antigravity/scratch"

if [ "$PLUGIN_ONLY" = false ]; then
  TARGET_SKILLS="$CONFIG_ROOT/skills"
  mkdir -p "$TARGET_SKILLS"
  cp -R "$REPO_ROOT/skills/"* "$TARGET_SKILLS/"
  COUNT=$(find "$REPO_ROOT/skills" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')
  echo "[OK] $COUNT skills globais instaladas em: $TARGET_SKILLS"
fi

if [ "$SKILLS_ONLY" = false ]; then
  TARGET_PLUGIN="$CONFIG_ROOT/plugins/harness-orchestrator"
  mkdir -p "$TARGET_PLUGIN"
  cp -R "$REPO_ROOT/plugins/harness-orchestrator/"* "$TARGET_PLUGIN/"

  mkdir -p "$SCRATCH_DIR"
  cp "$REPO_ROOT/scripts/agent-monitor-cli.mjs" "$SCRATCH_DIR/agent-monitor-cli.mjs"
  echo "[OK] Plugin harness-orchestrator instalado em: $TARGET_PLUGIN"
  echo "[OK] CLI do Agent Monitor instalado em: $SCRATCH_DIR/agent-monitor-cli.mjs"
fi

echo ""
echo "Proximos passos:"
echo "  1. Reinicie ou abra uma nova sessao no Antigravity para carregar skills, regras e hooks."
echo "  2. Telemetria no terminal: node \"$SCRATCH_DIR/agent-monitor-cli.mjs\""
echo "  3. Servidor standalone do Agent Monitor: node \"$CONFIG_ROOT/plugins/harness-orchestrator/sidecars/agent_monitor/main.mjs\""
