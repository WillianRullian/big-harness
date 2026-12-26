import { existsSync, readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function quantKey(v) {
  const q = (n) => Math.round(n * 1e4);
  return `${q(v[0])},${q(v[1])},${q(v[2])}`;
}

function applyNodeTransform(v, node) {
  let [x, y, z] = v;
  if (Array.isArray(node.scale)) {
    x *= node.scale[0]; y *= node.scale[1]; z *= node.scale[2];
  }
  if (Array.isArray(node.rotation) && node.rotation.length === 4) {
    const [qx, qy, qz, qw] = node.rotation;
    const tx = 2 * (qy * z - qz * y);
    const ty = 2 * (qz * x - qx * z);
    const tz = 2 * (qx * y - qy * x);
    x += qw * tx + (qy * tz - qz * ty);
    y += qw * ty + (qz * tx - qx * tz);
    z += qw * tz + (qx * ty - qy * tx);
  }
  if (Array.isArray(node.translation)) {
    x += node.translation[0]; y += node.translation[1]; z += node.translation[2];
  }
  return [x, y, z];
}

function readAccessorArray(gltf, bin, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const compMap = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const typeMap = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const stride = bv.byteStride || compMap[acc.componentType] * typeMap[acc.type];
  const count = acc.count;
  const comps = typeMap[acc.type];
  const out = new Array(count * comps);
  for (let i = 0; i < count; i++) {
    const off = base + i * stride;
    for (let c = 0; c < comps; c++) {
      const p = off + c * compMap[acc.componentType];
      if (acc.componentType === 5126) out[i * comps + c] = bin.readFloatLE(p);
      else if (acc.componentType === 5125) out[i * comps + c] = bin.readUInt32LE(p);
      else if (acc.componentType === 5123) out[i * comps + c] = bin.readUInt16LE(p);
      else if (acc.componentType === 5121) out[i * comps + c] = bin.readUInt8(p);
    }
  }
  return out;
}

export function parseGlb(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) {
    throw new Error('GLB buffer too small');
  }
  const magic = buffer.toString('ascii', 0, 4);
  if (magic !== 'glTF') throw new Error(`Invalid GLB magic: "${magic}"`);
  const version = buffer.readUInt32LE(4);
  if (version !== 2) throw new Error(`Unsupported glTF version: ${version}`);
  const totalLen = buffer.readUInt32LE(8);
  if (totalLen > buffer.length) throw new Error('GLB truncated');

  let jsonChunk = null;
  let binChunk = null;
  let off = 12;
  while (off + 8 <= totalLen) {
    const len = buffer.readUInt32LE(off);
    const type = buffer.toString('ascii', off + 4, off + 8);
    const start = off + 8;
    const end = start + len;
    if (end > buffer.length) throw new Error('GLB chunk exceeds buffer length');
    if (type === 'JSON') jsonChunk = buffer.toString('utf-8', start, end);
    else if (type === 'BIN\0') binChunk = buffer.subarray(start, end);
    off = end;
  }
  if (!jsonChunk || !binChunk) throw new Error('GLB missing JSON or BIN chunk');
  const gltf = JSON.parse(jsonChunk);
  const triangles = [];
  const names = [];

  for (const node of gltf.nodes || []) {
    if (node.name) names.push(node.name);
    if (node.mesh === undefined) continue;
    const mesh = gltf.meshes[node.mesh];
    if (!mesh) continue;
    for (const prim of mesh.primitives || []) {
      const posArr = readAccessorArray(gltf, binChunk, prim.attributes.POSITION);
      const verts = [];
      for (let i = 0; i < posArr.length; i += 3) {
        verts.push(applyNodeTransform([posArr[i], posArr[i + 1], posArr[i + 2]], node));
      }
      if (prim.indices !== undefined) {
        const idx = readAccessorArray(gltf, binChunk, prim.indices);
        for (let i = 0; i + 2 < idx.length; i += 3) {
          triangles.push([verts[idx[i]], verts[idx[i + 1]], verts[idx[i + 2]]]);
        }
      } else {
        for (let i = 0; i + 2 < verts.length; i += 3) {
          triangles.push([verts[i], verts[i + 1], verts[i + 2]]);
        }
      }
    }
  }
  return { format: 'glb', triangles, names };
}

export function parseObj(text) {
  const verts = [];
  const triangles = [];
  const names = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'v' && parts.length >= 4) {
      verts.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if ((parts[0] === 'g' || parts[0] === 'o') && parts[1]) {
      names.push(parts[1]);
    } else if (parts[0] === 'f' && parts.length >= 4) {
      const idx = parts.slice(1).map((tok) => {
        const rawIdx = parseInt(tok.split('/')[0], 10);
        return rawIdx < 0 ? verts.length + rawIdx : rawIdx - 1;
      });
      for (let i = 1; i + 1 < idx.length; i++) {
        triangles.push([verts[idx[0]], verts[idx[i]], verts[idx[i + 1]]]);
      }
    }
  }
  return { format: 'obj', triangles, names };
}

