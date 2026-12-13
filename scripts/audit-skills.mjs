import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = process.env.HARNESS_VALIDATE_ROOT
  ? resolve(process.env.HARNESS_VALIDATE_ROOT)
  : resolve(__dirname, '..');

const STOP_WORDS = new Set([
  'use', 'this', 'skill', 'when', 'for', 'with', 'and', 'the', 'or', 'to', 'of',
  'in', 'on', 'any', 'before', 'after', 'subagent', 'invoke', 'read', 'only',
  'specialist', 'enforces', 'guides', 'focuses', 'creating', 'building',
  'designing', 'auditing', 'testing', 'implementing', 'modifying', 'using',
  'files', 'code', 'agent', 'agents', 'also', 'via', 'from', 'into', 'over',
  'that', 'your', 'all', 'its', 'more', 'other', 'new', 'produce', 'return',
  'without', 'strict', 'scripts', 'checks', 'verify', 'ensure', 'ensures',
]);

function extractFrontmatterBlock(raw) {
  const m = raw.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n)/);
  return m ? m[1] : '';
}

function extractField(fm, key) {
  const lines = fm.split(/\r?\n/);
  const keyRe = new RegExp(`^${key}:\\s*(.*)$`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(keyRe);
    if (!m) continue;
    const inlineVal = m[1].trim();
    if (/^[>|][+-]?$/.test(inlineVal)) {
      const block = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s+/.test(lines[j])) block.push(lines[j].trim());
        else if (lines[j].trim() === '') block.push('');
        else break;
      }
      return block.join(' ').trim();
    }
    return inlineVal.replace(/^['"]|['"]$/g, '').trim();
  }
  return '';
}

function tokenizeDescription(text) {
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/`[^`]+`/g, ' ')
    .match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || [];
  const out = new Set();
  for (const tok of tokens) {
    for (const part of tok.split('-')) {
      if (part.length >= 3 && !STOP_WORDS.has(part)) out.add(part);
    }
  }
  return out;
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return { score: 0, shared: [] };
  const shared = [];
  for (const item of setA) {
    if (setB.has(item)) shared.push(item);
  }
  const unionSize = setA.size + setB.size - shared.length;
  return {
    score: unionSize > 0 ? Number((shared.length / unionSize).toFixed(3)) : 0,
    shared: shared.sort(),
  };
}

function computeOverlaps(items, threshold) {
  const pairs = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      const { score, shared } = jaccardSimilarity(a.tokens, b.tokens);
      if (shared.length > 0) {
        pairs.push({ a: a.name, b: b.name, score, shared, flagged: score >= threshold });
      }
    }
  }
  pairs.sort((x, y) => y.score - x.score || x.a.localeCompare(y.a));
  return pairs;
}

function collectMarkdownFiles(repoRoot) {
  const skills = [];
  const agents = [];
  const linkDocs = [];
  let alwaysOnBytes = 0;
  let alwaysOnWords = 0;
  const breakdown = [];

  function addBudgetItem(label, text) {
    const bytes = Buffer.byteLength(text, 'utf-8');
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    alwaysOnBytes += bytes;
    alwaysOnWords += words;
    breakdown.push({ label, bytes, words, estTokens: Math.ceil(bytes / 4) });
  }

  for (const readmeRel of ['README.md', join('plugins', 'harness-orchestrator', 'README.md')]) {
    const p = join(repoRoot, readmeRel);
    if (existsSync(p)) linkDocs.push(p);
  }

  const globalSkillsDir = join(repoRoot, 'skills');
  if (existsSync(globalSkillsDir)) {
    for (const entry of readdirSync(globalSkillsDir)) {
      const sp = join(globalSkillsDir, entry, 'SKILL.md');
      if (!existsSync(sp)) continue;
      linkDocs.push(sp);
      const raw = readFileSync(sp, 'utf-8');
      const fm = extractFrontmatterBlock(raw);
      addBudgetItem(`skill:${entry}`, fm);
      const name = extractField(fm, 'name') || entry;
      const desc = extractField(fm, 'description');
      skills.push({ name, path: relative(repoRoot, sp), tokens: tokenizeDescription(desc) });
    }
  }

  const pluginsDir = join(repoRoot, 'plugins');
  if (existsSync(pluginsDir)) {
    for (const pName of readdirSync(pluginsDir)) {
      const pDir = join(pluginsDir, pName);
      if (!statSync(pDir).isDirectory()) continue;

      const pReadme = join(pDir, 'README.md');
      if (existsSync(pReadme) && !linkDocs.includes(pReadme)) linkDocs.push(pReadme);

      const rulesPath = join(pDir, 'rules', 'AGENTS.md');
      if (existsSync(rulesPath)) {
        addBudgetItem(`rules:${pName}/AGENTS.md`, readFileSync(rulesPath, 'utf-8'));
      }

      const pSkillsDir = join(pDir, 'skills');
      if (existsSync(pSkillsDir)) {
        for (const entry of readdirSync(pSkillsDir)) {
          const sp = join(pSkillsDir, entry, 'SKILL.md');
          if (!existsSync(sp)) continue;
          linkDocs.push(sp);
          const raw = readFileSync(sp, 'utf-8');
          const fm = extractFrontmatterBlock(raw);
          addBudgetItem(`plugin-skill:${entry}`, fm);
          const name = extractField(fm, 'name') || entry;
          const desc = extractField(fm, 'description');
          skills.push({ name, path: relative(repoRoot, sp), tokens: tokenizeDescription(desc) });
        }
      }

      const pAgentsDir = join(pDir, 'agents');
      if (existsSync(pAgentsDir)) {
        for (const file of readdirSync(pAgentsDir)) {
          if (!file.endsWith('.md')) continue;
          const ap = join(pAgentsDir, file);
          const raw = readFileSync(ap, 'utf-8');
          const fm = extractFrontmatterBlock(raw);
          addBudgetItem(`agent:${file.replace(/\.md$/, '')}`, fm);
          const name = extractField(fm, 'name') || file.replace(/\.md$/, '');
          const desc = extractField(fm, 'description');
          agents.push({ name, path: relative(repoRoot, ap), tokens: tokenizeDescription(desc) });
        }
      }
    }
  }

  return {
    skills,
    agents,
    linkDocs,
    budget: {
      totalBytes: alwaysOnBytes,
      totalWords: alwaysOnWords,
      estimatedTokens: Math.ceil(alwaysOnBytes / 4),
      breakdown,
    },
  };
}

function checkInternalLinks(repoRoot, docPaths) {
  const brokenLinks = [];
  let checkedCount = 0;

  for (const docPath of docPaths) {
    const raw = readFileSync(docPath, 'utf-8')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/`[^`\n]+`/g, '');

    for (const m of raw.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
      const target = m[2].trim();
      if (
        !target ||
        target.startsWith('#') ||
        target.startsWith('~/') ||
        /^(https?|mailto|customization|sidecar):/i.test(target)
      ) {
        continue;
      }

      const cleanTarget = target.split('#')[0].split('?')[0];
      if (!cleanTarget) continue;
      checkedCount += 1;
      const resolvedTarget = resolve(dirname(docPath), cleanTarget);
      if (!existsSync(resolvedTarget)) {
        brokenLinks.push({
          source: relative(repoRoot, docPath),
          target,
        });
      }
    }
  }

  return { checkedCount, brokenLinks };
}

