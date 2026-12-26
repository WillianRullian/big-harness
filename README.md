# big-harness

Harness pessoal para agentes de IA com arquitetura **Orchestrator-First**, preservação rigorosa da janela de contexto, **18 skills curadas e 100% offline**, **7 subagentes especialistas**, **hooks de telemetria**, analisador de traces, **cofre local gratuito compatível com Obsidian** e painel ao vivo **Agent & Token Monitor**.

---

## Visão Geral da Arquitetura

- **Orchestrator-First (`rules/AGENTS.md`)**: O modelo mais inteligente atua como Arquiteto, Planejador e Orquestrador — delegando descoberta ampla de código, execuções paralelas, testes e revisões para subagentes e workflows em lote, mantendo o contexto principal limpo e econômico.
- **Carregamento Progressivo (`skills/`)**: Cada skill segue o padrão aberto (`agentskills.io`) com frontmatter `SKILL.md` enxuto, carregando apenas metadados no início da sessão e o procedimento completo sob demanda.
- **Portões *Guides* & *Sensors***: Especificação/TDD antes de codificar (*Guides*) + validação empírica de build/testes e auditoria independente de `git diff` antes de encerrar (*Sensors*).
- **Telemetria em Tempo Real (`hooks.json` + `sidecars/agent_monitor/`)**: Rastreia agentes ativos, fase atual (Planner vs. Executor), modelo utilizado, velocidade (`tok/s`) e consumo acumulado de tokens (Input, Cache, Output).

---

## Catálogo de Skills (18 Skills)

### 1. Core de Engenharia de Software
| Skill | Descrição | Arquivo |
| :--- | :--- | :--- |
| **`systematic-debugging`** | Protocolo em 4 fases para diagnóstico de causa-raiz antes de editar código. | [SKILL.md](./skills/systematic-debugging/SKILL.md) |
| **`test-driven-development`** | Ciclo estrito Red-Green-Refactor para comportamento e casos de borda. | [SKILL.md](./skills/test-driven-development/SKILL.md) |
| **`verification-before-completion`** | Gate pós-ação exigindo build, testes, linter e higiene do diff comprovados. | [SKILL.md](./skills/verification-before-completion/SKILL.md) |
| **`code-simplifier`** | Refatoração para reduzir complexidade e remover código morto sem alterar comportamento. | [SKILL.md](./skills/code-simplifier/SKILL.md) |

### 2. Arquitetura de Agentes & LLM Harness
| Skill | Descrição | Arquivo |
| :--- | :--- | :--- |
| **`agent-harness-architecture`** | Engenharia de contexto, *Guides* vs. *Sensors*, design de MCP/ferramentas e sandbox. | [SKILL.md](./skills/agent-harness-architecture/SKILL.md) |
| **`llm-eval-and-rag`** | Contratos por schema, RAG híbrido com reranking e harnesses de avaliação (evals). | [SKILL.md](./skills/llm-eval-and-rag/SKILL.md) |
| **`orchestrator-playbook`** | Playbook de delegação econômica, `run_workflow` paralelo com schemas JSON e `swarm`. | [SKILL.md](./plugins/harness-orchestrator/skills/orchestrator-playbook/SKILL.md) |

### 3. Full-Stack, UI/UX & Web Testing
| Skill | Descrição | Arquivo |
| :--- | :--- | :--- |
| **`frontend-design`** | Direção visual intencional, disciplina anti-slop, `DESIGN.md`, tipografia e motion *compositor-only*. | [SKILL.md](./skills/frontend-design/SKILL.md) |
| **`web-design-guidelines`** | HTML semântico, acessibilidade (a11y/ARIA/foco), performance de renderização e SEO técnico. | [SKILL.md](./skills/web-design-guidelines/SKILL.md) |
| **`webapp-testing`** | Validação ponta a ponta em navegador real (console, rede, fluxos e layout). | [SKILL.md](./skills/webapp-testing/SKILL.md) |

