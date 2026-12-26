import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VALID_SHAPES = new Set(['box', 'cylinder', 'cone', 'sphere', 'torus', 'extrude', 'lathe']);
const DEG2RAD = Math.PI / 180;

function vecSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vecCross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function vecDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vecNorm(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function hexToRgba(hex, fallback = [0.6, 0.65, 0.72, 1]) {
  if (typeof hex !== 'string') return fallback;
  const m = hex.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return fallback;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
    1,
  ];
}

function ensureOutwardWinding(tris) {
  let signedVol = 0;
  for (const [a, b, c] of tris) {
    signedVol += vecDot(a, vecCross(b, c)) / 6;
  }
  if (signedVol < 0) {
    return tris.map(([a, b, c]) => [a, c, b]);
  }
  return tris;
}

function addQuad(tris, a, b, c, d) {
  tris.push([a, b, c], [a, c, d]);
}

function clampSeg(val, fallback, min, max) {
  const n = Number.isFinite(Number(val)) ? Math.round(Number(val)) : fallback;
  return Math.max(min, Math.min(max, n));
}

function buildBox(p) {
  const hx = (Number(p.width) || 1) / 2;
  const hy = (Number(p.height) || 1) / 2;
  const hz = (Number(p.depth) || 1) / 2;
  const v = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
  ];
  const tris = [];
  addQuad(tris, v[4], v[5], v[6], v[7]); // +Z front
  addQuad(tris, v[1], v[0], v[3], v[2]); // -Z back
  addQuad(tris, v[5], v[1], v[2], v[6]); // +X right
  addQuad(tris, v[0], v[4], v[7], v[3]); // -X left
  addQuad(tris, v[7], v[6], v[2], v[3]); // +Y top
  addQuad(tris, v[0], v[1], v[5], v[4]); // -Y bottom
  return ensureOutwardWinding(tris);
}

function buildCylinder(p, mode) {
  const rTop = p.radiusTop !== undefined ? Math.max(0, Number(p.radiusTop)) : Math.max(0, Number(p.radius) || 0.5);
  const rBot = p.radiusBottom !== undefined ? Math.max(0, Number(p.radiusBottom)) : Math.max(0, Number(p.radius) || 0.5);
  const h = Number(p.height) || 1;
  const seg = mode === 'blockout'
    ? clampSeg(p.radialSegments, 12, 8, 16)
    : clampSeg(p.radialSegments, 32, 16, 64);

  const hy = h / 2;
  const tris = [];
  const topRing = [];
  const botRing = [];
  for (let i = 0; i < seg; i++) {
    const t = (i / seg) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    if (rTop > 1e-6) topRing.push([rTop * c, hy, rTop * s]);
    if (rBot > 1e-6) botRing.push([rBot * c, -hy, rBot * s]);
  }
  const tc = [0, hy, 0];
  const bc = [0, -hy, 0];

  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    if (rTop > 1e-6 && rBot > 1e-6) {
      addQuad(tris, botRing[i], topRing[i], topRing[j], botRing[j]);
      tris.push([tc, topRing[j], topRing[i]]);
      tris.push([bc, botRing[i], botRing[j]]);
    } else if (rBot > 1e-6) {
      tris.push([botRing[i], tc, botRing[j]]);
      tris.push([bc, botRing[i], botRing[j]]);
    } else if (rTop > 1e-6) {
      tris.push([bc, topRing[i], topRing[j]]);
      tris.push([tc, topRing[j], topRing[i]]);
    }
  }
  return ensureOutwardWinding(tris);
}

function buildCone(p, mode) {
  return buildCylinder({ radiusTop: 0, radiusBottom: p.radius ?? 0.5, height: p.height ?? 1, radialSegments: p.radialSegments }, mode);
}

function buildSphere(p, mode) {
  const r = Number(p.radius) || 0.5;
  const wSeg = mode === 'blockout'
    ? clampSeg(p.widthSegments, 10, 6, 12)
    : clampSeg(p.widthSegments, 24, 12, 48);
  const hSeg = mode === 'blockout'
    ? clampSeg(p.heightSegments, 6, 4, 8)
    : clampSeg(p.heightSegments, 16, 8, 32);

  const north = [0, r, 0];
  const south = [0, -r, 0];
  const rings = [];
  for (let lat = 1; lat < hSeg; lat++) {
    const phi = (lat / hSeg) * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const ring = [];
    for (let lon = 0; lon < wSeg; lon++) {
      const theta = (lon / wSeg) * Math.PI * 2;
      ring.push([r * sinP * Math.cos(theta), r * cosP, r * sinP * Math.sin(theta)]);
    }
    rings.push(ring);
  }

  const tris = [];
  for (let i = 0; i < wSeg; i++) {
    const j = (i + 1) % wSeg;
    tris.push([north, rings[0][j], rings[0][i]]);
    for (let k = 0; k < rings.length - 1; k++) {
      addQuad(tris, rings[k + 1][i], rings[k][i], rings[k][j], rings[k + 1][j]);
    }
    const last = rings[rings.length - 1];
    tris.push([south, last[i], last[j]]);
  }
  return ensureOutwardWinding(tris);
}

function buildTorus(p, mode) {
  const R = Number(p.radius) || 0.6;
  const r = Number(p.tube) || 0.2;
  const rSeg = mode === 'blockout'
    ? clampSeg(p.radialSegments, 8, 6, 8)
    : clampSeg(p.radialSegments, 16, 8, 32);
  const tSeg = mode === 'blockout'
    ? clampSeg(p.tubularSegments, 14, 8, 16)
    : clampSeg(p.tubularSegments, 32, 16, 64);

  const grid = [];
  for (let i = 0; i < tSeg; i++) {
    const u = (i / tSeg) * Math.PI * 2;
    const cu = Math.cos(u);
    const su = Math.sin(u);
    const row = [];
    for (let j = 0; j < rSeg; j++) {
      const v = (j / rSeg) * Math.PI * 2;
      const rr = R + r * Math.cos(v);
      row.push([rr * cu, r * Math.sin(v), rr * su]);
    }
    grid.push(row);
  }
  const tris = [];
  for (let i = 0; i < tSeg; i++) {
    const ni = (i + 1) % tSeg;
    for (let j = 0; j < rSeg; j++) {
      const nj = (j + 1) % rSeg;
      addQuad(tris, grid[i][j], grid[i][nj], grid[ni][nj], grid[ni][j]);
    }
  }
  return ensureOutwardWinding(tris);
}

