import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next']);
const LAYOUT_PROPS_RE = /\b(width|height|top|left|right|bottom|margin(?:-(?:top|right|bottom|left))?|padding(?:-(?:top|right|bottom|left))?)\b/i;

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function oklchToSrgb(lRaw, cRaw, hRaw) {
  let L = Number(lRaw);
  if (String(lRaw).endsWith('%')) L = parseFloat(lRaw) / 100;
  let C = Number(cRaw);
  if (String(cRaw).endsWith('%')) C = (parseFloat(cRaw) / 100) * 0.4;
  let hDeg = parseFloat(hRaw);
  if (String(hRaw).endsWith('rad')) hDeg = (hDeg * 180) / Math.PI;
  else if (String(hRaw).endsWith('turn')) hDeg *= 360;
  else if (String(hRaw).endsWith('grad')) hDeg *= 0.9;
  if (!Number.isFinite(L) || !Number.isFinite(C) || !Number.isFinite(hDeg)) return null;

  const hRad = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

  const linToSrgb = (u) => {
    const c = clamp01(u);
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  };

  return {
    r: Math.round(linToSrgb(rLin) * 255),
    g: Math.round(linToSrgb(gLin) * 255),
    b: Math.round(linToSrgb(bLin) * 255),
    a: 1,
  };
}