### 4. Ferramentas, Documentação & Meta-Skills
| Skill | Descrição | Arquivo |
| :--- | :--- | :--- |
| **`mcp-builder`** | Engenharia de servidores MCP *agent-centric* em 4 fases (TypeScript / Python FastMCP). | [SKILL.md](./skills/mcp-builder/SKILL.md) |
| **`skill-creator`** | Criação, calibração de gatilhos (`description`) e avaliação de novas skills. | [SKILL.md](./skills/skill-creator/SKILL.md) |
| **`doc-coauthoring`** | Coautoria estruturada em 3 estágios para RFCs, PRDs, ADRs e especificações técnicas. | [SKILL.md](./skills/doc-coauthoring/SKILL.md) |
| **`document-processing`** | Geração, extração e verificação programática de PDF, DOCX, XLSX e PPTX. | [SKILL.md](./skills/document-processing/SKILL.md) |
| **`presentation-deck`** | Arquitetura *spec-first* (`deck-spec.json`) com 5 templates modernos anti-AI (`modern-templates.md`), 8 arquétipos assimétricos, sensor de ritmo/anti-slop e Web Deck / PPTX editável. | [SKILL.md](./skills/presentation-deck/SKILL.md) |
| **`api-and-database-design`** | Contratos REST/RPC idempotentes, migrations *expand-and-contract*, índices, prevenção de N+1 e sensor [`audit-sql-migrations.mjs`](./skills/api-and-database-design/scripts/audit-sql-migrations.mjs). | [SKILL.md](./skills/api-and-database-design/SKILL.md) |
| **`git-and-release-hygiene`** | Conventional Commits granulares, auditoria pré-push de segredos/PII ([`audit-diff.mjs`](./skills/git-and-release-hygiene/scripts/audit-diff.mjs)), SemVer e checklist de release. | [SKILL.md](./skills/git-and-release-hygiene/SKILL.md) |
| **`session-memory`** | Memória persistente entre chats em cofre Markdown local compatível com Obsidian gratuito (zero MCP externo) via [`memory-vault.mjs`](./skills/session-memory/scripts/memory-vault.mjs). | [SKILL.md](./skills/session-memory/SKILL.md) |

---

## Plugin `harness-orchestrator`

Empacotado em [`plugins/harness-orchestrator/`](./plugins/harness-orchestrator/README.md):

- **Regra Global Always-On**: [`rules/AGENTS.md`](./plugins/harness-orchestrator/rules/AGENTS.md)
- **7 Subagentes Especialistas (`agents/`)**:

| Subagente | Papel no Harness | Permissões (`tools`) |
| :--- | :--- | :--- |
| **`context-mapper`** | Explorador somente-leitura; devolve mapas compactos (até ~400 palavras). | `read_file`, `run_command`, `search_web` |
| **`design-architect`** | Planejador de Design Engineering & UI/UX; gera Design Blueprints completos antes da implementação. | `read_file`, `run_command`, `search_web` |
| **`data-architect`** | Arquiteto de dados somente-leitura; gera Data Architecture Blueprints (*expand-and-contract*, índices, N+1, seeds). | `read_file`, `run_command`, `search_web` |
| **`code-implementer`** | Executor cirúrgico focado em escopo estrito e verificação local. | `read_file`, `edit_file`, `write_file`, `run_command`, `manage_task` |
| **`test-engineer`** | Criação e execução de suítes de testes e cobertura de bordas. | `read_file`, `edit_file`, `write_file`, `run_command`, `manage_task` |
| **`code-reviewer`** | Sensor independente de `git diff` (`APPROVED` / `CHANGES_REQUESTED`). | `read_file`, `run_command` |
| **`security-auditor`** | Auditor AppSec/OWASP com severidade, vetor e remediação. | `read_file`, `run_command`, `search_web` |

- **Telemetria & Agent Monitor (`v1.4.1`)**:
  - Hooks ([`hooks.json`](./plugins/harness-orchestrator/hooks.json) + [`hooks/telemetry.mjs`](./plugins/harness-orchestrator/hooks/telemetry.mjs)) capturam duração em ms, ferramenta atual, erros, contagens de edição/verificação (ignorando docs/assets), delegações, modelo ativo e criam rascunhos automáticos de memória no evento `Stop` (para sessões raiz com `>= 5` invocações, sem sobrescrever notas existentes).
  - Painel Sidecar UI ([`sidecars/agent_monitor/`](./plugins/harness-orchestrator/sidecars/agent_monitor/index.html)) com alto contraste (Light/Dark), atualização automática a cada 1,5s, monitoramento da janela de contexto pós-`/compact` e aba **Relatórios** com integração ao cofre **Obsidian** (nota de sessão em 1 clique, supressão transparente de falsos positivos por contexto e espelhamento de relatórios em `scratch/harness_memory/reports/`).