function polygonArea2D(pts) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % pts.length];
    area += x1 * z2 - x2 * z1;
  }
  return area / 2;
}

function pointInTri2D(p, a, b, c) {
  const cross = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  return cross(a, b, p) >= -1e-9 && cross(b, c, p) >= -1e-9 && cross(c, a, p) >= -1e-9;
}

function earClip2D(pts) {
  const idx = pts.map((_, i) => i);
  const out = [];
  let guard = 0;
  while (idx.length > 3 && guard < pts.length * pts.length + 10) {
    guard += 1;
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const iPrev = idx[(i - 1 + idx.length) % idx.length];
      const iCur = idx[i];
      const iNext = idx[(i + 1) % idx.length];
      const a = pts[iPrev];
      const b = pts[iCur];
      const c = pts[iNext];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-9) continue;
      let contains = false;
      for (const other of idx) {
        if (other === iPrev || other === iCur || other === iNext) continue;
        if (pointInTri2D(pts[other], a, b, c)) {
          contains = true;
          break;
        }
      }
      if (!contains) {
        out.push([iPrev, iCur, iNext]);
        idx.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

function buildExtrude(p) {
  const raw = Array.isArray(p.points) ? p.points : [];
  const pts = [];
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]);
    const z = Number(pt[1]);
    if (pts.length > 0) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(x - prev[0], z - prev[1]) < 1e-6) continue;
    }
    pts.push([x, z]);
  }
  if (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6) {
    pts.pop();
  }
  if (pts.length < 3) throw new Error('extrude requires at least 3 distinct 2D points');
  if (polygonArea2D(pts) < 0) pts.reverse();

  const hy = (Number(p.height) || 1) / 2;
  const top = pts.map(([x, z]) => [x, hy, z]);
  const bot = pts.map(([x, z]) => [x, -hy, z]);
  const capTris = earClip2D(pts);
  const tris = [];
  for (const [a, b, c] of capTris) {
    tris.push([top[a], top[c], top[b]]);
    tris.push([bot[a], bot[b], bot[c]]);
  }
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    addQuad(tris, bot[i], top[i], top[j], bot[j]);
  }
  return ensureOutwardWinding(tris);
}

function buildLathe(p, mode) {
  const raw = Array.isArray(p.profile) ? p.profile : [];
  const profile = [];
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const r = Math.max(0, Number(pt[0]));
    const y = Number(pt[1]);
    if (profile.length > 0) {
      const prev = profile[profile.length - 1];
      if (Math.hypot(r - prev[0], y - prev[1]) < 1e-6) continue;
    }
    profile.push([r, y]);
  }
  if (profile.length < 2) throw new Error('lathe requires at least 2 profile points');

  const seg = mode === 'blockout'
    ? clampSeg(p.radialSegments, 12, 8, 16)
    : clampSeg(p.radialSegments, 28, 16, 64);

  const rings = profile.map(([r, y]) => {
    if (r <= 1e-6) return [[0, y, 0]];
    const ring = [];
    for (let i = 0; i < seg; i++) {
      const t = (i / seg) * Math.PI * 2;
      ring.push([r * Math.cos(t), y, r * Math.sin(t)]);
    }
    return ring;
  });

  const tris = [];
  const firstR = profile[0][0];
  const lastR = profile[profile.length - 1][0];
  if (firstR > 1e-6) {
    const bc = [0, profile[0][1], 0];
    for (let i = 0; i < seg; i++) tris.push([bc, rings[0][i], rings[0][(i + 1) % seg]]);
  }
  for (let k = 0; k < profile.length - 1; k++) {
    const aRing = rings[k];
    const bRing = rings[k + 1];
    const aPole = aRing.length === 1;
    const bPole = bRing.length === 1;
    if (aPole && bPole) continue;
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      if (aPole) tris.push([aRing[0], bRing[i], bRing[j]]);
      else if (bPole) tris.push([aRing[i], bRing[0], aRing[j]]);
      else addQuad(tris, aRing[i], bRing[i], bRing[j], aRing[j]);
    }
  }
  if (lastR > 1e-6) {
    const tc = [0, profile[profile.length - 1][1], 0];
    const last = rings[rings.length - 1];
    for (let i = 0; i < seg; i++) tris.push([tc, last[(i + 1) % seg], last[i]]);
  }
  return ensureOutwardWinding(tris);
}

function buildPrimitiveTris(shape, params, mode) {
  switch (shape) {
    case 'box': return buildBox(params || {});
    case 'cylinder': return buildCylinder(params || {}, mode);
    case 'cone': return buildCone(params || {}, mode);
    case 'sphere': return buildSphere(params || {}, mode);
    case 'torus': return buildTorus(params || {}, mode);
    case 'extrude': return buildExtrude(params || {});
    case 'lathe': return buildLathe(params || {}, mode);
    default: throw new Error(`Unsupported shape: ${shape}`);
  }
}

function transformPoint(pt, pos, rotDeg, scale) {
  let x = pt[0] * scale[0];
  let y = pt[1] * scale[1];
  let z = pt[2] * scale[2];

  const rx = rotDeg[0] * DEG2RAD;
  const ry = rotDeg[1] * DEG2RAD;
  const rz = rotDeg[2] * DEG2RAD;

  // Euler XYZ
  if (rx !== 0) {
    const c = Math.cos(rx), s = Math.sin(rx);
    [y, z] = [y * c - z * s, y * s + z * c];
  }
  if (ry !== 0) {
    const c = Math.cos(ry), s = Math.sin(ry);
    [x, z] = [x * c + z * s, -x * s + z * c];
  }
  if (rz !== 0) {
    const c = Math.cos(rz), s = Math.sin(rz);
    [x, y] = [x * c - y * s, x * s + y * c];
  }
  return [x + pos[0], y + pos[1], z + pos[2]];
}

