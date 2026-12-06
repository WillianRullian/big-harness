import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const VALID_THEMES = new Set([
  'executive-minimal',
  'technical-dark',
  'editorial-warm',
  'data-slate',
  'product-launch',
  'academic-clean',
]);

const VALID_ROLES = new Set([
  'cover',
  'agenda',
  'executive-summary',
  'kpi-grid',
  'trend-chart',
  'comparison',
  'framework',
  'architecture-flow',
  'roadmap',
  'case-study',
  'risk-matrix',
  'closing',
]);

const LIMITS = {
  titleMax: 75,
  subtitleMax: 140,
  bulletsMax: 5,
  bulletCharMax: 120,
  kpisMax: 6,
};

const PLACEHOLDER_RE = /\b(TODO|TBD|Lorem ipsum)\b|\[Insert\b[^\]]*\]|感谢阅读/i;

const specArg = process.argv[2];
if (!specArg) {
  console.error('Usage: node validate-deck-spec.mjs <path-to-deck-spec.json>');
  process.exit(1);
}

const specPath = resolve(specArg);
if (!existsSync(specPath)) {
  console.error(`[FAIL] File not found: ${specPath}`);
  process.exit(1);
}

let spec;
try {
  const raw = readFileSync(specPath, 'utf-8').replace(/^\uFEFF/, '');
  spec = JSON.parse(raw);
} catch (err) {
  console.error(`[FAIL] Invalid JSON in ${specPath}: ${err.message}`);
  process.exit(1);
}

const errors = [];
const warnings = [];

function checkTextPlaceholders(value, location) {
  if (typeof value === 'string') {
    const match = value.match(PLACEHOLDER_RE);
    if (match) {
      errors.push(`${location}: contains placeholder/residual text "${match[0]}"`);
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, idx) => checkTextPlaceholders(item, `${location}[${idx}]`));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      checkTextPlaceholders(v, `${location}.${k}`);
    }
  }
}

if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
  errors.push('Root JSON value must be an object');
} else {
  if (typeof spec.title !== 'string' || !spec.title.trim()) {
    errors.push('Top-level "title" must be a non-empty string');
  }
  if (typeof spec.language !== 'string' || !spec.language.trim()) {
    errors.push('Top-level "language" must be a non-empty string (e.g. "pt-BR", "en")');
  }
  if (typeof spec.theme !== 'string' || !spec.theme.trim()) {
    errors.push('Top-level "theme" must be a non-empty string');
  } else if (!VALID_THEMES.has(spec.theme)) {
    warnings.push(`Unknown theme "${spec.theme}" (standard themes: ${[...VALID_THEMES].join(', ')})`);
  }

  if (!Array.isArray(spec.slides) || spec.slides.length === 0) {
    errors.push('Top-level "slides" must be a non-empty array');
  } else {
    const seenIds = new Set();
    spec.slides.forEach((slide, idx) => {
      const label = `slide #${idx + 1}`;
      if (!slide || typeof slide !== 'object' || Array.isArray(slide)) {
        errors.push(`${label}: must be an object`);
        return;
      }

      const id = typeof slide.id === 'string' ? slide.id.trim() : '';
      if (!id) {
        errors.push(`${label}: missing non-empty "id"`);
      } else if (seenIds.has(id)) {
        errors.push(`${label}: duplicate slide id "${id}"`);
      } else {
        seenIds.add(id);
      }

      const role = typeof slide.role === 'string' ? slide.role.trim() : '';
      if (!VALID_ROLES.has(role)) {
        errors.push(`${label} (${id || 'no-id'}): invalid role "${role}". Valid roles: ${[...VALID_ROLES].join(', ')}`);
      }

      const title = typeof slide.title === 'string' ? slide.title.trim() : '';
      if (!title) {
        errors.push(`${label} (${id || 'no-id'}): missing non-empty "title"`);
      } else if (title.length > LIMITS.titleMax) {
        errors.push(`${label} (${id || 'no-id'}): title exceeds ${LIMITS.titleMax} chars (${title.length})`);
      }

      if (typeof slide.subtitle === 'string' && slide.subtitle.trim().length > LIMITS.subtitleMax) {
        errors.push(`${label} (${id || 'no-id'}): subtitle exceeds ${LIMITS.subtitleMax} chars (${slide.subtitle.trim().length})`);
      }

      if (slide.bullets !== undefined) {
        if (!Array.isArray(slide.bullets)) {
          errors.push(`${label} (${id || 'no-id'}): "bullets" must be an array`);
        } else {
          if (slide.bullets.length > LIMITS.bulletsMax) {
            errors.push(`${label} (${id || 'no-id'}): exceeds max ${LIMITS.bulletsMax} bullets (${slide.bullets.length})`);
          }
          slide.bullets.forEach((b, bIdx) => {
            const text = typeof b === 'string' ? b.trim() : '';
            if (!text) {
              errors.push(`${label} (${id || 'no-id'}): bullet #${bIdx + 1} must be a non-empty string`);
            } else if (text.length > LIMITS.bulletCharMax) {
              errors.push(`${label} (${id || 'no-id'}): bullet #${bIdx + 1} exceeds ${LIMITS.bulletCharMax} chars (${text.length})`);
            }
          });
        }
      }

      if (slide.kpis !== undefined) {
        if (!Array.isArray(slide.kpis)) {
          errors.push(`${label} (${id || 'no-id'}): "kpis" must be an array`);
        } else if (slide.kpis.length > LIMITS.kpisMax) {
          errors.push(`${label} (${id || 'no-id'}): exceeds max ${LIMITS.kpisMax} KPIs (${slide.kpis.length})`);
        }
      }

      checkTextPlaceholders(slide, `${label} (${id || 'no-id'})`);
    });
  }

  checkTextPlaceholders({ title: spec.title, subtitle: spec.subtitle }, 'root');
}

for (const w of warnings) {
  console.warn(`[WARN] ${w}`);
}

if (errors.length > 0) {
  console.error(`[FAIL] deck-spec validation failed (${errors.length} error(s)):`);
  for (const e of errors) {
    console.error(`  - ${e}`);
  }
  process.exit(1);
}

console.log(`[OK] deck-spec valid (${spec.slides.length} slide(s), theme: ${spec.theme}, language: ${spec.language}).`);