export function parseStl(buffer) {
  const isAscii = buffer.length >= 6 && buffer.toString('ascii', 0, 5) === 'solid' && buffer.includes(Buffer.from('facet normal'));
  const triangles = [];
  if (isAscii) {
    const text = buffer.toString('utf-8');
    const verts = [];
    for (const m of text.matchAll(/vertex\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)\s+([eE0-9.+-]+)/g)) {
      verts.push([Number(m[1]), Number(m[2]), Number(m[3])]);
      if (verts.length === 3) {
        triangles.push([verts[0], verts[1], verts[2]]);
        verts.length = 0;
      }
    }
    return { format: 'stl-ascii', triangles, names: [] };
  }
  if (buffer.length < 84) throw new Error('Binary STL buffer too small');
  const count = buffer.readUInt32LE(80);
  if (84 + count * 50 > buffer.length) throw new Error('Binary STL truncated');
  for (let i = 0; i < count; i++) {
    const off = 84 + i * 50 + 12;
    const a = [buffer.readFloatLE(off), buffer.readFloatLE(off + 4), buffer.readFloatLE(off + 8)];
    const b = [buffer.readFloatLE(off + 12), buffer.readFloatLE(off + 16), buffer.readFloatLE(off + 20)];
    const c = [buffer.readFloatLE(off + 24), buffer.readFloatLE(off + 28), buffer.readFloatLE(off + 32)];
    triangles.push([a, b, c]);
  }
  return { format: 'stl-binary', triangles, names: [] };
}

