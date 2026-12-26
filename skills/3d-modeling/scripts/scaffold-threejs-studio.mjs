import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_JSON = `{
  "name": "threejs-local-studio",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node server.mjs",
    "build": "node build-model.mjs"
  },
  "dependencies": {
    "three": "^0.170.0",
    "three-bvh-csg": "^0.9.3"
  }
}
`;

const SERVER_MJS = `import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const ROOT = resolve(process.cwd());
const PORT = Number(process.env.PORT) || 4890;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.stl': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/api/models') {
    const dir = join(ROOT, 'models');
    const files = existsSync(dir)
      ? readdirSync(dir).filter((f) => /\\.(glb|gltf|stl)$/i.test(f))
      : [];
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ models: files }));
    return;
  }
  const rel = normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^([.][.][\\\\/])+/, '');
  const filePath = join(ROOT, rel);
  if (!filePath.startsWith(ROOT) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream' });
  res.end(readFileSync(filePath));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('Three.js Local Studio running at http://127.0.0.1:' + PORT);
});
`;

const INDEX_HTML = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Three.js Local Studio</title>
  <style>
    :root { --bg: #141820; --surface: #1d2330; --border: #2f384a; --fg: #e8edf5; --muted: #98a6b8; --accent: #60a5fa; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--fg); display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
    header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 14px; background: var(--surface); border-bottom: 1px solid var(--border); font-size: 13px; }
    .group { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    button, select { font: inherit; font-size: 12px; padding: 5px 9px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg); color: var(--fg); cursor: pointer; }
    button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button.primary { background: var(--accent); color: #0f172a; border-color: var(--accent); font-weight: 600; }
    main { flex: 1; position: relative; min-height: 0; }
    canvas { display: block; width: 100%; height: 100%; }
    #hud { position: absolute; left: 12px; bottom: 12px; font-family: ui-monospace, monospace; font-size: 12px; color: var(--muted); background: rgba(20, 24, 32, 0.85); border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; }
  </style>
  <script type="importmap">
  {
    "imports": {
      "three": "/node_modules/three/build/three.module.js",
      "three/addons/": "/node_modules/three/examples/jsm/"
    }
  }
  </script>
</head>
<body>
  <header>
    <div class="group">
      <strong>Three.js Studio</strong>
      <select id="model-select" aria-label="Selecionar modelo"></select>
      <button type="button" data-view="iso">Iso</button>
      <button type="button" data-view="front">Frente</button>
      <button type="button" data-view="back">Costas</button>
      <button type="button" data-view="left">Esq</button>
      <button type="button" data-view="right">Dir</button>
      <button type="button" data-view="top">Topo</button>
    </div>
    <div class="group">
      <button type="button" id="btn-wire">Wireframe</button>
      <button type="button" id="btn-sheet" class="primary">Contact Sheet (6 vistas)</button>
      <button type="button" id="btn-glb">Export .GLB</button>
      <button type="button" id="btn-stl">Export .STL</button>
    </div>
  </header>
  <main><div id="hud">Carregando cena...</div></main>
  <script type="module" src="./studio.js"></script>
</body>
</html>
`;

const STUDIO_JS = `import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

const main = document.querySelector('main');
const hud = document.getElementById('hud');
const select = document.getElementById('model-select');

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
main.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x141820);

const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 200);
camera.position.set(1.8, 1.3, 1.8);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0xdce7ff, 0x262c38, 0.9));
const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(4, 6, 3);
key.castShadow = true;
scene.add(key);
const rim = new THREE.DirectionalLight(0x93c5fd, 0.8);
rim.position.set(-4, 3, -4);
scene.add(rim);

const grid = new THREE.GridHelper(4, 16, 0x3b4860, 0x252d3c);
scene.add(grid);

let currentRoot = null;
let wireOn = false;
let targetCenter = new THREE.Vector3(0, 0.3, 0);
let fitDist = 2.0;