export function parseColorToRgb(raw) {
  if (typeof raw !== 'string') return null;
  const str = raw.trim().toLowerCase();
  if (!str || str === 'transparent' || str === 'inherit' || str === 'currentcolor' || str === 'none') {
    return null;
  }
  if (str === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  if (str === 'white') return { r: 255, g: 255, b: 255, a: 1 };

  const hex = str.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }

  const rgbMatch = str.match(/^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/);
  if (rgbMatch) {
    const chan = (tok) => (tok.endsWith('%') ? Math.round((parseFloat(tok) / 100) * 255) : Math.round(parseFloat(tok)));
    const aTok = rgbMatch[4];
    const a = aTok === undefined ? 1 : aTok.endsWith('%') ? parseFloat(aTok) / 100 : parseFloat(aTok);
    return {
      r: Math.max(0, Math.min(255, chan(rgbMatch[1]))),
      g: Math.max(0, Math.min(255, chan(rgbMatch[2]))),
      b: Math.max(0, Math.min(255, chan(rgbMatch[3]))),
      a: clamp01(Number.isFinite(a) ? a : 1),
    };
  }

  const oklchMatch = str.match(/^oklch\(\s*([0-9.]+%?)\s+([0-9.]+%?)\s+([0-9.-]+(?:deg|rad|turn|grad)?)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/);
  if (oklchMatch) {
    const rgb = oklchToSrgb(oklchMatch[1], oklchMatch[2], oklchMatch[3]);
    if (!rgb) return null;
    if (oklchMatch[4] !== undefined) {
      const aTok = oklchMatch[4];
      rgb.a = clamp01(aTok.endsWith('%') ? parseFloat(aTok) / 100 : parseFloat(aTok));
    }
    return rgb;
  }

  return null;
}

function relativeLuminance(rgb) {
  const srgbToLin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * srgbToLin(rgb.r) + 0.7152 * srgbToLin(rgb.g) + 0.0722 * srgbToLin(rgb.b);
}

export function contrastRatio(colorA, colorB) {
  const a = typeof colorA === 'string' ? parseColorToRgb(colorA) : colorA;
  const b = typeof colorB === 'string' ? parseColorToRgb(colorB) : colorB;
  if (!a || !b) return null;
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
}

function stripCssComments(text) {
  return String(text || '').replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseCssBlocks(css) {
  const blocks = [];
  let i = 0;
  const n = css.length;
  while (i < n) {
    const open = css.indexOf('{', i);
    if (open === -1) break;
    const selector = css.slice(i, open).trim();
    if (selector.startsWith('@media') || selector.startsWith('@supports') || selector.startsWith('@layer') || selector.startsWith('@container')) {
      let depth = 1;
      let j = open + 1;
      while (j < n && depth > 0) {
        if (css[j] === '{') depth += 1;
        else if (css[j] === '}') depth -= 1;
        j += 1;
      }
      const inner = css.slice(open + 1, j - 1);
      const isDarkMedia = /prefers-color-scheme\s*:\s*dark/i.test(selector);
      for (const b of parseCssBlocks(inner)) {
        blocks.push({ ...b, inDarkMedia: b.inDarkMedia || isDarkMedia });
      }
      i = j;
      continue;
    }
    const close = css.indexOf('}', open + 1);
    if (close === -1) break;
    const body = css.slice(open + 1, close);
    const decls = new Map();
    for (const part of body.split(';')) {
      const colon = part.indexOf(':');
      if (colon === -1) continue;
      const prop = part.slice(0, colon).trim().toLowerCase();
      const val = part.slice(colon + 1).trim();
      if (prop && val) decls.set(prop, val);
    }
    blocks.push({ selector, decls, inDarkMedia: false });
    i = close + 1;
  }
  return blocks;
}

function resolveCssValue(raw, localVars, rootVars, depth = 0) {
  if (!raw || depth > 5) return '';
  const cleaned = raw.replace(/!important/gi, '').trim();
  const varMatch = cleaned.match(/^var\(\s*(--[a-z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)$/i);
  if (varMatch) {
    const key = varMatch[1].toLowerCase();
    const fallback = varMatch[2] ? varMatch[2].trim() : '';
    const next = localVars.get(key) ?? rootVars.get(key) ?? fallback;
    return resolveCssValue(next, localVars, rootVars, depth + 1);
  }
  return cleaned;
}

function isPureBlack(rgb) {
  return rgb && rgb.a >= 0.99 && rgb.r === 0 && rgb.g === 0 && rgb.b === 0;
}

function isDarkSelector(block) {
  return block.inDarkMedia || /data-theme\s*=\s*["']?dark["']?|\.dark\b/i.test(block.selector);
}

function isSemanticBgToken(name) {
  return /^--(?:[a-z0-9]+-)?(?:bg|background|surface)(?:-(?:base|default|primary|card|elevated|panel))?$/i.test(name);
}

function isSemanticFgToken(name) {
  return /^--(?:[a-z0-9]+-)?(?:fg|foreground|text)(?:-(?:primary|base|default))?$/i.test(name);
}

export function auditCssText(cssText, fileLabel = 'styles.css', options = {}) {
  const minContrast = Number(options.minContrast) || 4.5;
  const cleaned = stripCssComments(cssText);
  const blockers = [];
  const warnings = [];
  const blocks = parseCssBlocks(cleaned);

  const rootVars = new Map();
  let hasHover = false;
  let hasFocusVisible = false;
  let hasMotion = /\b@keyframes\b/i.test(cleaned);
  let hasReducedMotion = /prefers-reduced-motion/i.test(cleaned);
  let colorVarCount = 0;
  let rawHexOutsideVars = 0;

  for (const block of blocks) {
    if (/^(:root|html|body)$/i.test(block.selector)) {
      for (const [k, v] of block.decls.entries()) {
        if (k.startsWith('--')) rootVars.set(k, v);
      }
    }
    if (/:hover\b/i.test(block.selector)) hasHover = true;
    if (/:focus-visible\b/i.test(block.selector)) hasFocusVisible = true;
  }

  for (const block of blocks) {
    const localVars = new Map();
    for (const [k, v] of block.decls.entries()) {
      if (k.startsWith('--')) {
        localVars.set(k, v);
        if (parseColorToRgb(v)) colorVarCount += 1;
      }
    }

    for (const [prop, val] of block.decls.entries()) {
      if (prop === 'transition' && /\ball\b/i.test(val)) {
        blockers.push({ file: fileLabel, rule: 'transition-all', detail: `Avoid "transition: all" in "${block.selector}"` });
      }
      if (prop === 'transition' || prop === 'transition-property') {
        const hit = val.match(LAYOUT_PROPS_RE);
        if (hit && !/\bnone\b/i.test(val)) {
          blockers.push({ file: fileLabel, rule: 'layout-transition', detail: `Animating layout property "${hit[1]}" in "${block.selector}"` });
        }
      }
      if ((prop === 'transition' && !/\bnone\b/i.test(val)) || (prop === 'animation' && !/\bnone\b/i.test(val))) {
        hasMotion = true;
      }
      if (!prop.startsWith('--')) {
        const hexMatches = val.match(/#[0-9a-f]{3,8}\b/gi);
        if (hexMatches) rawHexOutsideVars += hexMatches.length;
      }

      if (isDarkSelector(block) && (prop === 'background' || prop === 'background-color' || isSemanticBgToken(prop))) {
        const rgb = parseColorToRgb(resolveCssValue(val, localVars, rootVars));
        if (isPureBlack(rgb)) {
          warnings.push({ file: fileLabel, rule: 'pure-black-dark-bg', detail: `Pure black background in dark selector "${block.selector}" (${prop})` });
        }
      }
    }

    const fgRaw = block.decls.get('color');
    const bgRaw = block.decls.get('background-color') || block.decls.get('background');
    if (fgRaw && bgRaw) {
      const fgRgb = parseColorToRgb(resolveCssValue(fgRaw, localVars, rootVars));
      const bgRgb = parseColorToRgb(resolveCssValue(bgRaw, localVars, rootVars));
      if (fgRgb && bgRgb && fgRgb.a >= 0.9 && bgRgb.a >= 0.9) {
        const ratio = contrastRatio(fgRgb, bgRgb);
        if (ratio !== null && ratio < minContrast) {
          blockers.push({
            file: fileLabel,
            rule: 'wcag-contrast-fail',
            detail: `Low contrast ${ratio}:1 (< ${minContrast}:1) in "${block.selector}" (color vs background)`,
          });
        }
      }
    }

    const localBgTokens = [];
    const localFgTokens = [];
    for (const [k, v] of localVars.entries()) {
      const rgb = parseColorToRgb(resolveCssValue(v, localVars, rootVars));
      if (!rgb || rgb.a < 0.9) continue;
      if (isSemanticBgToken(k)) localBgTokens.push([k, rgb]);
      if (isSemanticFgToken(k)) localFgTokens.push([k, rgb]);
    }
    if (localBgTokens.length > 0 && localFgTokens.length > 0) {
      const [bgName, bgRgb] = localBgTokens[0];
      const [fgName, fgRgb] = localFgTokens[0];
      const ratio = contrastRatio(fgRgb, bgRgb);
      if (ratio !== null && ratio < minContrast) {
        blockers.push({
          file: fileLabel,
          rule: 'wcag-contrast-fail',
          detail: `Low token contrast ${ratio}:1 (< ${minContrast}:1) in "${block.selector}" (${fgName} on ${bgName})`,
        });
      }
    }
  }

  if (hasMotion && !hasReducedMotion) {
    warnings.push({ file: fileLabel, rule: 'missing-reduced-motion', detail: 'Motion rules found without @media (prefers-reduced-motion: reduce)' });
  }
  if (hasHover && !hasFocusVisible) {
    warnings.push({ file: fileLabel, rule: 'missing-focus-visible', detail: ':hover styles defined without matching :focus-visible styles' });
  }
  if (colorVarCount >= 3 && rawHexOutsideVars >= 4) {
    warnings.push({ file: fileLabel, rule: 'token-drift', detail: `Found ${rawHexOutsideVars} hardcoded hex values outside custom properties` });
  }

  return { file: fileLabel, blockers, warnings, ok: blockers.length === 0 };
}

export function auditHtmlText(htmlText, fileLabel = 'index.html') {
  const html = String(htmlText || '').replace(/<!--[\s\S]*?-->/g, '');
  const blockers = [];
  const warnings = [];

  for (const m of html.matchAll(/<(div|span)\b([^>]*)\bonclick\s*=([^>]*)>/gi)) {
    const attrs = `${m[2]} ${m[3]}`;
    if (!/\brole\s*=/i.test(attrs) || !/\btabindex\s*=/i.test(attrs)) {
      blockers.push({ file: fileLabel, rule: 'clickable-div', detail: `Non-semantic clickable <${m[1].toLowerCase()}> missing role or tabindex` });
    }
  }

  for (const m of html.matchAll(/<button\b([^>]*)>(\s*<svg\b[\s\S]*?<\/svg>\s*)<\/button>/gi)) {
    const attrs = m[1];
    if (!/\baria-label\s*=/i.test(attrs) && !/\btitle\s*=/i.test(attrs)) {
      blockers.push({ file: fileLabel, rule: 'icon-button-no-label', detail: 'Icon-only <button> missing aria-label or title' });
    }
  }

  for (const m of html.matchAll(/<img\b([^>]*)>/gi)) {
    if (!/\balt\s*=/i.test(m[1])) {
      blockers.push({ file: fileLabel, rule: 'img-no-alt', detail: '<img> element missing alt attribute' });
    }
  }

  if (/<html\b/i.test(html) && !/<html\b[^>]*\blang\s*=/i.test(html)) {
    warnings.push({ file: fileLabel, rule: 'missing-lang', detail: '<html> tag missing lang attribute' });
  }
  if (/<head\b/i.test(html) && !/<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(html)) {
    warnings.push({ file: fileLabel, rule: 'missing-viewport', detail: 'Missing responsive viewport <meta> tag' });
  }

  return { file: fileLabel, blockers, warnings, ok: blockers.length === 0 };
}

function resolveDtcgRef(val, root, depth = 0) {
  if (typeof val !== 'string' || depth > 5) return val;
  const alias = val.trim().match(/^\{([^}]+)\}$/);
  if (!alias) return val;
  const parts = alias[1].split('.');
  let cur = root;
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in cur) cur = cur[p];
    else return val;
  }
  if (cur && typeof cur === 'object' && '$value' in cur) {
    return resolveDtcgRef(cur.$value, root, depth + 1);
  }
  return val;
}

export function auditDtcgTokens(jsonObj, fileLabel = 'tokens.json', options = {}) {
  const minContrast = Number(options.minContrast) || 4.5;
  const blockers = [];
  const warnings = [];
  let tokenCount = 0;

  function walk(node, path, inheritedType) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    if (Object.prototype.hasOwnProperty.call(node, '$value')) {
      tokenCount += 1;
      const effectiveType = node.$type || inheritedType;
      if (!effectiveType) {
        warnings.push({ file: fileLabel, rule: 'dtcg-missing-type', detail: `Token "${path}" missing $type` });
      }
      if (effectiveType === 'color') {
        const resolved = resolveDtcgRef(node.$value, jsonObj);
        if (!parseColorToRgb(String(resolved))) {
          blockers.push({ file: fileLabel, rule: 'dtcg-invalid-color', detail: `Token "${path}" has invalid color "${resolved}"` });
        }
      }
      return;
    }
    const nextType = node.$type || inheritedType;
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith('$') || k === 'contrastPairs') continue;
      walk(v, path ? `${path}.${k}` : k, nextType);
    }
  }

  walk(jsonObj, '', undefined);

  if (Array.isArray(jsonObj?.contrastPairs)) {
    for (const pair of jsonObj.contrastPairs) {
      const fgRaw = resolveDtcgRef(pair.fg, jsonObj);
      const bgRaw = resolveDtcgRef(pair.bg, jsonObj);
      const required = Number(pair.minRatio) || minContrast;
      const ratio = contrastRatio(fgRaw, bgRaw);
      if (ratio === null) {
        blockers.push({ file: fileLabel, rule: 'dtcg-invalid-pair', detail: `Contrast pair "${pair.name || 'pair'}" has unparseable color` });
      } else if (ratio < required) {
        blockers.push({
          file: fileLabel,
          rule: 'wcag-contrast-fail',
          detail: `Contrast pair "${pair.name || 'pair'}" ratio ${ratio}:1 (< ${required}:1)`,
        });
      }
    }
  }

  return { file: fileLabel, tokenCount, blockers, warnings, ok: blockers.length === 0 };
}

