import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSceneFromSpec } from './compile-blockout.mjs';

const FINISH_TAG_MAP = {
  none: 0,
  matte: 0,
  satin: 1,
  hull: 1,
  rubber: 2,
  tire: 2,
  solar: 3,
  emissive: 4,
  headlight: 4,
  beacon: 4,
  glass: 5,
  lens: 5,
  brushed: 6,
  metallic: 6,
  chrome: 6,
};

function qKey(x, y, z, scale = 1e4) {
  return `${Math.round(x * scale)},${Math.round(y * scale)},${Math.round(z * scale)}`;
}

function normalize3(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function inferFinishTag(matMeta, partId) {
  const explicit = String(matMeta?.finish || '').trim().toLowerCase();
  if (explicit && explicit in FINISH_TAG_MAP) return FINISH_TAG_MAP[explicit];
  const probe = `${matMeta?.id || ''} ${partId || ''}`.toLowerCase();
  if (/solar|pv|panel/.test(probe) && !/bezel|frame|rib/.test(probe)) return FINISH_TAG_MAP.solar;
  if (/tire|rubber|tread|grip/.test(probe) || (matMeta?.roughness >= 0.82 && matMeta?.metalness <= 0.1)) {
    return FINISH_TAG_MAP.rubber;
  }
  if (/light|lamp|led|beacon|glow|emissive/.test(probe) && !/bezel|housing|base|mount|stem/.test(probe)) {
    return FINISH_TAG_MAP.emissive;
  }
  if (/lens|glass|visor|optic/.test(probe) && !/bezel|frame/.test(probe)) return FINISH_TAG_MAP.glass;
  if ((matMeta?.metalness ?? 0) >= 0.65) return FINISH_TAG_MAP.brushed;
  if (/hull|body|shell|chassis|casing|dish/.test(probe) && (matMeta?.metalness ?? 0) < 0.45) {
    return FINISH_TAG_MAP.satin;
  }
  return FINISH_TAG_MAP.matte;
}

export function computeSmoothIndexedPart(part, matMeta, bounds, creaseCos = 0.74) {
  const pos = part.positions;
  const nrm = part.normals;
  const triCount = pos.length / 9;
  const height = Math.max(0.001, bounds?.size?.[1] || 1);
  const minY = bounds?.min?.[1] ?? 0;

  const posGroups = new Map();
  for (let t = 0; t < triCount; t++) {
    const base = t * 9;
    const fn = [nrm[base], nrm[base + 1], nrm[base + 2]];
    for (let k = 0; k < 3; k++) {
      const i = base + k * 3;
      const pk = qKey(pos[i], pos[i + 1], pos[i + 2]);
      let list = posGroups.get(pk);
      if (!list) {
        list = [];
        posGroups.set(pk, list);
      }
      list.push(fn);
    }
  }

  const vertMap = new Map();
  const outPos = [];
  const outNrm = [];
  const outAo = [];
  const outIdx = [];
  const pMin = [Infinity, Infinity, Infinity];
  const pMax = [-Infinity, -Infinity, -Infinity];

  for (let t = 0; t < triCount; t++) {
    const base = t * 9;
    const fn = [nrm[base], nrm[base + 1], nrm[base + 2]];
    for (let k = 0; k < 3; k++) {
      const i = base + k * 3;
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      if (x < pMin[0]) pMin[0] = x;
      if (y < pMin[1]) pMin[1] = y;
      if (z < pMin[2]) pMin[2] = z;
      if (x > pMax[0]) pMax[0] = x;
      if (y > pMax[1]) pMax[1] = y;
      if (z > pMax[2]) pMax[2] = z;

      const pk = qKey(x, y, z);
      const group = posGroups.get(pk);
      let sx = 0, sy = 0, sz = 0;
      for (const other of group) {
        const d = fn[0] * other[0] + fn[1] * other[1] + fn[2] * other[2];
        if (d >= creaseCos) {
          sx += other[0];
          sy += other[1];
          sz += other[2];
        }
      }
      const [nx, ny, nz] = normalize3(sx, sy, sz);
      const vk = `${pk}|${qKey(nx, ny, nz, 1e3)}`;
      let idx = vertMap.get(vk);
      if (idx === undefined) {
        idx = outPos.length / 3;
        vertMap.set(vk, idx);
        outPos.push(x, y, z);
        outNrm.push(nx, ny, nz);

        const hNorm = Math.max(0, Math.min(1, (y - minY) / (height * 0.65)));
        const upFactor = Math.max(0, Math.min(1, ny * 0.5 + 0.5));
        const ao = Math.max(0.35, Math.min(1.0, 0.52 + 0.30 * hNorm + 0.18 * upFactor));
        outAo.push(ao);
      }
      outIdx.push(idx);
    }
  }

  const posArr = new Float32Array(outPos);
  const nrmArr = new Float32Array(outNrm);
  const aoArr = new Float32Array(outAo);
  const useU32 = outPos.length / 3 > 65535;
  const idxArr = useU32 ? new Uint32Array(outIdx) : new Uint16Array(outIdx);
  const toB64 = (typed) => Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength).toString('base64');

  const center = [
    Number(((pMin[0] + pMax[0]) / 2).toFixed(4)),
    Number(((pMin[1] + pMax[1]) / 2).toFixed(4)),
    Number(((pMin[2] + pMax[2]) / 2).toFixed(4)),
  ];
  const size = [
    Number((pMax[0] - pMin[0]).toFixed(4)),
    Number((pMax[1] - pMin[1]).toFixed(4)),
    Number((pMax[2] - pMin[2]).toFixed(4)),
  ];

  return {
    id: part.id,
    mat: part.materialIndex,
    tag: inferFinishTag(matMeta, part.id),
    tris: triCount,
    vCount: outPos.length / 3,
    u32: useU32,
    min: pMin.map((v) => Number(v.toFixed(4))),
    max: pMax.map((v) => Number(v.toFixed(4))),
    center,
    size,
    pos: toB64(posArr),
    nrm: toB64(nrmArr),
    ao: toB64(aoArr),
    idx: toB64(idxArr),
  };
}

