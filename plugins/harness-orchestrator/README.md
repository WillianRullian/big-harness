# Harness Orchestrator & Elite Subagents

Plugin global de orquestração para o Antigravity projetado para maximizar qualidade de engenharia e eficiência no consumo de tokens sob uma arquitetura **Orchestrator-First**.

## Componentes Incluídos

### 1. Regra Always-On (`rules/AGENTS.md`)
Define o protocolo global para que o agente principal atue como Arquiteto/Planejador/Orquestrador:
- Preservação extrema da janela de contexto (leitura massiva e varreduras amplas são delegadas).
- Higiene de saída de terminal e contratos estruturados de retorno.
- Matriz de delegação automática para subagentes, `run_workflow` e `swarm`.
- Portões de qualidade *Guides* (pré-ação) e *Sensors* (pós-ação).

### 2. Subagentes Especialistas (`agents/`)
- **`context-mapper`**: Explorador somente-leitura (`[read_file, run_command, search_web]`) que retorna mapas compactos de até ~400 palavras.
- **`design-architect`**: Planejador de Design Engineering & UI/UX (`[read_file, run_command, search_web]`) que incorpora `frontend-design`, `web-design-guidelines`, `presentation-deck` e `webapp-testing` para gerar Design Blueprints executáveis.
- **`3d-architect`**: Arquiteto 3D/CAD somente-leitura (`[read_file, run_command, search_web]`) para rascunhos `model-spec.json` low-poly, portão de aprovação, render PBR WebGL2 e trilhas Three.js/`build123d`/`manifold3d`/Blender.
- **`data-architect`**: Arquiteto de dados somente-leitura (`[read_file, run_command, search_web]`) para modelagem, migrations *expand-and-contract*, índices, prevenção de N+1 e seeds determinísticos.
- **`code-implementer`**: Executor cirúrgico (`[read_file, edit_file, write_file, run_command, manage_task]`) focado em escopo estrito e verificação local.
- **`test-engineer`**: Especialista em testes automatizados e casos de borda (`[read_file, edit_file, write_file, run_command, manage_task]`).
- **`code-reviewer`**: Sensor independente de revisão (`[read_file, run_command]`) que audita `git diff` e emite `APPROVED` ou `CHANGES_REQUESTED`.
- **`security-auditor`**: Auditor AppSec / OWASP (`[read_file, run_command, search_web]`).

### 3. Skill (`skills/orchestrator-playbook/SKILL.md`)
Playbook com padrões prontos para descoberta zero-noise, fan-out/fan-in paralelo via `run_workflow` com `model="flash"` e schemas JSON estritos, e pipeline `Implement -> Test -> Review`.

### 4. Telemetria, Agent Monitor & Relatórios (`hooks/` + `sidecars/agent_monitor/`)
- **`hooks/telemetry.mjs`**: Captura eventos de ciclo de vida, ferramenta atual, duração, erros e edições sem verificação por conversa isolada.
- **`sidecars/agent_monitor/`**: Painel ao vivo (`Agentes`, `Turnos` e `Relatórios`) que agrega sessões pai↔subagentes, acompanha a janela de contexto pós-`/compact`, identifica anti-padrões reais (ignorando docs/mídia e iterações multi-turno intencionais), cruza notas do cofre local **Obsidian** (`session-memory`) e exporta relatórios em Markdown/JSON para orientar melhorias no harness.

## Gerenciamento
Na UI do Antigravity, abra a página de customizações do plugin via `[harness-orchestrator](customization://harness-orchestrator)` para ativar, desativar ou inspecionar seus componentes.
