---
name: 3d-modeling
description: >-
  Two-phase 3D modeling pipeline: low-poly parametric blockout drafts, offline
  WebGL2 PBR 3D studio renders, Three.js/CAD/Blender scaffolds, and mesh audits
  for .glb, .obj, and .stl assets.
---

# Two-Phase 3D Modeling Pipeline

Treat 3D modeling as **parametric specification -> lightweight low-poly blockout -> human approval -> final high-detail build & PBR render -> closed-loop verification**. Zero external MCP plugins required.

## 1. Phase 1 — Parametric Spec & Low-Poly Blockout
1. Author a `model-spec.json` defining real units, named parts, proportions, symmetry, materials (including optional `finish`), and polygon budgets. See [model-spec-schema.md](./references/model-spec-schema.md).
2. Compile the low-poly draft (`.glb`, `.obj`, and zero-CDN interactive `preview-blockout.html`):
   ```bash
   node ./scripts/compile-blockout.mjs ./model-spec.json --out ./build/blockout --mode blockout
   ```
   See [compile-blockout.mjs](./scripts/compile-blockout.mjs).
3. Run the deterministic geometry sensor against the compiled draft:
   ```bash
   node ./scripts/audit-mesh.mjs ./build/blockout/blockout.glb --spec ./model-spec.json --mode blockout --require-watertight
   ```
   See [audit-mesh.mjs](./scripts/audit-mesh.mjs). Fix any budget, grounding, degenerate triangle, or watertightness issues before presenting the draft.

## 2. Mandatory Approval Gate (Pause-and-Ask)
**Never jump straight to high-detail modeling.** Before starting Phase 2:
- Deliver the interactive `preview-blockout.html` (or copy into the artifact directory with `UserFacing: true`).
- Summarize dimensions (`X × Y × Z`), part count, triangle count vs. budget, and grounding status.
- Ask the user to inspect angles (`Iso`, `Frente`, `Costas`, `Esq`, `Dir`, `Topo`) and approve silhouette, proportions, and clearances—iterating `model-spec.json` until approved.

## 3. Phase 2 — Final High-Detail Model & Interactive PBR Render
Once approved, follow [threejs-and-cad-tracks.md](./references/threejs-and-cad-tracks.md):
- **Interactive PBR 3D Studio Render (zero-CDN WebGL2 GGX, works directly inside chat artifacts):**
  ```bash
  node ./scripts/render-pbr-viewer.mjs ./model-spec-final.json --out ./build/final/preview-pbr.html --mode detail
  ```
  See [render-pbr-viewer.mjs](./scripts/render-pbr-viewer.mjs). (Optionally pair with a photorealistic 2D concept shot via `image-generator` referencing the approved blockout angle.)
- **Track A (Web / Real-Time / Props — Three.js MIT):**
  ```bash
  node ./scripts/scaffold-threejs-studio.mjs --out ./build/studio --model ./build/final/blockout.glb --spec ./model-spec-final.json
  ```
  See [scaffold-threejs-studio.mjs](./scripts/scaffold-threejs-studio.mjs).
- **Track B / C (CAD `build123d` / `manifold3d` / Blender headless `bpy`):**
  ```bash
  node ./scripts/scaffold-cad-blender.mjs --out ./build/cad --track all --spec ./model-spec-final.json
  ```
  See [scaffold-cad-blender.mjs](./scripts/scaffold-cad-blender.mjs).

## 4. Closed-Loop Final Verification
1. Run `audit-mesh.mjs` in `--mode detail` on the final `.glb`/`.obj`/`.stl` (checking triangles, bounding box, `NaN`-free vertices, grounding, and watertight edges for printable parts).
2. Capture and inspect the **6-view Contact Sheet** (`Front`, `Back`, `Left`, `Right`, `Top`, `Iso`) to confirm symmetry, contacts, silhouette fidelity, and outward normals before delivery.