export function computeContactShadows(scene, compactParts) {
  const height = Math.max(0.001, scene.bounds?.size?.[1] || 1);
  const groundY = scene.bounds?.min?.[1] ?? 0;
  const contactThreshold = groundY + height * 0.08;
  const shadows = [];

  for (const p of compactParts) {
    if (p.min[1] <= contactThreshold) {
      const rx = Math.max(0.02, p.size[0] * 0.65);
      const rz = Math.max(0.02, p.size[2] * 0.65);
      shadows.push([p.center[0], p.center[2], Number(rx.toFixed(4)), Number(rz.toFixed(4))]);
      if (shadows.length >= 12) break;
    }
  }

  if (shadows.length === 0) {
    const cx = (scene.bounds.min[0] + scene.bounds.max[0]) / 2;
    const cz = (scene.bounds.min[2] + scene.bounds.max[2]) / 2;
    shadows.push([
      Number(cx.toFixed(4)),
      Number(cz.toFixed(4)),
      Number(Math.max(0.05, scene.bounds.size[0] * 0.55).toFixed(4)),
      Number(Math.max(0.05, scene.bounds.size[2] * 0.55).toFixed(4)),
    ]);
  }
  return shadows;
}

export function generatePbrViewerHtml(scene, options = {}) {
  const creaseCos = Number.isFinite(Number(options.creaseCos)) ? Number(options.creaseCos) : 0.74;
  const compactParts = scene.parts.map((p) => {
    const matMeta = scene.materials[p.materialIndex] || { id: 'default', roughness: 0.6, metalness: 0.1 };
    return computeSmoothIndexedPart(p, matMeta, scene.bounds, creaseCos);
  });
  const contactShadows = computeContactShadows(scene, compactParts);
  const bodyCenter = [
    Number(((scene.bounds.min[0] + scene.bounds.max[0]) / 2).toFixed(4)),
    Number(((scene.bounds.min[2] + scene.bounds.max[2]) / 2).toFixed(4)),
  ];
  const bodyShadow = [
    bodyCenter[0],
    bodyCenter[1],
    Number(Math.max(0.05, scene.bounds.size[0] * 0.56).toFixed(4)),
    Number(Math.max(0.05, scene.bounds.size[2] * 0.56).toFixed(4)),
  ];

  const payload = {
    name: scene.name,
    units: scene.units,
    mode: scene.mode,
    totalTriangles: scene.totalTriangles,
    bounds: scene.bounds,
    bodyShadow,
    contactShadows,
    materials: scene.materials.map((m) => ({
      id: m.id,
      color: m.color,
      rgba: m.rgba,
      roughness: m.roughness,
      metalness: m.metalness,
    })),
    parts: compactParts,
  };

  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const title = String(scene.name || 'model').replace(/[<>&"']/g, '');

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PBR 3D Studio · ${title}</title>
  <style>
    :root {
      --pbr-bg: #111318;
      --pbr-panel: rgba(20, 24, 32, 0.88);
      --pbr-border: rgba(148, 163, 184, 0.24);
      --pbr-fg: #e6ebf2;
      --pbr-muted: #9aa7b8;
      --pbr-accent: #60a5fa;
      --pbr-accent-fg: #0f172a;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, sans-serif;
      background: var(--pbr-bg);
      color: var(--pbr-fg);
      display: flex;
      flex-direction: column;
      height: 100vh;
      overflow: hidden;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      background: var(--pbr-panel);
      border-bottom: 1px solid var(--pbr-border);
      z-index: 2;
    }
    .brand { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
    .badge {
      font-size: 10px;
      padding: 2px 7px;
      border-radius: 999px;
      background: var(--pbr-accent);
      color: var(--pbr-accent-fg);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      font-weight: 700;
    }
    .metrics { font-family: ui-monospace, monospace; font-size: 11px; color: var(--pbr-muted); font-variant-numeric: tabular-nums; }
    .viewport { position: relative; flex: 1; min-height: 0; min-width: 0; }
    canvas { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; }
    canvas:active { cursor: grabbing; }
    .bar {
      position: absolute;
      left: 10px;
      top: 10px;
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      max-width: calc(100% - 20px);
      z-index: 2;
    }
    .sep { width: 1px; height: 22px; background: var(--pbr-border); margin: 0 3px; align-self: center; }
    button {
      font: inherit;
      font-size: 11.5px;
      padding: 5px 8px;
      border-radius: 6px;
      border: 1px solid var(--pbr-border);
      background: var(--pbr-panel);
      color: var(--pbr-fg);
      cursor: pointer;
      backdrop-filter: blur(8px);
      transition: opacity 150ms ease;
    }
    button:hover { opacity: 0.86; }
    button:focus-visible { outline: 2px solid var(--pbr-accent); outline-offset: 2px; }
    button.active { background: var(--pbr-accent); color: var(--pbr-accent-fg); border-color: var(--pbr-accent); font-weight: 600; }
    .hint {
      position: absolute;
      right: 10px;
      bottom: 10px;
      font-size: 11px;
      color: var(--pbr-muted);
      background: var(--pbr-panel);
      border: 1px solid var(--pbr-border);
      border-radius: 6px;
      padding: 4px 8px;
      pointer-events: none;
    }
    @media (prefers-reduced-motion: reduce) { button { transition: none; } }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span>${title}</span>
      <span class="badge">PBR 3D</span>
    </div>
    <div class="metrics" id="hud-metrics"></div>
  </header>
  <main class="viewport" aria-label="Render 3D PBR Interativo">
    <canvas id="gl-canvas"></canvas>
    <div class="bar" role="toolbar" aria-label="Controles do estúdio 3D">
      <button type="button" data-view="iso" class="active">Iso</button>
      <button type="button" data-view="front">Frente</button>
      <button type="button" data-view="back">Costas</button>
      <button type="button" data-view="left">Esq</button>
      <button type="button" data-view="right">Dir</button>
      <button type="button" data-view="top">Topo</button>
      <span class="sep" aria-hidden="true"></span>
      <button type="button" data-light="dark" class="active">Estúdio Escuro</button>
      <button type="button" data-light="light">Estúdio Claro</button>
      <button type="button" data-light="warm">Quente</button>
      <span class="sep" aria-hidden="true"></span>
      <button type="button" data-mode="pbr" class="active">PBR</button>
      <button type="button" data-mode="clay">Clay</button>
      <button type="button" data-mode="wire">Wire</button>
      <span class="sep" aria-hidden="true"></span>
      <button type="button" id="btn-spin">Auto-Girar</button>
      <button type="button" id="btn-png">Salvar PNG</button>
    </div>
    <div class="hint">Arraste: girar 360° · Scroll: zoom · Shift+arraste: pan</div>
  </main>
  <script>
  const MODEL = ${safeJson};
  const hud = document.getElementById('hud-metrics');
  hud.textContent = MODEL.bounds.size.map(v => v.toFixed(2)).join(' × ') + ' ' + MODEL.units + ' · ' + MODEL.totalTriangles + ' tris · ' + MODEL.parts.length + ' peças · GGX PBR WebGL2';

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  const decodedParts = MODEL.parts.map(p => ({
    ...p,
    posArr: new Float32Array(b64ToBytes(p.pos).buffer),
    nrmArr: new Float32Array(b64ToBytes(p.nrm).buffer),
    aoArr: new Float32Array(b64ToBytes(p.ao).buffer),
    idxArr: p.u32 ? new Uint32Array(b64ToBytes(p.idx).buffer) : new Uint16Array(b64ToBytes(p.idx).buffer),
  }));

  const canvas = document.getElementById('gl-canvas');
  const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
  const center = [
    (MODEL.bounds.min[0] + MODEL.bounds.max[0]) * 0.5,
    MODEL.bounds.min[1] + MODEL.bounds.size[1] * 0.45,
    (MODEL.bounds.min[2] + MODEL.bounds.max[2]) * 0.5,
  ];
  const diag = Math.max(0.25, Math.hypot(...MODEL.bounds.size));
  const floorY = MODEL.bounds.min[1];

  const state = {
    yaw: 0.68,
    pitch: 0.34,
    dist: diag * 1.48,
    pan: [0, 0, 0],
    light: 'dark',
    mode: 'pbr',
    spin: false,
  };

  function mat4Mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
    }
    return o;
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

  function makeProg(vsSrc, fsSrc) {
    const mk = (t, s) => {
      const sh = gl.createShader(t);
      gl.shaderSource(sh, s);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
      return sh;
    };
    const vs = mk(gl.VERTEX_SHADER, vsSrc);
    const fs = mk(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    return p;
  }

  let use2D = !gl;
  let pbrProg = null, floorProg = null, wireProg = null;
  let partGpu = [], floorVao = null;

  const flatShadows = new Float32Array(48);
  for (let i = 0; i < Math.min(12, MODEL.contactShadows.length); i++) {
    flatShadows.set(MODEL.contactShadows[i], i * 4);
  }

  if (gl) {
    const pbrVS = [
      '#version 300 es',
      'in vec3 aPos;',
      'in vec3 aNorm;',
      'in float aAo;',
      'uniform mat4 uMVP;',
      'out vec3 vWorldPos;',
      'out vec3 vNorm;',
      'out float vAo;',
      'void main() {',
      '  vWorldPos = aPos;',
      '  vNorm = aNorm;',
      '  vAo = aAo;',
      '  gl_Position = uMVP * vec4(aPos, 1.0);',
      '}',
    ].join('\\n');

    const pbrFS = [
      '#version 300 es',
      'precision highp float;',
      'in vec3 vWorldPos;',
      'in vec3 vNorm;',
      'in float vAo;',
      'uniform vec3 uCamPos;',
      'uniform vec3 uAlbedo;',
      'uniform float uRough;',
      'uniform float uMetal;',
      'uniform int uTag;',
      'uniform int uRenderMode;',
      'uniform int uPreset;',
      'uniform vec3 uPartCenter;',
      'uniform vec3 uPartSize;',
      'out vec4 outColor;',
      'const float PI = 3.14159265359;',
      'float hash21(vec2 p) {',
      '  p = fract(p * vec2(123.34, 456.21));',
      '  p += dot(p, p + 45.32);',
      '  return fract(p.x * p.y);',
      '}',
      'vec3 envSample(vec3 r, int preset) {',
      '  vec3 skyCol, horizonCol, groundCol, keyTint, rimTint;',
      '  if (preset == 1) {',
      '    skyCol = vec3(1.15, 1.18, 1.24); horizonCol = vec3(0.88, 0.90, 0.94); groundCol = vec3(0.45, 0.46, 0.49);',
      '    keyTint = vec3(1.0, 0.98, 0.94); rimTint = vec3(0.85, 0.92, 1.0);',
      '  } else if (preset == 2) {',
      '    skyCol = vec3(0.82, 0.56, 0.42); horizonCol = vec3(0.68, 0.36, 0.22); groundCol = vec3(0.24, 0.11, 0.06);',
      '    keyTint = vec3(1.0, 0.80, 0.62); rimTint = vec3(0.75, 0.62, 0.55);',
      '  } else {',
      '    skyCol = vec3(0.24, 0.27, 0.33); horizonCol = vec3(0.11, 0.13, 0.17); groundCol = vec3(0.04, 0.045, 0.055);',
      '    keyTint = vec3(1.0, 0.96, 0.90); rimTint = vec3(0.62, 0.78, 1.0);',
      '  }',
      '  float t = clamp(r.y * 0.5 + 0.5, 0.0, 1.0);',
      '  vec3 col = mix(groundCol, horizonCol, smoothstep(0.0, 0.52, t));',
      '  col = mix(col, skyCol, smoothstep(0.48, 1.0, t));',
      '  float soft1 = pow(max(dot(r, normalize(vec3(0.42, 0.86, 0.32))), 0.0), 10.0) * 1.9;',
      '  float soft2 = pow(max(dot(r, normalize(vec3(-0.78, 0.46, -0.45))), 0.0), 14.0) * 1.45;',
      '  float overhead = smoothstep(0.78, 0.97, r.y) * 0.95;',
      '  return col + keyTint * soft1 + rimTint * soft2 + vec3(1.0) * overhead;',
      '}',
      'float distributionGGX(vec3 N, vec3 H, float rough) {',
      '  float a = rough * rough; float a2 = a * a;',
      '  float NdotH = max(dot(N, H), 0.0);',
      '  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;',
      '  return a2 / max(PI * denom * denom, 0.0001);',
      '}',
      'float geometrySchlickGGX(float NdotV, float rough) {',
      '  float r = rough + 1.0; float k = (r * r) / 8.0;',
      '  return NdotV / max(NdotV * (1.0 - k) + k, 0.0001);',
      '}',
      'float geometrySmith(vec3 N, vec3 V, vec3 L, float rough) {',
      '  return geometrySchlickGGX(max(dot(N, V), 0.0), rough) * geometrySchlickGGX(max(dot(N, L), 0.0), rough);',
      '}',
      'vec3 fresnelSchlick(float cosT, vec3 F0) {',
      '  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosT, 0.0, 1.0), 5.0);',
      '}',
      'vec3 fresnelSchlickRough(float cosT, vec3 F0, float rough) {',
      '  return F0 + (max(vec3(1.0 - rough), F0) - F0) * pow(clamp(1.0 - cosT, 0.0, 1.0), 5.0);',
      '}',
      'vec3 acesTone(vec3 x) {',
      '  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);',
      '}',
      'void main() {',
      '  vec3 N = normalize(vNorm);',
      '  vec3 V = normalize(uCamPos - vWorldPos);',
      '  vec3 baseCol = uRenderMode == 1 ? vec3(0.60, 0.62, 0.66) : pow(max(uAlbedo, vec3(0.0)), vec3(2.2));',
      '  float rough = uRenderMode == 1 ? 0.68 : clamp(uRough, 0.05, 0.98);',
      '  float metal = uRenderMode == 1 ? 0.0 : clamp(uMetal, 0.0, 1.0);',
      '  vec3 emissive = vec3(0.0);',
      '  float microAo = 1.0;',
      '  vec3 span = max(uPartSize, vec3(0.001));',
      '  vec3 rel = (vWorldPos - uPartCenter) / span;',
      '  if (uRenderMode == 0) {',
      '    if (uTag == 3 && abs(N.y) > 0.65) {',
      '      vec2 uv = rel.xz + 0.5;',
      '      vec2 cell = fract(uv * vec2(6.0, 8.0));',
      '      float edge = smoothstep(0.025, 0.06, cell.x) * smoothstep(0.025, 0.06, 1.0 - cell.x) * smoothstep(0.025, 0.06, cell.y) * smoothstep(0.025, 0.06, 1.0 - cell.y);',
      '      float bus = smoothstep(0.015, 0.0, abs(fract(uv.x * 18.0) - 0.5));',
      '      vec3 silicon = baseCol * (0.85 + 0.22 * hash21(floor(uv * vec2(6.0, 8.0))));',
      '      baseCol = mix(vec3(0.72, 0.76, 0.84), silicon, edge);',
      '      baseCol = mix(baseCol, vec3(0.65, 0.72, 0.84), bus * edge * 0.25);',
      '      rough = mix(0.28, 0.12, edge); metal = mix(0.85, 0.35, edge);',
      '    } else if (uTag == 2) {',
      '      vec2 ryz = vWorldPos.yz - uPartCenter.yz;',
      '      float ang = atan(ryz.y, ryz.x);',
      '      float rad = length(ryz) / max(0.001, max(span.y, span.z) * 0.5);',
      '      float tread = step(0.45, fract((ang / (2.0 * PI)) * 18.0 + sign(rel.x) * rel.x * 2.0));',
      '      float rimMask = smoothstep(0.72, 0.86, rad);',
      '      float grain = (hash21(vWorldPos.yz * 380.0 + vWorldPos.x * 80.0) - 0.5) * 0.03;',
      '      float groove = mix(1.0, mix(0.55, 1.12, tread), rimMask * (1.0 - abs(N.x)));',
      '      baseCol = max(vec3(0.008), (baseCol + grain) * groove);',
      '      rough = mix(0.92, 0.78, tread * rimMask);',
      '      microAo = mix(0.72, 1.0, groove);',
      '    } else if (uTag == 1) {',
      '      float seam = max(smoothstep(0.003, 0.0005, abs(fract(rel.x * 3.0) - 0.5)), smoothstep(0.003, 0.0005, abs(fract(rel.y * 2.0) - 0.5)));',
      '      float grain = (hash21(floor(vWorldPos.xz * 220.0) + vWorldPos.y * 45.0) - 0.5) * 0.014;',
      '      baseCol = clamp(baseCol + grain, 0.0, 1.0) * (1.0 - 0.09 * seam);',
      '      rough = min(rough, 0.42);',
      '    } else if (uTag == 4) {',
      '      float core = pow(max(dot(N, V), 0.0), 1.3);',
      '      emissive = pow(max(uAlbedo, vec3(0.1)), vec3(1.6)) * (0.65 + 1.55 * core) * 1.9;',
      '      rough = 0.14;',
      '    } else if (uTag == 5) {',
      '      rough = 0.08;',
      '      metal = max(metal, 0.22);',
      '    } else if (uTag == 6) {',
      '      float brush = (hash21(vec2(vWorldPos.y * 260.0, vWorldPos.z * 70.0)) - 0.5) * 0.035;',
      '      baseCol = clamp(baseCol + brush * 0.3, 0.0, 1.0);',
      '      rough = clamp(rough + brush, 0.08, 0.65);',
      '    }',
      '  }',
      '  vec3 F0 = mix(vec3(0.04), baseCol, metal);',
      '  vec3 Ldirs[3]; vec3 Lcols[3];',
      '  if (uPreset == 1) {',
      '    Ldirs[0] = normalize(vec3(0.55, 0.80, 0.50)); Lcols[0] = vec3(3.1, 3.05, 2.95);',
      '    Ldirs[1] = normalize(vec3(-0.75, 0.45, -0.45)); Lcols[1] = vec3(1.5, 1.65, 1.9);',
      '    Ldirs[2] = normalize(vec3(-0.15, 0.35, 0.90)); Lcols[2] = vec3(0.85, 0.88, 0.94);',
      '  } else if (uPreset == 2) {',
      '    Ldirs[0] = normalize(vec3(0.68, 0.58, 0.42)); Lcols[0] = vec3(3.8, 2.75, 1.95);',
      '    Ldirs[1] = normalize(vec3(-0.72, 0.40, -0.55)); Lcols[1] = vec3(1.3, 1.05, 0.95);',
      '    Ldirs[2] = normalize(vec3(0.0, 0.25, 0.95)); Lcols[2] = vec3(0.75, 0.48, 0.32);',
      '  } else {',
      '    Ldirs[0] = normalize(vec3(0.55, 0.82, 0.48)); Lcols[0] = vec3(3.4, 3.25, 3.05);',
      '    Ldirs[1] = normalize(vec3(-0.78, 0.48, -0.48)); Lcols[1] = vec3(1.35, 1.68, 2.25);',
      '    Ldirs[2] = normalize(vec3(-0.20, 0.28, 0.92)); Lcols[2] = vec3(0.78, 0.84, 0.96);',
      '  }',
      '  vec3 Lo = vec3(0.0);',
      '  for (int i = 0; i < 3; i++) {',
      '    vec3 L = Ldirs[i]; vec3 H = normalize(V + L);',
      '    float NdotL = max(dot(N, L), 0.0);',
      '    float NDF = distributionGGX(N, H, rough);',
      '    float G = geometrySmith(N, V, L, rough);',
      '    vec3 F = fresnelSchlick(max(dot(H, V), 0.0), F0);',
      '    vec3 spec = (NDF * G * F) / max(4.0 * max(dot(N, V), 0.0) * NdotL + 0.001, 0.001);',
      '    vec3 kD = (vec3(1.0) - F) * (1.0 - metal);',
      '    Lo += (kD * baseCol / PI + spec) * Lcols[i] * NdotL;',
      '  }',
      '  vec3 R = reflect(-V, N);',
      '  vec3 F_ibl = fresnelSchlickRough(max(dot(N, V), 0.0), F0, rough);',
      '  vec3 kD_ibl = (vec3(1.0) - F_ibl) * (1.0 - metal);',
      '  vec3 ambient = (kD_ibl * baseCol * envSample(N, uPreset) * 0.55 + envSample(R, uPreset) * (1.0 - rough * 0.65) * F_ibl * (0.95 - rough * 0.45)) * vAo * microAo;',
      '  vec3 color = acesTone(ambient + Lo * (0.55 + 0.45 * vAo) + emissive);',
      '  outColor = vec4(pow(max(color, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);',
      '}',
    ].join('\\n');

    const floorVS = [
      '#version 300 es',
      'in vec3 aPos;',
      'uniform mat4 uMVP;',
      'out vec3 vPos;',
      'void main() { vPos = aPos; gl_Position = uMVP * vec4(aPos, 1.0); }',
    ].join('\\n');

    const floorFS = [
      '#version 300 es',
      'precision highp float;',
      'in vec3 vPos;',
      'uniform int uPreset;',
      'uniform vec4 uBodyShadow;',
      'uniform vec4 uShadows[12];',
      'uniform int uShadowCount;',
      'uniform float uFloorScale;',
      'out vec4 outColor;',
      'void main() {',
      '  vec3 baseCol = uPreset == 1 ? vec3(0.86, 0.88, 0.91) : (uPreset == 2 ? vec3(0.38, 0.19, 0.11) : vec3(0.095, 0.105, 0.125));',
      '  vec3 bgCol   = uPreset == 1 ? vec3(0.92, 0.94, 0.96) : (uPreset == 2 ? vec3(0.46, 0.24, 0.14) : vec3(0.055, 0.062, 0.075));',
      '  vec2 bRel = (vPos.xz - uBodyShadow.xy) / max(vec2(0.01), uBodyShadow.zw);',
      '  float sh = exp(-dot(bRel, bRel)) * 0.52;',
      '  for (int i = 0; i < 12; i++) {',
      '    if (i >= uShadowCount) break;',
      '    vec4 s = uShadows[i];',
      '    vec2 sRel = (vPos.xz - s.xy) / max(vec2(0.01), s.zw);',
      '    sh = max(sh, exp(-dot(sRel, sRel)) * 0.72);',
      '  }',
      '  float d = length(vPos.xz - uBodyShadow.xy) / max(0.25, uFloorScale);',
      '  float vignette = smoothstep(0.18, 1.0, d);',
      '  vec3 col = mix(baseCol * (1.0 - clamp(sh, 0.0, 0.78) * (uPreset == 1 ? 0.52 : 0.82)), bgCol, vignette);',
      '  outColor = vec4(col, 1.0);',
      '}',
    ].join('\\n');

    const wireVS = [
      '#version 300 es',
      'in vec3 aPos;',
      'uniform mat4 uMVP;',
      'void main() { gl_Position = uMVP * vec4(aPos, 1.0); }',
    ].join('\\n');

    const wireFS = [
      '#version 300 es',
      'precision mediump float;',
      'uniform vec4 uColor;',
      'out vec4 outColor;',
      'void main() { outColor = uColor; }',
    ].join('\\n');

    pbrProg = makeProg(pbrVS, pbrFS);
    floorProg = makeProg(floorVS, floorFS);
    wireProg = makeProg(wireVS, wireFS);
    if (!pbrProg || !floorProg || !wireProg) {
      use2D = true;
    } else {
      const aPos = gl.getAttribLocation(pbrProg, 'aPos');
      const aNorm = gl.getAttribLocation(pbrProg, 'aNorm');
      const aAo = gl.getAttribLocation(pbrProg, 'aAo');
      const wa = gl.getAttribLocation(wireProg, 'aPos');

      partGpu = decodedParts.map(p => {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const pb = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, pb);
        gl.bufferData(gl.ARRAY_BUFFER, p.posArr, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

        const nb = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, nb);
        gl.bufferData(gl.ARRAY_BUFFER, p.nrmArr, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(aNorm);
        gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);

        const ab = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, ab);
        gl.bufferData(gl.ARRAY_BUFFER, p.aoArr, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(aAo);
        gl.vertexAttribPointer(aAo, 1, gl.FLOAT, false, 0, 0);

        const ib = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, p.idxArr, gl.STATIC_DRAW);
        gl.bindVertexArray(null);

        const wVao = gl.createVertexArray();
        gl.bindVertexArray(wVao);
        const edges = [];
        for (let i = 0; i < p.idxArr.length; i += 3) {
          const i0 = p.idxArr[i]*3, i1 = p.idxArr[i+1]*3, i2 = p.idxArr[i+2]*3;
          edges.push(
            p.posArr[i0], p.posArr[i0+1], p.posArr[i0+2], p.posArr[i1], p.posArr[i1+1], p.posArr[i1+2],
            p.posArr[i1], p.posArr[i1+1], p.posArr[i1+2], p.posArr[i2], p.posArr[i2+1], p.posArr[i2+2],
            p.posArr[i2], p.posArr[i2+1], p.posArr[i2+2], p.posArr[i0], p.posArr[i0+1], p.posArr[i0+2]
          );
        }
        const wb = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, wb);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(edges), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(wa);
        gl.vertexAttribPointer(wa, 3, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);

        const mat = MODEL.materials[p.mat] || { rgba: [0.7, 0.72, 0.76, 1], roughness: 0.5, metalness: 0.2 };
        return {
          vao, wVao,
          idxCount: p.idxArr.length,
          idxType: p.u32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
          edgeCount: edges.length / 3,
          albedo: [mat.rgba[0], mat.rgba[1], mat.rgba[2]],
          roughness: mat.roughness,
          metalness: mat.metalness,
          tag: p.tag,
          center: p.center,
          size: p.size,
        };
      });

      const fs = Math.max(2.5, diag * 5.0);
      const fVerts = new Float32Array([
        center[0]-fs, floorY, center[2]-fs, center[0]-fs, floorY, center[2]+fs, center[0]+fs, floorY, center[2]+fs,
        center[0]-fs, floorY, center[2]-fs, center[0]+fs, floorY, center[2]+fs, center[0]+fs, floorY, center[2]-fs,
      ]);
      floorVao = gl.createVertexArray();
      gl.bindVertexArray(floorVao);
      const fb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, fb);
      gl.bufferData(gl.ARRAY_BUFFER, fVerts, gl.STATIC_DRAW);
      const fa = gl.getAttribLocation(floorProg, 'aPos');
      gl.enableVertexAttribArray(fa);
      gl.vertexAttribPointer(fa, 3, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
    }
  }

  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    draw();
  }

  function draw2D(mvp) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = state.light === 'light' ? '#e5e9f0' : (state.light === 'warm' ? '#63301c' : '#111318');
    ctx.fillRect(0, 0, W, H);
    const proj = (x, y, z) => {
      const cx = mvp[0]*x+mvp[4]*y+mvp[8]*z+mvp[12];
      const cy = mvp[1]*x+mvp[5]*y+mvp[9]*z+mvp[13];
      const cz = mvp[2]*x+mvp[6]*y+mvp[10]*z+mvp[14];
      const cw = mvp[3]*x+mvp[7]*y+mvp[11]*z+mvp[15];
      if (cw <= 0.001) return null;
      return [(cx/cw*0.5+0.5)*W, (0.5-cy/cw*0.5)*H, cz/cw];
    };
    const l = [0.48, 0.78, 0.40];
    const tris = [];
    for (const p of decodedParts) {
      const mat = MODEL.materials[p.mat] || { rgba: [0.7, 0.72, 0.76, 1] };
      const col = state.mode === 'clay' ? [0.75, 0.77, 0.80] : mat.rgba;
      for (let i = 0; i < p.idxArr.length; i += 3) {
        const i0 = p.idxArr[i]*3, i1 = p.idxArr[i+1]*3, i2 = p.idxArr[i+2]*3;
        const a = proj(p.posArr[i0], p.posArr[i0+1], p.posArr[i0+2]);
        const b = proj(p.posArr[i1], p.posArr[i1+1], p.posArr[i1+2]);
        const c = proj(p.posArr[i2], p.posArr[i2+1], p.posArr[i2+2]);
        if (!a || !b || !c) continue;
        if (state.mode !== 'wire' && (b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]) > 0) continue;
        const lit = 0.38 + 0.62 * Math.max(0, p.nrmArr[i0]*l[0]+p.nrmArr[i0+1]*l[1]+p.nrmArr[i0+2]*l[2]);
        tris.push({ z: (a[2]+b[2]+c[2])/3, a, b, c, r: Math.round(col[0]*lit*255), g: Math.round(col[1]*lit*255), bl: Math.round(col[2]*lit*255) });
      }
    }
    tris.sort((x, y) => y.z - x.z);
    for (const t of tris) {
      ctx.beginPath(); ctx.moveTo(t.a[0], t.a[1]); ctx.lineTo(t.b[0], t.b[1]); ctx.lineTo(t.c[0], t.c[1]); ctx.closePath();
      if (state.mode !== 'wire') { ctx.fillStyle = 'rgb(' + t.r + ',' + t.g + ',' + t.bl + ')'; ctx.fill(); }
      else { ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 0.7; ctx.stroke(); }
    }
  }

  function draw() {
    const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    const tgt = [center[0] + state.pan[0], center[1] + state.pan[1], center[2] + state.pan[2]];
    const eye = [tgt[0] + state.dist * cp * Math.sin(state.yaw), tgt[1] + state.dist * sp, tgt[2] + state.dist * cp * Math.cos(state.yaw)];
    const proj = mat4Perspective(38 * Math.PI / 180, canvas.width / Math.max(1, canvas.height), diag * 0.02, diag * 35);
    const view = mat4LookAt(eye, tgt, [0, 1, 0]);
    const mvp = mat4Mul(proj, view);

    if (use2D) { draw2D(mvp); return; }

    const preset = state.light === 'light' ? 1 : (state.light === 'warm' ? 2 : 0);
    const bg = preset === 1 ? [0.92, 0.94, 0.96, 1] : (preset === 2 ? [0.46, 0.24, 0.14, 1] : [0.055, 0.062, 0.075, 1]);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);

    gl.useProgram(floorProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(floorProg, 'uMVP'), false, mvp);
    gl.uniform1i(gl.getUniformLocation(floorProg, 'uPreset'), preset);
    gl.uniform4f(gl.getUniformLocation(floorProg, 'uBodyShadow'), ...MODEL.bodyShadow);
    gl.uniform4fv(gl.getUniformLocation(floorProg, 'uShadows[0]'), flatShadows);
    gl.uniform1i(gl.getUniformLocation(floorProg, 'uShadowCount'), Math.min(12, MODEL.contactShadows.length));
    gl.uniform1f(gl.getUniformLocation(floorProg, 'uFloorScale'), diag * 3.4);
    gl.bindVertexArray(floorVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    if (state.mode === 'wire') {
      gl.useProgram(wireProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(wireProg, 'uMVP'), false, mvp);
      const wc = preset === 1 ? [0.12, 0.30, 0.68, 1] : [0.45, 0.72, 1.0, 1];
      gl.uniform4f(gl.getUniformLocation(wireProg, 'uColor'), wc[0], wc[1], wc[2], wc[3]);
      for (const p of partGpu) { gl.bindVertexArray(p.wVao); gl.drawArrays(gl.LINES, 0, p.edgeCount); }
      return;
    }

    gl.useProgram(pbrProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(pbrProg, 'uMVP'), false, mvp);
    gl.uniform3f(gl.getUniformLocation(pbrProg, 'uCamPos'), eye[0], eye[1], eye[2]);
    gl.uniform1i(gl.getUniformLocation(pbrProg, 'uRenderMode'), state.mode === 'clay' ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(pbrProg, 'uPreset'), preset);
    const uAlb = gl.getUniformLocation(pbrProg, 'uAlbedo');
    const uRgh = gl.getUniformLocation(pbrProg, 'uRough');
    const uMet = gl.getUniformLocation(pbrProg, 'uMetal');
    const uTag = gl.getUniformLocation(pbrProg, 'uTag');
    const uCtr = gl.getUniformLocation(pbrProg, 'uPartCenter');
    const uSiz = gl.getUniformLocation(pbrProg, 'uPartSize');

    for (const p of partGpu) {
      gl.uniform3f(uAlb, p.albedo[0], p.albedo[1], p.albedo[2]);
      gl.uniform1f(uRgh, p.roughness);
      gl.uniform1f(uMet, p.metalness);
      gl.uniform1i(uTag, p.tag);
      gl.uniform3f(uCtr, p.center[0], p.center[1], p.center[2]);
      gl.uniform3f(uSiz, p.size[0], p.size[1], p.size[2]);
      gl.bindVertexArray(p.vao);
      gl.drawElements(gl.TRIANGLES, p.idxCount, p.idxType, 0);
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
      const k = state.dist * 0.0014;
      state.pan[0] -= Math.cos(state.yaw) * dx * k;
      state.pan[2] += Math.sin(state.yaw) * dx * k;
      state.pan[1] += dy * k;
    } else {
      state.yaw -= dx * 0.0085;
      state.pitch = Math.max(0.03, Math.min(1.50, state.pitch + dy * 0.0085));
    }
    draw();
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.dist = Math.max(diag * 0.5, Math.min(diag * 5.0, state.dist * (e.deltaY > 0 ? 1.1 : 0.91)));
    draw();
  }, { passive: false });

  const views = {
    iso: [0.68, 0.34], front: [0, 0.16], back: [Math.PI, 0.18],
    left: [-Math.PI/2, 0.16], right: [Math.PI/2, 0.16], top: [0, 1.48],
  };
  document.querySelectorAll('[data-view]').forEach(btn => btn.onclick = () => {
    const v = views[btn.dataset.view];
    state.yaw = v[0]; state.pitch = v[1]; state.pan = [0, 0, 0];
    document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', b === btn));
    draw();
  });
  document.querySelectorAll('[data-light]').forEach(btn => btn.onclick = () => {
    state.light = btn.dataset.light;
    document.querySelectorAll('[data-light]').forEach(b => b.classList.toggle('active', b === btn));
    draw();
  });
  document.querySelectorAll('[data-mode]').forEach(btn => btn.onclick = () => {
    state.mode = btn.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('active', b === btn));
    draw();
  });

  let raf = 0, lastT = 0;
  function tick(t) {
    if (!state.spin) return;
    if (lastT) { state.yaw += (t - lastT) * 0.00055; draw(); }
    lastT = t;
    raf = requestAnimationFrame(tick);
  }
  document.getElementById('btn-spin').onclick = (e) => {
    state.spin = !state.spin;
    e.target.classList.toggle('active', state.spin);
    lastT = 0;
    if (state.spin) raf = requestAnimationFrame(tick);
    else cancelAnimationFrame(raf);
  };
  document.getElementById('btn-png').onclick = () => {
    draw();
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = '${title}-pbr-render.png';
    a.click();
  };

  window.addEventListener('resize', resize);
  window.addEventListener('themechange', draw);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas.parentElement);
  resize();
  </script>