function transformTris(tris, pos, rotDeg, scale) {
  const flip = scale[0] * scale[1] * scale[2] < 0;
  return tris.map(([a, b, c]) => {
    const ta = transformPoint(a, pos, rotDeg, scale);
    const tb = transformPoint(b, pos, rotDeg, scale);
    const tc = transformPoint(c, pos, rotDeg, scale);
    return flip ? [ta, tc, tb] : [ta, tb, tc];
  });
}

function mirrorTris(tris, axis) {
  const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const m = (p) => {
    const q = [p[0], p[1], p[2]];
    q[idx] = -q[idx];
    return q;
  };
  return tris.map(([a, b, c]) => [m(a), m(c), m(b)]);
}

function trisToFlatArrays(tris) {
  const positions = new Float32Array(tris.length * 9);
  const normals = new Float32Array(tris.length * 9);
  const useU32 = tris.length * 3 > 65535;
  const indices = useU32 ? new Uint32Array(tris.length * 3) : new Uint16Array(tris.length * 3);
  for (let t = 0; t < tris.length; t++) {
    const [a, b, c] = tris[t];
    const n = vecNorm(vecCross(vecSub(b, a), vecSub(c, a)));
    const base = t * 9;
    positions[base] = a[0]; positions[base + 1] = a[1]; positions[base + 2] = a[2];
    positions[base + 3] = b[0]; positions[base + 4] = b[1]; positions[base + 5] = b[2];
    positions[base + 6] = c[0]; positions[base + 7] = c[1]; positions[base + 8] = c[2];
    for (let k = 0; k < 3; k++) {
      normals[base + k * 3] = n[0];
      normals[base + k * 3 + 1] = n[1];
      normals[base + k * 3 + 2] = n[2];
      indices[t * 3 + k] = t * 3 + k;
    }
  }
  return { positions, normals, indices, indexComponentType: useU32 ? 5125 : 5123 };
}