function collectFiles(targetPath, out = []) {
  const st = statSync(targetPath);
  if (st.isFile()) {
    out.push(targetPath);
    return out;
  }
  for (const entry of readdirSync(targetPath)) {
    if (SKIP_DIRS.has(entry)) continue;
    collectFiles(resolve(targetPath, entry), out);
  }
  return out;
}

export function auditDesignTarget(targetPath, options = {}) {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) {
    return {
      ok: false,
      filesScanned: 0,
      blockers: [{ file: targetPath, rule: 'missing-target', detail: `Target not found: ${abs}` }],
      warnings: [],
    };
  }
  const files = collectFiles(abs);
  const blockers = [];
  const warnings = [];
  let scanned = 0;

  for (const f of files) {
    const ext = extname(f).toLowerCase();
    const label = statSync(abs).isDirectory() ? relative(abs, f) : f.split(/[\\/]/).pop();
    if (ext === '.css') {
      scanned += 1;
      const res = auditCssText(readFileSync(f, 'utf-8'), label, options);
      blockers.push(...res.blockers);
      warnings.push(...res.warnings);
    } else if (ext === '.html' || ext === '.htm') {
      scanned += 1;
      const res = auditHtmlText(readFileSync(f, 'utf-8'), label);
      blockers.push(...res.blockers);
      warnings.push(...res.warnings);
    } else if (ext === '.json') {
      try {
        const parsed = JSON.parse(readFileSync(f, 'utf-8'));
        const looksDtcg =
          Array.isArray(parsed?.contrastPairs) ||
          JSON.stringify(parsed).includes('"$value"');
        if (looksDtcg) {
          scanned += 1;
          const res = auditDtcgTokens(parsed, label, options);
          blockers.push(...res.blockers);
          warnings.push(...res.warnings);
        }
      } catch {
        // Skip unrelated invalid JSON files in broad directory scans
      }
    }
  }

  const strict = Boolean(options.strict);
  return {
    filesScanned: scanned,
    blockers,
    warnings,
    ok: blockers.length === 0 && (!strict || warnings.length === 0),
  };
}

function parseCliArgs(argv) {
  const opts = { target: '', json: false, strict: false };
  for (const arg of argv) {
    if (arg === '--json') opts.json = true;
    else if (arg === '--strict') opts.strict = true;
    else if (!arg.startsWith('--') && !opts.target) opts.target = arg;
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.target) {
    console.error('Usage: node audit-design-tokens.mjs <file-or-dir> [--json] [--strict]');
    process.exit(1);
  }
  const report = auditDesignTarget(opts.target, { strict: opts.strict });
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[DESIGN AUDIT] Scanned ${report.filesScanned} file(s): ${report.blockers.length} blocker(s), ${report.warnings.length} warning(s)`);
    for (const b of report.blockers) console.error(`  [BLOCK] ${b.file} (${b.rule}): ${b.detail}`);
    for (const w of report.warnings) console.warn(`  [WARN]  ${w.file} (${w.rule}): ${w.detail}`);
  }
  process.exit(report.ok ? 0 : 1);
}