</body>
</html>
`;

  return {
    html,
    partsCount: compactParts.length,
    totalTriangles: scene.totalTriangles,
    contactShadows,
  };
}

export function buildPbrViewer(specPath, outPath, options = {}) {
  const absSpec = resolve(specPath);
  if (!existsSync(absSpec)) throw new Error(`Spec file not found: ${absSpec}`);
  const spec = JSON.parse(readFileSync(absSpec, 'utf-8'));
  const mode = options.mode === 'blockout' ? 'blockout' : 'detail';
  const scene = buildSceneFromSpec(spec, { mode });
  const generated = generatePbrViewerHtml(scene, options);
  const absOut = resolve(outPath);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, generated.html, 'utf-8');
  return {
    ok: true,
    name: scene.name,
    mode,
    outPath: absOut,
    bytes: Buffer.byteLength(generated.html, 'utf-8'),
    partsCount: generated.partsCount,
    totalTriangles: generated.totalTriangles,
    contactShadowsCount: generated.contactShadows.length,
  };
}

function parseCliArgs(argv) {
  const opts = { spec: '', out: './build/preview-pbr.html', mode: 'detail', json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (a === '--mode' && argv[i + 1]) opts.mode = argv[++i];
    else if (a === '--json') opts.json = true;
    else if (!a.startsWith('--') && !opts.spec) opts.spec = a;
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.spec) {
    console.error('Usage: node render-pbr-viewer.mjs <model-spec.json> --out <preview-pbr.html> [--mode detail|blockout] [--json]');
    process.exit(1);
  }
  const res = buildPbrViewer(opts.spec, opts.out, { mode: opts.mode });
  if (opts.json) console.log(JSON.stringify(res, null, 2));
  else {
    console.log(`[PBR VIEWER] ${res.name} (${res.mode}): ${res.partsCount} parts, ${res.totalTriangles} tris, ${res.contactShadowsCount} contact shadow(s)`);
    console.log(`  Output: ${res.outPath} (${res.bytes} B)`);
  }
}