export function validateModelSpec(spec) {
  const errors = [];
  if (!spec || typeof spec !== 'object') return { ok: false, errors: ['Spec must be a JSON object'] };
  if (!spec.meta || typeof spec.meta.name !== 'string' || !spec.meta.name.trim()) {
    errors.push('meta.name is required');
  }
  if (!spec.materials || typeof spec.materials !== 'object') {
    errors.push('materials map is required');
  }
  if (!Array.isArray(spec.parts) || spec.parts.length === 0) {
    errors.push('parts must be a non-empty array');
  } else {
    const seen = new Set();
    for (const part of spec.parts) {
      if (!part?.id || typeof part.id !== 'string') errors.push('Every part requires a string id');
      else if (seen.has(part.id)) errors.push(`Duplicate part id: ${part.id}`);
      else seen.add(part.id);
      if (!VALID_SHAPES.has(part?.shape)) errors.push(`Part "${part?.id}" has invalid shape "${part?.shape}"`);
      if (part?.material && spec.materials && !(part.material in spec.materials)) {
        errors.push(`Part "${part.id}" references undefined material "${part.material}"`);
      }
      if (part?.scale && Array.isArray(part.scale) && part.scale.some((s) => Number(s) === 0)) {
        errors.push(`Part "${part.id}" has zero scale component`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

export function buildSceneFromSpec(spec, options = {}) {
  const validation = validateModelSpec(spec);
  if (!validation.ok) throw new Error(`Invalid model-spec.json: ${validation.errors.join('; ')}`);
  const mode = options.mode === 'detail' ? 'detail' : 'blockout';
  const materials = [];
  const matIndexMap = new Map();
  for (const [id, m] of Object.entries(spec.materials)) {
    matIndexMap.set(id, materials.length);
    materials.push({
      id,
      color: m.color || '#94a3b8',
      rgba: hexToRgba(m.color || '#94a3b8'),
      roughness: m.roughness !== undefined ? Math.max(0, Math.min(1, Number(m.roughness))) : 0.65,
      metalness: m.metalness !== undefined ? Math.max(0, Math.min(1, Number(m.metalness))) : 0.1,
    });
  }

  const parts = [];
  for (const part of spec.parts) {
    const baseLocal = buildPrimitiveTris(part.shape, part.params || {}, mode);
    const basePos = Array.isArray(part.position) ? part.position.map(Number) : [0, 0, 0];
    const baseRot = Array.isArray(part.rotationDeg) ? part.rotationDeg.map(Number) : [0, 0, 0];
    const baseScale = Array.isArray(part.scale) ? part.scale.map(Number) : [1, 1, 1];
    const matIdx = part.material && matIndexMap.has(part.material) ? matIndexMap.get(part.material) : 0;

    const instances = [];
    if (part.array && Number(part.array.count) > 1) {
      const count = Math.min(64, Math.max(1, Math.round(Number(part.array.count))));
      if (part.array.type === 'radial') {
        const radius = Number(part.array.radius) || 0;
        for (let i = 0; i < count; i++) {
          const ang = (i / count) * Math.PI * 2;
          const pos = [basePos[0] + Math.cos(ang) * radius, basePos[1], basePos[2] + Math.sin(ang) * radius];
          const rot = [baseRot[0], baseRot[1] - (ang / DEG2RAD), baseRot[2]];
          instances.push({ id: i === 0 ? part.id : `${part.id}_${i}`, tris: transformTris(baseLocal, pos, rot, baseScale) });
        }
      } else {
        const off = Array.isArray(part.array.offset) ? part.array.offset.map(Number) : [0, 0, 0];
        for (let i = 0; i < count; i++) {
          const pos = [basePos[0] + off[0] * i, basePos[1] + off[1] * i, basePos[2] + off[2] * i];
          instances.push({ id: i === 0 ? part.id : `${part.id}_${i}`, tris: transformTris(baseLocal, pos, baseRot, baseScale) });
        }
      }
    } else {
      instances.push({ id: part.id, tris: transformTris(baseLocal, basePos, baseRot, baseScale) });
    }

    const emitMirror = ['x', 'y', 'z'].includes(part.mirror);
    for (const inst of instances) {
      parts.push({ id: inst.id, materialIndex: matIdx, tris: inst.tris });
      if (emitMirror) {
        parts.push({ id: `${inst.id}_mirror`, materialIndex: matIdx, tris: mirrorTris(inst.tris, part.mirror) });
      }
    }
  }

  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    for (const tri of part.tris) {
      for (const v of tri) {
        for (let k = 0; k < 3; k++) {
          if (v[k] < min[k]) min[k] = v[k];
          if (v[k] > max[k]) max[k] = v[k];
        }
      }
    }
  }

  const groundToZero = spec.meta?.groundToZero !== false;
  if (groundToZero && Number.isFinite(min[1]) && Math.abs(min[1]) > 1e-7) {
    const dy = -min[1];
    for (const part of parts) {
      part.tris = part.tris.map(([a, b, c]) => [
        [a[0], a[1] + dy, a[2]],
        [b[0], b[1] + dy, b[2]],
        [c[0], c[1] + dy, c[2]],
      ]);
    }
    min[1] = 0;
    max[1] += dy;
  }

  let totalTris = 0;
  const compiledParts = parts.map((p) => {
    totalTris += p.tris.length;
    const flat = trisToFlatArrays(p.tris);
    return { id: p.id, materialIndex: p.materialIndex, triangles: p.tris.length, ...flat };
  });

  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const maxTris = mode === 'blockout'
    ? Number(spec.budget?.blockoutMaxTris) || 2500
    : Number(spec.budget?.detailMaxTris) || 150000;

  return {
    name: spec.meta.name,
    units: spec.meta.units || 'm',
    mode,
    budgetMaxTris: maxTris,
    totalTriangles: totalTris,
    bounds: { min, max, size },
    materials,
    parts: compiledParts,
  };
}

export function serializeObj(scene) {
  const lines = [`# big-harness blockout: ${scene.name} (${scene.mode})`];
  let vOff = 1;
  for (const part of scene.parts) {
    lines.push(`g ${part.id}`);
    const pos = part.positions;
    const norm = part.normals;
    const vCount = pos.length / 3;
    for (let i = 0; i < vCount; i++) {
      lines.push(`v ${pos[i * 3].toFixed(5)} ${pos[i * 3 + 1].toFixed(5)} ${pos[i * 3 + 2].toFixed(5)}`);
    }
    for (let i = 0; i < vCount; i++) {
      lines.push(`vn ${norm[i * 3].toFixed(5)} ${norm[i * 3 + 1].toFixed(5)} ${norm[i * 3 + 2].toFixed(5)}`);
    }
    for (let i = 0; i < vCount; i += 3) {
      const a = vOff + i, b = vOff + i + 1, c = vOff + i + 2;
      lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
    }
    vOff += vCount;
  }
  return `${lines.join('\n')}\n`;
}

function pad4(buf, fill = 0) {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, fill)]);
}

export function serializeGlb(scene) {
  const chunks = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];

  for (const part of scene.parts) {
    const posBuf = pad4(Buffer.from(part.positions.buffer, part.positions.byteOffset, part.positions.byteLength), 0);
    const posViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: part.positions.byteLength, target: 34962 });
    chunks.push(posBuf);
    byteOffset += posBuf.length;

    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < part.positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const val = part.positions[i + k];
        if (val < min[k]) min[k] = val;
        if (val > max[k]) max[k] = val;
      }
    }
    const posAccIdx = accessors.length;
    accessors.push({ bufferView: posViewIdx, componentType: 5126, count: part.positions.length / 3, type: 'VEC3', min, max });

    const nrmBuf = pad4(Buffer.from(part.normals.buffer, part.normals.byteOffset, part.normals.byteLength), 0);
    const nrmViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: part.normals.byteLength, target: 34962 });
    chunks.push(nrmBuf);
    byteOffset += nrmBuf.length;
    const nrmAccIdx = accessors.length;
    accessors.push({ bufferView: nrmViewIdx, componentType: 5126, count: part.normals.length / 3, type: 'VEC3' });

    const idxRaw = Buffer.from(part.indices.buffer, part.indices.byteOffset, part.indices.byteLength);
    const idxBuf = pad4(idxRaw, 0);
    const idxViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: idxRaw.length, target: 34963 });
    chunks.push(idxBuf);
    byteOffset += idxBuf.length;
    const idxAccIdx = accessors.length;
    accessors.push({ bufferView: idxViewIdx, componentType: part.indexComponentType, count: part.indices.length, type: 'SCALAR' });

    const meshIdx = meshes.length;
    meshes.push({
      name: part.id,
      primitives: [{ attributes: { POSITION: posAccIdx, NORMAL: nrmAccIdx }, indices: idxAccIdx, material: part.materialIndex }],
    });
    nodes.push({ name: part.id, mesh: meshIdx });
  }

  const binChunk = pad4(Buffer.concat(chunks), 0);
  const gltf = {
    asset: { version: '2.0', generator: 'big-harness compile-blockout' },
    scene: 0,
    scenes: [{ name: scene.name, nodes: nodes.map((_, i) => i) }],
    nodes,
    materials: scene.materials.map((m) => ({
      name: m.id,
      pbrMetallicRoughness: { baseColorFactor: m.rgba, metallicFactor: m.metalness, roughnessFactor: m.roughness },
    })),
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binChunk.length }],
  };

  const jsonChunk = pad4(Buffer.from(JSON.stringify(gltf), 'utf-8'), 0x20);
  const totalLen = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonChunk.length, 0);
  jsonHdr.write('JSON', 4, 'ascii');

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binChunk.length, 0);
  binHdr.write('BIN\0', 4, 'ascii');

  return Buffer.concat([header, jsonHdr, jsonChunk, binHdr, binChunk]);
}