function resize() {
  const r = main.getBoundingClientRect();
  renderer.setSize(Math.max(1, r.width), Math.max(1, r.height));
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

function updateHud() {
  if (!currentRoot) { hud.textContent = 'Nenhum modelo em /models/'; return; }
  let tris = 0;
  currentRoot.traverse((o) => {
    if (o.isMesh && o.geometry) {
      tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3;
    }
  });
  const box = new THREE.Box3().setFromObject(currentRoot);
  const sz = box.getSize(new THREE.Vector3());
  hud.textContent = sz.x.toFixed(2) + ' × ' + sz.y.toFixed(2) + ' × ' + sz.z.toFixed(2) + ' m · ' + Math.round(tris) + ' tris · minY=' + box.min.y.toFixed(3);
}

function setView(name) {
  const d = fitDist;
  const map = {
    iso: [d * 0.72, d * 0.55, d * 0.72],
    front: [0, d * 0.08, d],
    back: [0, d * 0.08, -d],
    left: [-d, d * 0.08, 0],
    right: [d, d * 0.08, 0],
    top: [0, d * 1.15, 0.001],
  };
  const v = map[name] || map.iso;
  camera.position.set(targetCenter.x + v[0], targetCenter.y + v[1], targetCenter.z + v[2]);
  controls.target.copy(targetCenter);
  controls.update();
  renderer.render(scene, camera);
}

async function loadModel(file) {
  if (currentRoot) { scene.remove(currentRoot); currentRoot = null; }
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync('/models/' + file);
  currentRoot = gltf.scene;
  currentRoot.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(currentRoot);
  const box = new THREE.Box3().setFromObject(currentRoot);
  targetCenter = box.getCenter(new THREE.Vector3());
  fitDist = Math.max(0.6, box.getSize(new THREE.Vector3()).length() * 1.6);
  setView('iso');
  updateHud();
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

document.querySelectorAll('[data-view]').forEach((btn) => { btn.onclick = () => setView(btn.dataset.view); });
document.getElementById('btn-wire').onclick = () => {
  wireOn = !wireOn;
  if (currentRoot) currentRoot.traverse((o) => { if (o.isMesh && o.material) o.material.wireframe = wireOn; });
};
document.getElementById('btn-glb').onclick = async () => {
  if (!currentRoot) return;
  const buf = await new GLTFExporter().parseAsync(currentRoot, { binary: true });
  downloadBlob(new Blob([buf], { type: 'model/gltf-binary' }), 'final-model.glb');
};
document.getElementById('btn-stl').onclick = () => {
  if (!currentRoot) return;
  const data = new STLExporter().parse(currentRoot, { binary: true });
  downloadBlob(new Blob([data], { type: 'application/octet-stream' }), 'final-model.stl');
};
document.getElementById('btn-sheet').onclick = () => {
  const views = ['front', 'back', 'left', 'right', 'top', 'iso'];
  const tileW = 480, tileH = 360;
  const sheet = document.createElement('canvas');
  sheet.width = tileW * 3;
  sheet.height = tileH * 2;
  const ctx = sheet.getContext('2d');
  const prevPos = camera.position.clone();
  const prevTgt = controls.target.clone();
  views.forEach((v, i) => {
    setView(v);
    const x = (i % 3) * tileW;
    const y = Math.floor(i / 3) * tileH;
    ctx.drawImage(renderer.domElement, x, y, tileW, tileH);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(x + 8, y + 8, 72, 24);
    ctx.fillStyle = '#e8edf5';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(v.toUpperCase(), x + 16, y + 25);
  });
  camera.position.copy(prevPos);
  controls.target.copy(prevTgt);
  controls.update();
  sheet.toBlob((blob) => downloadBlob(blob, 'contact-sheet-6views.png'));
};

async function init() {
  const res = await fetch('/api/models');
  const { models } = await res.json();
  select.innerHTML = '';
  for (const f of models) {
    const opt = document.createElement('option');
    opt.value = f; opt.textContent = f;
    select.appendChild(opt);
  }
  select.onchange = () => loadModel(select.value);
  if (models.length > 0) await loadModel(models[0]);
  else updateHud();
}
init();

(function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
})();
`;

const BUILD_MODEL_MJS = `// Phase 2 starter: replace primitives/CSG operations with your approved model-spec.json build.
import * as THREE from 'three';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const base = new Brush(new THREE.BoxGeometry(1, 0.5, 1));
const cut = new Brush(new THREE.CylinderGeometry(0.22, 0.22, 0.8, 32));
cut.position.set(0, 0.05, 0);
cut.updateMatrixWorld();

const result = new Evaluator().evaluate(base, cut, SUBTRACTION);
result.geometry = mergeVertices(result.geometry, 1e-4);
result.geometry.computeVertexNormals();
console.log('Built CSG mesh vertices:', result.geometry.attributes.position.count);
`;

const README_MD = `# Three.js Local Studio (Phase 2)

Local MIT Three.js studio generated by \`big-harness\` (\`3d-modeling\` skill). Zero external MCP plugins.

## Quick Start

\`\`\`bash
npm install
npm start
\`\`\`

Open \`http://127.0.0.1:4890\` to inspect \`models/*.glb\`, toggle wireframe, export \`.glb\` / \`.stl\`, or generate a **6-view Contact Sheet** (\`contact-sheet-6views.png\`).
`;

export function scaffoldThreejsStudio(targetDir, options = {}) {
  const absOut = resolve(targetDir);
  mkdirSync(join(absOut, 'models'), { recursive: true });

  const files = {
    'package.json': PACKAGE_JSON,
    'server.mjs': SERVER_MJS,
    'index.html': INDEX_HTML,
    'studio.js': STUDIO_JS,
    'build-model.mjs': BUILD_MODEL_MJS,
    'README.md': README_MD,
  };
  const written = [];
  for (const [name, content] of Object.entries(files)) {
    const dest = join(absOut, name);
    writeFileSync(dest, content, 'utf-8');
    written.push(dest);
  }

  const copied = [];
  if (options.model && existsSync(resolve(options.model))) {
    const dest = join(absOut, 'models', basename(options.model));
    copyFileSync(resolve(options.model), dest);
    copied.push(dest);
  }
  if (options.spec && existsSync(resolve(options.spec))) {
    const dest = join(absOut, 'models', 'model-spec.json');
    copyFileSync(resolve(options.spec), dest);
    copied.push(dest);
  }

  return { ok: true, outDir: absOut, written, copied };
}

function parseCliArgs(argv) {
  const opts = { out: './build/studio', model: '', spec: '', json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (a === '--model' && argv[i + 1]) opts.model = argv[++i];
    else if (a === '--spec' && argv[i + 1]) opts.spec = argv[++i];
    else if (a === '--json') opts.json = true;
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  const res = scaffoldThreejsStudio(opts.out, { model: opts.model, spec: opts.spec });
  if (opts.json) console.log(JSON.stringify(res, null, 2));
  else {
    console.log(`[STUDIO] Scaffolded Three.js Local Studio at ${res.outDir} (${res.written.length} files, ${res.copied.length} copied asset(s))`);
    console.log('  Next: cd <studio> && npm install && npm start');
  }
}
