---
name: 3d-modeling
description: >-
  Two-phase 3D modeling pipeline: low-poly parametric blockout drafts with
  offline WebGL2 preview, approval gate, Three.js studio, and mesh auditing
  for .glb, .obj, and .stl assets.
---

# Two-Phase 3D Modeling Pipeline

Treat 3D modeling as **parametric specification -> lightweight low-poly blockout -> human approval -> final high-detail build -> closed-loop verification**. Zero external MCP plugins required.

## 1. Phase 1 — Parametric Spec & Low-Poly Blockout
1. Author a `model-spec.json` defining real units, named parts, proportions, symmetry, materials, and polygon budgets. See [model-spec-schema.md](./references/model-spec-schema.md).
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
- Deliver the interactive `preview-blockout.html` (or copy it into the artifact directory with `UserFacing: true` for direct preview).
- Summarize overall dimensions (`X × Y × Z`), part count, triangle count vs. budget, and grounding status.
- Ask the user to inspect angles (`Iso`, `Frente`, `Costas`, `Esq`, `Dir`, `Topo`) and approve silhouette, proportions, and clearances—iterating `model-spec.json` until approved.

## 3. Phase 2 — Final High-Detail 3D Model
Once the blockout is approved, choose the target track in [threejs-and-cad-tracks.md](./references/threejs-and-cad-tracks.md):
- **Track A (Web / Real-Time / Props — default):** Scaffold a local MIT Three.js Studio with `three-bvh-csg`, `GLTFExporter`, `STLExporter`, and 6-view contact sheet export:
  ```bash
  node ./scripts/scaffold-threejs-studio.mjs --out ./build/studio --model ./build/blockout/blockout.glb --spec ./model-spec.json
  ```
  See [scaffold-threejs-studio.mjs](./scripts/scaffold-threejs-studio.mjs).
- **Track B (Mechanical CAD / 3D Printing):** Python `build123d` or `manifold3d` + `trimesh` (`.step`, `.stl`, `.3mf`, `.glb`).
- **Track C (Organic / Photorealistic):** Headless Blender CLI (`bpy`, `.blend`, `.glb`, HD renders).

## 4. Closed-Loop Final Verification
1. Run `audit-mesh.mjs` in `--mode detail` on the final `.glb`/`.obj`/`.stl` (verifying triangles, bounding box, `NaN`-free vertices, grounding, and watertight edges for printable parts).
2. Capture and inspect the **6-view Contact Sheet** (`Front`, `Back`, `Left`, `Right`, `Top`, `Iso`) to confirm symmetry, part contacts, silhouette fidelity, and outward normals before delivery.