export function generateBlockoutPreviewHtml(scene, spec) {
  const payload = {
    name: scene.name,
    units: scene.units,
    mode: scene.mode,
    budgetMaxTris: scene.budgetMaxTris,
    totalTriangles: scene.totalTriangles,
    bounds: scene.bounds,
    materials: scene.materials.map((m) => ({ id: m.id, color: m.color, rgba: m.rgba })),
    parts: scene.parts.map((p) => ({
      id: p.id,
      materialIndex: p.materialIndex,
      triangles: p.triangles,
      positions: Array.from(p.positions, (v) => Number(v.toFixed(4))),
      normals: Array.from(p.normals, (v) => Number(v.toFixed(3))),
    })),
  };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const title = String(spec?.meta?.name || scene.name).replace(/[<>&"']/g, '');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Blockout 3D · ${title}</title>
  <style>
    :root {
      --bh-bg: #f4f6f9;
      --bh-surface: #ffffff;
      --bh-border: #d8dee8;
      --bh-fg: #18202c;
      --bh-muted: #526074;
      --bh-accent: #2563eb;
      --bh-accent-fg: #ffffff;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bh-bg: #141820;
        --bh-surface: #1c222e;
        --bh-border: #2e3748;
        --bh-fg: #e6ebf2;
        --bh-muted: #98a6b8;
        --bh-accent: #60a5fa;
        --bh-accent-fg: #0f172a;
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bh-bg); color: var(--bh-fg); display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
    header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; background: var(--bh-surface); border-bottom: 1px solid var(--bh-border); }
    .title { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 14px; }
    .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: var(--bh-accent); color: var(--bh-accent-fg); text-transform: uppercase; letter-spacing: 0.04em; }
    .metrics { font-family: ui-monospace, monospace; font-size: 12px; color: var(--bh-muted); font-variant-numeric: tabular-nums; }
    main { flex: 1; display: grid; grid-template-columns: 1fr 220px; min-height: 0; }
    @media (max-width: 720px) { main { grid-template-columns: 1fr; grid-template-rows: 1fr auto; } aside { max-height: 150px; border-left: none; border-top: 1px solid var(--bh-border); } }
    .viewport { position: relative; min-width: 0; min-height: 0; }
    canvas { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; }
    canvas:active { cursor: grabbing; }
    .toolbar { position: absolute; left: 10px; top: 10px; display: flex; flex-wrap: wrap; gap: 4px; max-width: calc(100% - 20px); }
    button { font: inherit; font-size: 12px; padding: 5px 9px; border-radius: 6px; border: 1px solid var(--bh-border); background: var(--bh-surface); color: var(--bh-fg); cursor: pointer; transition: opacity 150ms ease; }
    button:hover { opacity: 0.85; }
    button:focus-visible { outline: 2px solid var(--bh-accent); outline-offset: 2px; }
    button.active { background: var(--bh-accent); color: var(--bh-accent-fg); border-color: var(--bh-accent); }
    aside { background: var(--bh-surface); border-left: 1px solid var(--bh-border); padding: 10px; overflow-y: auto; font-size: 12px; }
    aside h2 { margin: 0 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--bh-muted); }
    .part-btn { width: 100%; display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; text-align: left; gap: 6px; }
    .swatch { width: 10px; height: 10px; border-radius: 2px; flex-shrink: 0; border: 1px solid var(--bh-border); }
    .part-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .part-tris { font-family: ui-monospace, monospace; color: var(--bh-muted); font-size: 11px; }
    .hint { position: absolute; right: 10px; bottom: 10px; font-size: 11px; color: var(--bh-muted); background: var(--bh-surface); border: 1px solid var(--bh-border); border-radius: 6px; padding: 4px 8px; opacity: 0.9; }
    @media (prefers-reduced-motion: reduce) { button { transition: none; } }
  </style>
