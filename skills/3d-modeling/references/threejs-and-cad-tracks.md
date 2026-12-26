# Final-Stage 3D Tracks & Multi-Angle Verification

Choose the track that matches the asset's purpose after the user approves the Phase 1 low-poly blockout.

## Track A — Web / Real-Time / Props (Three.js, MIT)
- **Coordinate System:** Y-up, meters, right-handed.
- **Zero-CDN Interactive PBR Render:** Run `node ./scripts/render-pbr-viewer.mjs ./model-spec-final.json --out ./build/final/preview-pbr.html --mode detail` for instant Cook-Torrance GGX PBR, procedural micro-materials, automatic contact shadows, lighting presets, turntable, and PNG snapshot—usable offline directly in Antigravity artifacts.
- **Full Three.js Studio:** Run `node ./scripts/scaffold-threejs-studio.mjs --out ./build/studio --model ./build/blockout/blockout.glb --spec ./model-spec.json` (`three` + `three-bvh-csg` + `GLTFExporter`/`STLExporter` + 6-view PNG Contact Sheet).
- **Best Practice:** After CSG operations, run `mergeVertices(geometry, 1e-4)` and `computeVertexNormals()` before exporting.

## Track B — Mechanical CAD / 3D Printing (Python, Free/OSS)
- **Bootstrap:** Run `node ./scripts/scaffold-cad-blender.mjs --out ./build/cad --track build123d` (or `--track manifold`, or `--track all`).
- **`build123d` (Apache-2.0, OCCT B-Rep):** Best for enclosures, brackets, exact fillets/chamfers, threads, and industrial `.step` + `.stl`/`.3mf` export.
- **`manifold3d` + `trimesh` (Apache-2.0):** Best for blazing-fast procedural mesh booleans guaranteed mathematically watertight/manifold.
- **Axis Conversion:** CAD tools typically default to **Z-up**; rotate `-90°` around X when exporting `.glb` for web/Three.js (Y-up).
- **Mandatory Sensor:** Always run `audit-mesh.mjs --require-watertight` on `.stl`/`.glb` before slicing.

## Track C — Organic / Photorealistic / SubD (Blender Headless, GPL)
- **Bootstrap:** Run `node ./scripts/scaffold-cad-blender.mjs --out ./build/blender --track blender --spec ./model-spec-final.json`.
- Run without UI: `blender --background --python build_blender.py`.
- Use procedural modifiers (`SUBSURF`, `BEVEL`, `SOLIDIFY`, `MIRROR`) for non-destructive high-poly generation.
- Bake or export clean PBR materials to `.glb` (`export_format='GLB'`, `export_yup=True`).
- Keep `.blend` source alongside exported `.glb` and turntable renders.

## 6-View Contact Sheet Inspection Checklist
Before delivering any Phase 2 asset, inspect `Front`, `Back`, `Left`, `Right`, `Top`, and `Iso` views:
1. **Silhouette & Proportions:** Matches approved Phase 1 blockout and `meta.targetSize`.
2. **Grounding & Contacts:** No floating legs/attachments; base sits flush at `y = 0` (`minY ≈ 0`).
3. **Symmetry & Orientation:** Mirrored parts match cleanly with outward-facing normals (no dark inverted faces).
4. **Polygon Budget & File Size:** Within `budget.detailMaxTris` and optimized for target runtime.
5. **Material Readability:** Distinct roughness/metalness response across functional groups (avoid flat muddy lighting).
