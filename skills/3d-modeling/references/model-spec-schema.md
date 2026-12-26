# `model-spec.json` Schema Reference

Use **Y-up, right-handed coordinates** (glTF / Three.js standard). Default units are meters (`m`) or millimeters (`mm`) declared consistently in `meta.units`.

## Top-Level Structure

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `meta` | object | yes | `{ name, units, targetSize?: [x, y, z], groundToZero?: boolean }` |
| `budget` | object | no | `{ blockoutMaxTris?: 2500, detailMaxTris?: 150000 }` |
| `materials` | map | yes | Map of `matId -> { color: "#rrggbb", roughness?: 0..1, metalness?: 0..1, finish?: "matte\|satin\|rubber\|solar\|emissive\|glass\|brushed" }` |
| `parts` | array | yes | Ordered list of named solid parts |

## Part Fields

| Field | Type | Notes |
| :--- | :--- | :--- |
| `id` | string | Unique kebab-case or snake_case identifier (used as glTF node / OBJ group name) |
| `shape` | string | One of `box`, `cylinder`, `cone`, `sphere`, `torus`, `extrude`, `lathe` |
| `params` | object | Shape-specific dimensions (see table below) |
| `material` | string | Key from top-level `materials` |
| `position` | `[x, y, z]` | Local origin translation (default `[0, 0, 0]`) |
| `rotationDeg` | `[rx, ry, rz]` | Euler XYZ rotation in degrees (default `[0, 0, 0]`) |
| `scale` | `[sx, sy, sz]` | Non-zero scale factors (default `[1, 1, 1]`) |
| `mirror` | `"x" \| "y" \| "z"` | Emits a mirrored copy (`<id>_mirror`) with flipped winding for valid outward normals |
| `array` | object | Linear `{ type: "linear", count, offset: [dx, dy, dz] }` or radial `{ type: "radial", count, radius, axis?: "y" }` |

## Primitive Parameters

- **`box`**: `{ width, height, depth }`
- **`cylinder`**: `{ radius? , radiusTop?, radiusBottom?, height, radialSegments? }` (`8..16` in blockout, `16..64` in detail)
- **`cone`**: `{ radius, height, radialSegments? }`
- **`sphere`**: `{ radius, widthSegments?, heightSegments? }` (capped at `12×8` in blockout)
- **`torus`**: `{ radius, tube, radialSegments?, tubularSegments? }` (capped at `8×16` in blockout)
- **`extrude`**: `{ points: [[x, z], ...], height }` (CCW or CW simple polygon extruded along Y, centered at `[-h/2, +h/2]`)
- **`lathe`**: `{ profile: [[r, y], ...], radialSegments? }` (non-zero end radii auto-capped for watertight solid)

## Worked Example (Desk Lamp Blockout)

```json
{
  "meta": {
    "name": "desk-lamp",
    "units": "m",
    "targetSize": [0.24, 0.42, 0.28],
    "groundToZero": true
  },
  "budget": {
    "blockoutMaxTris": 2500,
    "detailMaxTris": 50000
  },
  "materials": {
    "metal": { "color": "#475569", "roughness": 0.4, "metalness": 0.8 },
    "accent": { "color": "#f59e0b", "roughness": 0.5, "metalness": 0.1 }
  },
  "parts": [
    { "id": "base", "shape": "cylinder", "params": { "radius": 0.11, "height": 0.03, "radialSegments": 12 }, "material": "metal", "position": [0, 0.015, 0] },
    { "id": "stem", "shape": "cylinder", "params": { "radius": 0.014, "height": 0.30, "radialSegments": 8 }, "material": "metal", "position": [0, 0.17, -0.04], "rotationDeg": [12, 0, 0] },
    { "id": "shade", "shape": "cone", "params": { "radius": 0.09, "height": 0.12, "radialSegments": 12 }, "material": "accent", "position": [0, 0.33, 0.05], "rotationDeg": [-35, 0, 0] }
  ]
}
```
