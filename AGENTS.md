# Regras do Workspace `big-harness`

Este repositório é a **fonte da verdade** para suas skills globais e para o plugin `harness-orchestrator` no Antigravity.

## Fluxo Oficial de Evolução

1. **Editar ou Sincronizar**:
   - Para novas evoluções, edite diretamente os arquivos em `skills/` ou `plugins/harness-orchestrator/` neste workspace.
   - Se tiver feito ajustes diretamente em `$HOME/.gemini/config/`, traga-os para este repositório antes de comitar:
     - Windows: `.\scripts\sync-from-local.ps1`
     - macOS/Linux: `bash ./scripts/sync-from-local.sh`
2. **Validar Antes de Aplicar ou Comitar (Sensor)**:
   - Execute `node ./scripts/validate.mjs` para verificar frontmatter YAML, JSONs, regra `rules/AGENTS.md` (sem frontmatter), sintaxe JS/MJS, contraste/IDs do Agent Monitor e ausência de vazamentos.
   - Neste workspace, o hook nativo `.agents/hooks.json` (`PreToolUse` via `scripts/pre-commit-gate.mjs`) também executa essa validação automaticamente antes de qualquer `git commit`.
3. **Aplicar no Ambiente Local**:
   - Windows: `.\scripts\install.ps1`
   - macOS/Linux: `bash ./scripts/install.sh`
4. **Convenção de Versionamento**:
   - Use Conventional Commits (`feat(skills):`, `fix(monitor):`, `feat(plugin):`, `feat(scripts):`, `docs:`).
   - Ao criar ou atualizar skills, mantenha **1 commit individual por skill** para preservar histórico granular.
5. **Segurança e Higiene**:
   - Nunca versione segredos, tokens, arquivos de estado/runtime (`telemetry_state.json`, `config.json`, `transcript*.jsonl`) nem caminhos pessoais absolutos (sempre use `$HOME` ou `~`).
