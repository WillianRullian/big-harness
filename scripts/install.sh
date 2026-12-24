#!/usr/bin/env bash
set -euo pipefail

SKILLS_ONLY=false
PLUGIN_ONLY=false
SKIP_VALIDATE=false
PRUNE=false
CONFIG_ROOT="${CONFIG_ROOT:-$HOME/.gemini/config}"

for arg in "$@"; do
  case "$arg" in
    --skills-only) SKILLS_ONLY=true ;;
    --plugin-only) PLUGIN_ONLY=true ;;
    --skip-validate) SKIP_VALIDATE=true ;;
    --prune) PRUNE=true ;;
    *)
      echo "Opcao desconhecida: $arg" >&2
      echo "Uso: $0 [--skills-only | --plugin-only] [--skip-validate] [--prune]" >&2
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

sync_dir_files() {
  local src_root="$1"
  local dst_root="$2"
  mkdir -p "$dst_root"

  (
    cd "$src_root"
    find . -type f | while IFS= read -r rel; do
      local rel_clean="${rel#./}"
      mkdir -p "$dst_root/$(dirname "$rel_clean")"
      cp "$src_root/$rel_clean" "$dst_root/$rel_clean"
    done
  )

  if [ "$PRUNE" = true ] && [ -d "$dst_root" ]; then
    (
      cd "$dst_root"
      find . -type f | while IFS= read -r rel; do
        local rel_clean="${rel#./}"
        if [ ! -f "$src_root/$rel_clean" ]; then
          rm -f "$dst_root/$rel_clean"
        fi
      done
    )
  fi
}

if [ "$SKIP_VALIDATE" = false ]; then
  echo "Validando repositorio antes da instalacao..."
  node "$REPO_ROOT/scripts/validate.mjs"
fi

if [ "$PLUGIN_ONLY" = false ]; then
  TARGET_SKILLS="$CONFIG_ROOT/skills"
  mkdir -p "$TARGET_SKILLS"
  COUNT=0
  for dir in "$REPO_ROOT/skills"/*/; do
    [ -d "$dir" ] || continue
    name="$(basename "$dir")"
    sync_dir_files "${dir%/}" "$TARGET_SKILLS/$name"
    COUNT=$((COUNT + 1))
  done

  if [ "$PRUNE" = true ]; then
    for existing in "$TARGET_SKILLS"/*/; do
      [ -d "$existing" ] || continue
      ename="$(basename "$existing")"
      if [ ! -d "$REPO_ROOT/skills/$ename" ]; then
        rm -rf "$existing"
      fi
    done
  fi

  echo "[OK] $COUNT skills globais instaladas em: $TARGET_SKILLS"

  MEMORY_VAULT_SCRIPT="$REPO_ROOT/skills/session-memory/scripts/memory-vault.mjs"
  if [ -f "$MEMORY_VAULT_SCRIPT" ]; then
    node "$MEMORY_VAULT_SCRIPT" init
  fi
fi

if [ "$SKILLS_ONLY" = false ]; then
  TARGET_PLUGIN="$CONFIG_ROOT/plugins/harness-orchestrator"
  sync_dir_files "$REPO_ROOT/plugins/harness-orchestrator" "$TARGET_PLUGIN"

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
echo "  4. Cofre gratuito de memoria no Obsidian: $SCRATCH_DIR/harness_memory"
