---
name: skill-creator
description: >-
  Use this skill when creating a new reusable Agent Skill, auditing or optimizing an
  existing SKILL.md, tuning trigger descriptions, or organizing scripts and references
  for the Antigravity harness (`~/.gemini/config/skills/` or `.agents/skills/`).
---

# Skill Creator & Optimizer

Design lean, reliable, token-efficient Agent Skills that trigger accurately and perform consistently across sessions.

## 1. Scope & Location Decision
- **Global skill** (`~/.gemini/config/skills/<skill-name>/SKILL.md`): Applies across all repositories on the machine. Keep descriptions sharp and stack-agnostic to avoid misfires.
- **Project skill** (`<repo>/.agents/skills/<skill-name>/SKILL.md`): Versioned in Git for repo-specific architectures, deployment runbooks, or domain conventions.
- **Plugin skill** (`~/.gemini/config/plugins/<plugin>/skills/<skill-name>/SKILL.md`): Use when bundling skills together with rules, subagents, hooks, or MCP servers.

## 2. Progressive Disclosure Architecture
Keep the main `SKILL.md` concise and scannable (target under ~150 lines):
```text
<skill-name>/
├── SKILL.md          # Core workflow, guardrails, and pointers
├── references/       # Detailed checklists, schemas, or API docs loaded only when needed
└── scripts/          # Deterministic helper scripts (prefer scripts over brittle shell chains)
```
- **No generic filler**: Do not restate basic programming advice the model already knows. Encode only repeatable workflows, non-obvious pitfalls, and strict quality gates.

## 3. Frontmatter & Trigger Calibration
```yaml
---
name: lowercase-kebab-case
description: >-
  Use this skill when [specific user intents, artifacts, or tasks].
  [Concrete outcome/capability]. Do not use for [explicit boundary if prone to overlap].
---
```
- `name` must match the parent folder name in lowercase kebab-case.
- `description` is the sole index read before activation: include specific trigger keywords and task boundaries so the skill neither under-triggers nor collides with sibling skills.

## 4. Verification & Evaluation Loop
Before finalizing a new or updated skill:
1. Validate YAML frontmatter parses cleanly (`name` and `description` present).
2. Test with 3–5 realistic prompts (positive triggers, negative non-triggers, and an edge case) to confirm activation accuracy and step clarity.
3. Trim redundant prose so the skill delivers maximum behavioral leverage per token.