</head>
<body>
  <header>
    <div class="title"><span>${title}</span><span class="badge">${scene.mode}</span></div>
    <div class="metrics" id="hud-metrics"></div>
  </header>
  <main>
    <section class="viewport" aria-label="Visualizador 3D Interativo">
      <canvas id="gl-canvas"></canvas>
      <div class="toolbar" role="toolbar" aria-label="Controles de câmera e visualização">
        <button type="button" data-view="iso" class="active">Iso</button>
        <button type="button" data-view="front">Frente</button>
        <button type="button" data-view="back">Costas</button>
        <button type="button" data-view="left">Esq</button>
        <button type="button" data-view="right">Dir</button>
        <button type="button" data-view="top">Topo</button>
        <button type="button" data-shade="color" class="active">Cores</button>
        <button type="button" data-shade="clay">Clay</button>
        <button type="button" data-shade="wire">Wire</button>
        <button type="button" id="btn-grid" class="active">Grid</button>
        <button type="button" id="btn-bbox">BBox</button>
      </div>
      <div class="hint">Arraste: girar · Scroll: zoom · Shift+arraste: pan</div>
    </section>
    <aside>
      <h2>Peças (${scene.parts.length})</h2>
      <div id="parts-list"></div>
    </aside>
  </main>
  <script>
  const MODEL = ${safeJson};
  const hud = document.getElementById('hud-metrics');
  const sz = MODEL.bounds.size;
  hud.textContent = sz.map(n => n.toFixed(2)).join(' × ') + ' ' + MODEL.units + ' · ' + MODEL.totalTriangles + '/' + MODEL.budgetMaxTris + ' tris · minY=' + MODEL.bounds.min[1].toFixed(3);

  const canvas = document.getElementById('gl-canvas');
  const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
  const center = MODEL.bounds.min.map((m, i) => (m + MODEL.bounds.max[i]) / 2);
  const diag = Math.max(0.5, Math.hypot(sz[0], sz[1], sz[2]));

  let state = { yaw: 0.72, pitch: 0.42, dist: diag * 1.9, pan: [0, 0, 0], shade: 'color', grid: true, bbox: false, focusPart: null };

  const partsList = document.getElementById('parts-list');
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'part-btn active';
  allBtn.innerHTML = '<span class="part-name">Todas as peças</span><span class="part-tris">' + MODEL.totalTriangles + '</span>';
  allBtn.onclick = () => { state.focusPart = null; updatePartButtons(); draw(); };
  partsList.appendChild(allBtn);

  const partButtons = [];
  for (const p of MODEL.parts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'part-btn';
    const col = (MODEL.materials[p.materialIndex] || { color: '#94a3b8' }).color;
    b.innerHTML = '<span class="swatch" style="background:' + col + '"></span><span class="part-name"></span><span class="part-tris">' + p.triangles + '</span>';
    b.querySelector('.part-name').textContent = p.id;
    b.onclick = () => { state.focusPart = state.focusPart === p.id ? null : p.id; updatePartButtons(); draw(); };
    partsList.appendChild(b);
    partButtons.push([p.id, b]);
  }
  function updatePartButtons() {
    allBtn.classList.toggle('active', state.focusPart === null);
    for (const [id, b] of partButtons) b.classList.toggle('active', state.focusPart === id);
  }

  function mat4Mul(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
    }
    return out;
  }
  function mat4Perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
    return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
  }
  function mat4LookAt(eye, tgt, up) {
    const sub = (a,b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
    const norm = v => { const l = Math.hypot(v[0],v[1],v[2]) || 1; return [v[0]/l,v[1]/l,v[2]/l]; };
    const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
    const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
    const z = norm(sub(eye, tgt)), x = norm(cross(up, z)), y = cross(z, x);
    return new Float32Array([x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0, -dot(x,eye),-dot(y,eye),-dot(z,eye),1]);
  }

  function compileShader(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
    return s;
  }
  const gVerts = [];
  const gExt = Math.max(1, Math.ceil(diag * 1.4));
  const step = gExt / 10;
  for (let i = -10; i <= 10; i++) {
    const p = i * step;
    gVerts.push(p, 0, -gExt, p, 0, gExt, -gExt, 0, p, gExt, 0, p);
  }
  const mn = MODEL.bounds.min, mx = MODEL.bounds.max;
  const bv = [
    mn[0],mn[1],mn[2], mx[0],mn[1],mn[2], mx[0],mn[1],mn[2], mx[0],mn[1],mx[2], mx[0],mn[1],mx[2], mn[0],mn[1],mx[2], mn[0],mn[1],mx[2], mn[0],mn[1],mn[2],
    mn[0],mx[1],mn[2], mx[0],mx[1],mn[2], mx[0],mx[1],mn[2], mx[0],mx[1],mx[2], mx[0],mx[1],mx[2], mn[0],mx[1],mx[2], mn[0],mx[1],mx[2], mn[0],mx[1],mn[2],
    mn[0],mn[1],mn[2], mn[0],mx[1],mn[2], mx[0],mn[1],mn[2], mx[0],mx[1],mn[2], mx[0],mn[1],mx[2], mx[0],mx[1],mx[2], mn[0],mn[1],mx[2], mn[0],mx[1],mx[2],
  ];

  let use2D = !gl;
  let prog = null, partBufs = [], gridBuf = null, bboxBuf = null;
  if (gl) {
    const vsSrc = [
      '#version 300 es',
      'in vec3 aPos;',
      'in vec3 aNorm;',
      'uniform mat4 uMVP;',
      'out vec3 vNorm;',
      'void main() {',
      '  vNorm = aNorm;',
      '  gl_Position = uMVP * vec4(aPos, 1.0);',
      '}',
    ].join('\\n');
    const fsSrc = [
      '#version 300 es',
      'precision mediump float;',
      'in vec3 vNorm;',
      'uniform vec4 uColor;',
      'uniform float uUnlit;',
      'out vec4 outColor;',
      'void main() {',
      '  if (uUnlit > 0.5) { outColor = uColor; return; }',
      '  vec3 n = normalize(vNorm);',
      '  float d = max(dot(n, normalize(vec3(0.55, 0.85, 0.45))), 0.0);',
      '  float b = max(dot(n, normalize(vec3(-0.6, -0.2, -0.5))), 0.0) * 0.25;',
      '  float lit = 0.36 + 0.64 * d + b;',
      '  outColor = vec4(uColor.rgb * lit, uColor.a);',
      '}',
    ].join('\\n');
    const vs = compileShader(gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl.FRAGMENT_SHADER, fsSrc);
    if (vs && fs) {
      prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        prog = null;
        use2D = true;
      }
    } else {
      use2D = true;
    }
    if (!use2D && prog) {
      const lp = gl.getAttribLocation(prog, 'aPos');
      const ln = gl.getAttribLocation(prog, 'aNorm');
      partBufs = MODEL.parts.map(p => {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const pv = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, pv);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(p.positions), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(lp);
        gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
        const nv = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, nv);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(p.normals), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(ln);
        gl.vertexAttribPointer(ln, 3, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);
        const edges = [];
        for (let i = 0; i < p.positions.length; i += 9) {
          const a = p.positions.slice(i,i+3), b = p.positions.slice(i+3,i+6), c = p.positions.slice(i+6,i+9);
          edges.push(...a,...b, ...b,...c, ...c,...a);
        }
        const wv = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, wv);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(edges), gl.STATIC_DRAW);
        return { id: p.id, vao, pv, wv, count: p.positions.length / 3, edgeCount: edges.length / 3, rgba: (MODEL.materials[p.materialIndex]||{rgba:[0.6,0.65,0.72,1]}).rgba };
      });
      gridBuf = { buf: gl.createBuffer(), count: gVerts.length / 3 };
      gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf.buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(gVerts), gl.STATIC_DRAW);
      bboxBuf = { buf: gl.createBuffer(), count: bv.length / 3 };
      gl.bindBuffer(gl.ARRAY_BUFFER, bboxBuf.buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(bv), gl.STATIC_DRAW);
    }
  }

  function detectIsDark() {
    if (document.documentElement.classList.contains('light')) return false;
    if (document.documentElement.classList.contains('dark')) return true;
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function projectPt(m, x, y, z, w, h) {
    const cx = m[0]*x + m[4]*y + m[8]*z + m[12];
    const cy = m[1]*x + m[5]*y + m[9]*z + m[13];
    const cz = m[2]*x + m[6]*y + m[10]*z + m[14];
    const cw = m[3]*x + m[7]*y + m[11]*z + m[15];
    if (cw <= 0.001) return null;
    const nx = cx / cw, ny = cy / cw, nz = cz / cw;
    return [(nx * 0.5 + 0.5) * w, (0.5 - ny * 0.5) * h, nz];
  }

  function draw2D(mvp, isDark) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = isDark ? '#141820' : '#f4f6f9';
    ctx.fillRect(0, 0, W, H);

    const drawLines = (arr, color, lw) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (let i = 0; i < arr.length; i += 6) {
        const a = projectPt(mvp, arr[i], arr[i+1], arr[i+2], W, H);
        const b = projectPt(mvp, arr[i+3], arr[i+4], arr[i+5], W, H);
        if (!a || !b) continue;
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
      }
      ctx.stroke();
    };

    if (state.grid) drawLines(gVerts, isDark ? '#2e3748' : '#cbd5e1', 1);

    const l1Len = Math.hypot(0.55, 0.85, 0.45);
    const l1 = [0.55/l1Len, 0.85/l1Len, 0.45/l1Len];
    const l2Len = Math.hypot(-0.6, -0.2, -0.5);
    const l2 = [-0.6/l2Len, -0.2/l2Len, -0.5/l2Len];
    const tris = [];
    for (const p of MODEL.parts) {
      const dim = state.focusPart && state.focusPart !== p.id;
      const base = state.shade === 'clay' ? [0.76, 0.78, 0.82, 1] : (MODEL.materials[p.materialIndex] || { rgba: [0.6, 0.65, 0.72, 1] }).rgba;
      const pos = p.positions, nrm = p.normals;
      for (let i = 0; i < pos.length; i += 9) {
        const a = projectPt(mvp, pos[i], pos[i+1], pos[i+2], W, H);
        const b = projectPt(mvp, pos[i+3], pos[i+4], pos[i+5], W, H);
        const c = projectPt(mvp, pos[i+6], pos[i+7], pos[i+8], W, H);
        if (!a || !b || !c) continue;
        const area = (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]);
        if (state.shade !== 'wire' && area > 0) continue;
        const nx = nrm[i], ny = nrm[i+1], nz = nrm[i+2];
        const d = Math.max(0, nx*l1[0] + ny*l1[1] + nz*l1[2]);
        const bk = Math.max(0, nx*l2[0] + ny*l2[1] + nz*l2[2]) * 0.25;
        const lit = 0.36 + 0.64 * d + bk;
        const r = Math.min(255, Math.round(base[0] * lit * 255));
        const g = Math.min(255, Math.round(base[1] * lit * 255));
        const bl = Math.min(255, Math.round(base[2] * lit * 255));
        tris.push({ z: (a[2]+b[2]+c[2])/3, a, b, c, r, g, bl, dim, wire: state.shade === 'wire' || state.focusPart === p.id });
      }
    }
    tris.sort((x, y) => y.z - x.z);
    for (const t of tris) {
      ctx.beginPath();
      ctx.moveTo(t.a[0], t.a[1]);
      ctx.lineTo(t.b[0], t.b[1]);
      ctx.lineTo(t.c[0], t.c[1]);
      ctx.closePath();
      if (state.shade !== 'wire') {
        ctx.fillStyle = 'rgba(' + t.r + ',' + t.g + ',' + t.bl + ',' + (t.dim ? 0.2 : 1) + ')';
        ctx.fill();
      }
      if (t.wire) {
        ctx.strokeStyle = isDark ? 'rgba(140,191,250,0.85)' : 'rgba(37,99,235,0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    if (state.bbox) drawLines(bv, '#f59e0b', 1.5);
  }

  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    draw();
  }

  function draw() {
    const isDark = detectIsDark();
    const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    const tgt = [center[0] + state.pan[0], center[1] + state.pan[1], center[2] + state.pan[2]];
    const eye = [tgt[0] + state.dist * cp * Math.sin(state.yaw), tgt[1] + state.dist * sp, tgt[2] + state.dist * cp * Math.cos(state.yaw)];
    const proj = mat4Perspective(Math.PI / 4, canvas.width / Math.max(1, canvas.height), diag * 0.02, diag * 40);
    const view = mat4LookAt(eye, tgt, [0, 1, 0]);
    const mvp = mat4Mul(proj, view);

    if (use2D) {
      draw2D(mvp, isDark);
      return;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(isDark ? 0.08 : 0.95, isDark ? 0.095 : 0.96, isDark ? 0.125 : 0.975, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);

    gl.useProgram(prog);
    const uMVP = gl.getUniformLocation(prog, 'uMVP');
    const uColor = gl.getUniformLocation(prog, 'uColor');
    const uUnlit = gl.getUniformLocation(prog, 'uUnlit');
    gl.uniformMatrix4fv(uMVP, false, mvp);
    const lp = gl.getAttribLocation(prog, 'aPos');

    if (state.grid) {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf.buf);
      gl.enableVertexAttribArray(lp);
      gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
      gl.disableVertexAttribArray(gl.getAttribLocation(prog, 'aNorm'));
      gl.uniform1f(uUnlit, 1.0);
      gl.uniform4f(uColor, isDark ? 0.25 : 0.72, isDark ? 0.3 : 0.76, isDark ? 0.38 : 0.82, 1.0);
      gl.drawArrays(gl.LINES, 0, gridBuf.count);
    }

    for (const p of partBufs) {
      const dim = state.focusPart && state.focusPart !== p.id;
      gl.bindVertexArray(p.vao);
      if (state.shade !== 'wire') {
        gl.uniform1f(uUnlit, 0.0);
        const c = state.shade === 'clay' ? [0.76, 0.78, 0.82, 1] : p.rgba;
        const a = dim ? 0.2 : 1.0;
        if (dim) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }
        gl.uniform4f(uColor, c[0], c[1], c[2], a);
        gl.drawArrays(gl.TRIANGLES, 0, p.count);
        if (dim) gl.disable(gl.BLEND);
      }
      if (state.shade === 'wire' || state.focusPart === p.id) {
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, p.wv);
        gl.enableVertexAttribArray(lp);
        gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
        gl.disableVertexAttribArray(gl.getAttribLocation(prog, 'aNorm'));
        gl.uniform1f(uUnlit, 1.0);
        gl.uniform4f(uColor, isDark ? 0.55 : 0.15, isDark ? 0.75 : 0.35, isDark ? 0.98 : 0.82, 1.0);
        gl.drawArrays(gl.LINES, 0, p.edgeCount);
      }
    }

    if (state.bbox) {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, bboxBuf.buf);
      gl.enableVertexAttribArray(lp);
      gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
      gl.disableVertexAttribArray(gl.getAttribLocation(prog, 'aNorm'));
      gl.uniform1f(uUnlit, 1.0);
      gl.uniform4f(uColor, 0.96, 0.62, 0.04, 1.0);
      gl.drawArrays(gl.LINES, 0, bboxBuf.count);
    }
  }

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 2 }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    if (drag.pan) {
      const k = state.dist * 0.0015;
      state.pan[0] -= (Math.cos(state.yaw) * dx) * k;
      state.pan[2] += (Math.sin(state.yaw) * dx) * k;
      state.pan[1] += dy * k;
    } else {
      state.yaw -= dx * 0.009;
      state.pitch = Math.max(-1.52, Math.min(1.52, state.pitch + dy * 0.009));
    }
    draw();
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); state.dist = Math.max(diag * 0.4, Math.min(diag * 10, state.dist * (e.deltaY > 0 ? 1.12 : 0.89))); draw(); }, { passive: false });

  const views = {
    iso: [0.72, 0.42], front: [0, 0.0], back: [Math.PI, 0.0],
    left: [-Math.PI/2, 0.0], right: [Math.PI/2, 0.0], top: [0, 1.5],
  };
  document.querySelectorAll('[data-view]').forEach(btn => btn.onclick = () => {
    const v = views[btn.dataset.view];
    state.yaw = v[0]; state.pitch = v[1]; state.pan = [0, 0, 0];
    document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', b === btn));
    draw();
  });
  document.querySelectorAll('[data-shade]').forEach(btn => btn.onclick = () => {
    state.shade = btn.dataset.shade;
    document.querySelectorAll('[data-shade]').forEach(b => b.classList.toggle('active', b === btn));
    draw();
  });
  document.getElementById('btn-grid').onclick = (e) => { state.grid = !state.grid; e.target.classList.toggle('active', state.grid); draw(); };
  document.getElementById('btn-bbox').onclick = (e) => { state.bbox = !state.bbox; e.target.classList.toggle('active', state.bbox); draw(); };

  window.addEventListener('resize', resize);
  window.addEventListener('themechange', draw);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas.parentElement);
  if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);
  resize();
  </script>