export function auditSkills(repoRoot = DEFAULT_ROOT, options = {}) {
  const maxAlwaysOnBytes = Number(options.maxAlwaysOnBytes) || 16384;
  const warnAlwaysOnBytes = Number(options.warnAlwaysOnBytes) || 13500;
  const overlapThreshold = Number(options.overlapThreshold) || 0.45;
  const strict = Boolean(options.strict);

  const errors = [];
  const warnings = [];

  const { skills, agents, linkDocs, budget } = collectMarkdownFiles(repoRoot);
  if (budget.totalBytes > maxAlwaysOnBytes) {
    errors.push(
      `Always-on context budget exceeded: ${budget.totalBytes} B (> ${maxAlwaysOnBytes} B limit, ~${budget.estimatedTokens} tokens)`
    );
  } else if (budget.totalBytes > warnAlwaysOnBytes) {
    warnings.push(
      `Always-on context approaching cap: ${budget.totalBytes} B / ${maxAlwaysOnBytes} B (~${budget.estimatedTokens} tokens)`
    );
  }

  const skillOverlaps = computeOverlaps(skills, overlapThreshold);
  const agentOverlaps = computeOverlaps(agents, overlapThreshold);
  for (const pair of [...skillOverlaps, ...agentOverlaps]) {
    if (pair.flagged) {
      const msg = `High trigger overlap (${pair.score}): "${pair.a}" vs "${pair.b}" [shared: ${pair.shared.join(', ')}]`;
      if (strict) errors.push(msg);
      else warnings.push(msg);
    }
  }

  const linkReport = checkInternalLinks(repoRoot, linkDocs);
  for (const b of linkReport.brokenLinks) {
    errors.push(`Broken internal link in ${b.source}: ${b.target}`);
  }

  return {
    repoRoot,
    skillsCount: skills.length,
    agentsCount: agents.length,
    budget: {
      ...budget,
      maxAlwaysOnBytes,
    },
    linksChecked: linkReport.checkedCount,
    brokenLinks: linkReport.brokenLinks,
    topSkillOverlaps: skillOverlaps.slice(0, 5),
    topAgentOverlaps: agentOverlaps.slice(0, 5),
    warnings,
    errors,
    ok: errors.length === 0,
  };
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--max-always-on-bytes' && argv[i + 1]) opts.maxAlwaysOnBytes = Number(argv[++i]);
    else if (arg === '--overlap-threshold' && argv[i + 1]) opts.overlapThreshold = Number(argv[++i]);
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  const report = auditSkills(DEFAULT_ROOT, opts);

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  }

  console.log('========================================================================');
  console.log(` HARNESS SKILLS & CONTEXT BUDGET AUDIT (${report.skillsCount} skills, ${report.agentsCount} agents)`);
  console.log('========================================================================');
  console.log(
    `Always-On Budget : ${report.budget.totalBytes} / ${report.budget.maxAlwaysOnBytes} B ` +
    `(${report.budget.totalWords} words, ~${report.budget.estimatedTokens} est. tokens)`
  );
  console.log(`Internal Links   : ${report.linksChecked} checked, ${report.brokenLinks.length} broken`);

  if (report.topSkillOverlaps.length > 0) {
    console.log('Top Skill Overlaps:');
    for (const p of report.topSkillOverlaps) {
      console.log(`  - ${p.a} <-> ${p.b}: ${p.score} (${p.shared.join(', ')})`);
    }
  }

  for (const w of report.warnings) {
    console.warn(`[WARN] ${w}`);
  }
  if (!report.ok) {
    console.error(`[FAIL] audit-skills failed (${report.errors.length} error(s)):`);
    for (const e of report.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log('[OK] audit-skills passed (0 errors).');
}