export function analyzeMeshGeometry(meshData, options = {}) {
  const mode = options.mode === 'detail' ? 'detail' : 'blockout';
  const maxTris = Number(options.maxTris) || (mode === 'blockout' ? 2500 : 150000);
  const requireWatertight = Boolean(options.requireWatertight);
  const checkGround = options.checkGround !== false;
  const spec = options.spec || null;

  const blockers = [];
  const warnings = [];
  const tris = meshData?.triangles || [];

  if (tris.length === 0) {
    blockers.push({ rule: 'empty-mesh', detail: 'Mesh contains zero triangles' });
    return { ok: false, triangles: 0, isWatertight: false, bounds: null, blockers, warnings };
  }

  let nanCount = 0;
  let degenerateCount = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const undirected = new Map();

  for (const tri of tris) {
    if (!tri || tri.length !== 3 || tri.some((v) => !v || v.length !== 3)) {
      blockers.push({ rule: 'invalid-triangle', detail: 'Triangle with missing vertex reference' });
      continue;
    }
    const [a, b, c] = tri;
    let bad = false;
    for (const v of [a, b, c]) {
      for (let k = 0; k < 3; k++) {
        if (!Number.isFinite(v[k])) { bad = true; nanCount += 1; }
        else {
          if (v[k] < min[k]) min[k] = v[k];
          if (v[k] > max[k]) max[k] = v[k];
        }
      }
    }
    if (bad) continue;

    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const area2 = Math.hypot(cross[0], cross[1], cross[2]);
    if (area2 < 1e-10) degenerateCount += 1;

    const keys = [quantKey(a), quantKey(b), quantKey(c)];
    for (let i = 0; i < 3; i++) {
      const k1 = keys[i];
      const k2 = keys[(i + 1) % 3];
      if (k1 === k2) continue;
      const uKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      const dir = k1 < k2 ? 1 : -1;
      let rec = undirected.get(uKey);
      if (!rec) { rec = { total: 0, fwd: 0, rev: 0 }; undirected.set(uKey, rec); }
      rec.total += 1;
      if (dir === 1) rec.fwd += 1; else rec.rev += 1;
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  let invertedEdges = 0;
  for (const rec of undirected.values()) {
    if (rec.total === 1) openEdges += 1;
    else if (rec.total > 2) nonManifoldEdges += 1;
    else if (rec.fwd !== 1 || rec.rev !== 1) invertedEdges += 1;
  }
  const isWatertight = openEdges === 0 && nonManifoldEdges === 0 && invertedEdges === 0;

  if (nanCount > 0) blockers.push({ rule: 'nan-vertices', detail: `Found ${nanCount} non-finite vertex coordinate(s)` });
  if (tris.length > maxTris) blockers.push({ rule: 'poly-budget-exceeded', detail: `${tris.length} triangles exceeds ${mode} budget (${maxTris})` });
  if (degenerateCount > 0) {
    const pct = (degenerateCount / tris.length) * 100;
    if (pct > 5) blockers.push({ rule: 'degenerate-triangles', detail: `${degenerateCount} degenerate triangles (${pct.toFixed(1)}% > 5%)` });
    else warnings.push({ rule: 'degenerate-triangles', detail: `${degenerateCount} degenerate triangle(s) detected` });
  }
  if (!isWatertight) {
    const detail = `open=${openEdges}, nonManifold=${nonManifoldEdges}, inverted=${invertedEdges}`;
    if (requireWatertight) blockers.push({ rule: 'not-watertight', detail: `Mesh is not watertight (${detail})` });
    else warnings.push({ rule: 'not-watertight', detail: `Mesh has boundary/winding issues (${detail})` });
  }

  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  if (checkGround && Number.isFinite(min[1]) && Math.abs(min[1]) > 0.02) {
    warnings.push({ rule: 'grounding-offset', detail: `Mesh minY=${min[1].toFixed(4)} deviates from ground plane y=0` });
  }

  if (spec && Array.isArray(spec.parts)) {
    const names = new Set(meshData.names || []);
    if (names.size > 0) {
      for (const p of spec.parts) {
        if (p?.id && !names.has(p.id)) {
          warnings.push({ rule: 'missing-spec-part', detail: `Spec part "${p.id}" not found in mesh node/group names` });
        }
      }
    }
    if (Array.isArray(spec.meta?.targetSize) && spec.meta.targetSize.length === 3) {
      const t = spec.meta.targetSize.map(Number);
      for (let k = 0; k < 3; k++) {
        if (t[k] > 0 && Math.abs(size[k] - t[k]) / t[k] > 0.25) {
          warnings.push({ rule: 'target-size-drift', detail: `Axis ${['X', 'Y', 'Z'][k]} size ${size[k].toFixed(3)} differs >25% from target ${t[k]}` });
        }
      }
    }
  }

  return {
    ok: blockers.length === 0,
    format: meshData.format || 'unknown',
    triangles: tris.length,
    degenerateCount,
    isWatertight,
    edges: { openEdges, nonManifoldEdges, invertedEdges },
    bounds: { min, max, size },
    names: meshData.names || [],
    blockers,
    warnings,
  };
}

export function auditMeshFile(filePath, options = {}) {
  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    return { ok: false, triangles: 0, isWatertight: false, bounds: null, blockers: [{ rule: 'missing-file', detail: `File not found: ${abs}` }], warnings: [] };
  }
  const ext = extname(abs).toLowerCase();
  const buf = readFileSync(abs);
  let parsed;
  try {
    if (ext === '.glb') parsed = parseGlb(buf);
    else if (ext === '.obj') parsed = parseObj(buf.toString('utf-8'));
    else if (ext === '.stl') parsed = parseStl(buf);
    else return { ok: false, triangles: 0, isWatertight: false, bounds: null, blockers: [{ rule: 'unsupported-format', detail: `Unsupported extension: ${ext}` }], warnings: [] };
  } catch (err) {
    return { ok: false, triangles: 0, isWatertight: false, bounds: null, blockers: [{ rule: 'parse-error', detail: err.message }], warnings: [] };
  }
  return analyzeMeshGeometry(parsed, options);
}

function parseCliArgs(argv) {
  const opts = { file: '', specPath: '', mode: 'blockout', maxTris: 0, requireWatertight: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--spec' && argv[i + 1]) opts.specPath = argv[++i];
    else if (a === '--mode' && argv[i + 1]) opts.mode = argv[++i];
    else if (a === '--max-tris' && argv[i + 1]) opts.maxTris = Number(argv[++i]);
    else if (a === '--require-watertight') opts.requireWatertight = true;
    else if (a === '--json') opts.json = true;
    else if (!a.startsWith('--') && !opts.file) opts.file = a;
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.file) {
    console.error('Usage: node audit-mesh.mjs <model.glb|.obj|.stl> [--spec spec.json] [--mode blockout|detail] [--max-tris N] [--require-watertight] [--json]');
    process.exit(1);
  }
  const spec = opts.specPath && existsSync(resolve(opts.specPath))
    ? JSON.parse(readFileSync(resolve(opts.specPath), 'utf-8'))
    : null;
  const report = auditMeshFile(opts.file, {
    mode: opts.mode,
    maxTris: opts.maxTris || undefined,
    requireWatertight: opts.requireWatertight,
    spec,
  });
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`[MESH AUDIT] ${report.format}: ${report.triangles} tris, watertight=${report.isWatertight}, blockers=${report.blockers.length}, warnings=${report.warnings.length}`);
    if (report.bounds) console.log(`  Bounds: ${report.bounds.size.map((n) => n.toFixed(3)).join(' × ')} (minY=${report.bounds.min[1].toFixed(4)})`);
    for (const b of report.blockers) console.error(`  [BLOCK] (${b.rule}): ${b.detail}`);
    for (const w of report.warnings) console.warn(`  [WARN]  (${w.rule}): ${w.detail}`);
  }
  process.exit(report.ok ? 0 : 1);
}