---

## Como Instalar em Outras Máquinas

### Opção A — Ambiente Completo no Antigravity (Windows PowerShell)
Instala as **17 skills globais** (+ `orchestrator-playbook` no plugin = **18 skills** no total) + o plugin **`harness-orchestrator`** + o **CLI do Agent Monitor** + inicializa o **cofre local gratuito do Obsidian** em `~/.gemini/antigravity/scratch/harness_memory`:

```powershell
git clone https://github.com/WillianRullian/big-harness.git
cd big-harness
.\scripts\install.ps1
```

Flags opcionais:
- Apenas as skills: `.\scripts\install.ps1 -SkillsOnly`
- Apenas o plugin + monitor: `.\scripts\install.ps1 -PluginOnly`

### Opção B — Ambiente Completo no Antigravity (macOS / Linux)
```bash
git clone https://github.com/WillianRullian/big-harness.git
cd big-harness
bash ./scripts/install.sh
```

Flags opcionais:
- Apenas as skills: `bash ./scripts/install.sh --skills-only`
- Apenas o plugin + monitor: `bash ./scripts/install.sh --plugin-only`

### Opção C — Somente Skills via CLI Aberto (`Claude Code`, `Cursor`, `Codex`, `Antigravity`)
```bash
npx skills add WillianRullian/big-harness
```

---

## Como Usar o Agent Monitor

1. **No Antigravity (Sidecar UI):** Abra a página do plugin em Customizations (`harness-orchestrator`) ou clique na pílula do painel lateral **Agent & Token Monitor**.
2. **No VS Code / Navegador (Modo Standalone):**
   ```powershell
   node "$HOME\.gemini\config\plugins\harness-orchestrator\sidecars\agent_monitor\main.mjs"
   ```
   Abra `http://127.0.0.1:4789` no navegador ou via `Simple Browser: Show` no VS Code.
3. **No Terminal (CLI):**
   ```powershell
   node "$HOME\.gemini\antigravity\scratch\agent-monitor-cli.mjs"
   node "$HOME\.gemini\antigravity\scratch\agent-monitor-cli.mjs" --report
   ```

---

## Como Atualizar nas Outras Máquinas

Dentro do clone do repositório:
```bash
git pull origin main
```
Em seguida, re-execute `.\scripts\install.ps1` (Windows) ou `bash ./scripts/install.sh` (macOS/Linux).

---

## Fluxo de Evolução e Versionamento (Workspace Antigravity)

Para evoluir suas skills, subagentes e o Agent Monitor continuamente:

1. **Abra este diretório como Workspace/Projeto ativo** no Antigravity (ou no VS Code):
   - A regra [`AGENTS.md`](./AGENTS.md) é carregada automaticamente para orientar edições e commits.
   - O hook nativo [`.agents/hooks.json`](./.agents/hooks.json) valida o repositório automaticamente antes de qualquer `git commit` executado pelo agente (100% em Node.js).
2. **Validação manual, auditoria de contexto/gatilhos, testes e análise de traces a qualquer momento**:
   ```bash
   node ./scripts/validate.mjs
   node ./scripts/audit-skills.mjs
   node --test ./scripts/tests/*.test.mjs
   node ./scripts/analyze-traces.mjs
   node ./scripts/analyze-traces.mjs --limit 10 --markdown
   node ./scripts/analyze-traces.mjs --limit 10 --export
   node ./scripts/analyze-traces.mjs --backfill-memory
   ```
3. **Puxar alterações feitas direto em `$HOME/.gemini/config/` para o repositório**:
   - Windows: `.\scripts\sync-from-local.ps1`
   - macOS/Linux: `bash ./scripts/sync-from-local.sh`
4. **Aplicar edições do repositório no ambiente local**:
   - Windows: `.\scripts\install.ps1`
   - macOS/Linux: `bash ./scripts/install.sh`
5. **Hook Git tradicional opcional (terminais externos / macOS / Linux)**:
   ```bash
   git config core.hooksPath .githooks
   ```
   *(No Windows dentro do sandbox do Antigravity, mantenha `core.hooksPath` desativado e confie no gate nativo `.agents/hooks.json`, pois hooks MSYS2/Git Bash são bloqueados pelo AppContainer sandbox.)*