</body>
</html>
`;
}

export function compileBlockout(specPath, outDir, options = {}) {
  const absSpec = resolve(specPath);
  if (!existsSync(absSpec)) throw new Error(`Spec file not found: ${absSpec}`);
  const spec = JSON.parse(readFileSync(absSpec, 'utf-8'));
  const scene = buildSceneFromSpec(spec, options);
  const absOut = resolve(outDir);
  mkdirSync(absOut, { recursive: true });

  const glbPath = join(absOut, 'blockout.glb');
  const objPath = join(absOut, 'blockout.obj');
  const previewPath = join(absOut, 'preview-blockout.html');

  const glb = serializeGlb(scene);
  const obj = serializeObj(scene);
  const html = generateBlockoutPreviewHtml(scene, spec);

  writeFileSync(glbPath, glb);
  writeFileSync(objPath, obj, 'utf-8');
  writeFileSync(previewPath, html, 'utf-8');

  return {
    ok: scene.totalTriangles <= scene.budgetMaxTris,
    name: scene.name,
    mode: scene.mode,
    units: scene.units,
    partsCount: scene.parts.length,
    totalTriangles: scene.totalTriangles,
    budgetMaxTris: scene.budgetMaxTris,
    bounds: scene.bounds,
    outputs: { glbPath, objPath, previewPath },
    glbBytes: glb.length,
  };
}

function parseCliArgs(argv) {
  const opts = { spec: '', out: './build/blockout', mode: 'blockout', json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) { opts.out = argv[++i]; }
    else if (a === '--mode' && argv[i + 1]) { opts.mode = argv[++i]; }
    else if (a === '--json') opts.json = true;
    else if (!a.startsWith('--') && !opts.spec) opts.spec = a;
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.spec) {
    console.error('Usage: node compile-blockout.mjs <spec.json> --out <dir> [--mode blockout|detail] [--json]');
    process.exit(1);
  }
  const result = compileBlockout(opts.spec, opts.out, { mode: opts.mode });
  if (opts.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`[BLOCKOUT] ${result.name} (${result.mode}): ${result.partsCount} parts, ${result.totalTriangles}/${result.budgetMaxTris} tris`);
    console.log(`  Bounds : ${result.bounds.size.map((n) => n.toFixed(3)).join(' × ')} ${result.units} (minY=${result.bounds.min[1].toFixed(3)})`);
    console.log(`  GLB    : ${result.outputs.glbPath} (${result.glbBytes} B)`);
    console.log(`  OBJ    : ${result.outputs.objPath}`);
    console.log(`  Preview: ${result.outputs.previewPath}`);
  }
  process.exit(result.ok ? 0 : 1);
}
