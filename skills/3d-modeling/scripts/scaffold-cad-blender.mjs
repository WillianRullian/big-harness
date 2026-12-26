import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILD_BUILD123D_PY = `"""Track B (CAD / 3D Printing): Convert model-spec.json (Y-up) into build123d B-Rep solids."""
import json
import math
from pathlib import Path

from build123d import (
    Axis,
    Box,
    Compound,
    Cone,
    Cylinder,
    Location,
    Locations,
    Plane,
    Polygon,
    Rotation,
    Sphere,
    Torus,
    export_step,
    export_stl,
    extrude,
    mirror,
    revolve,
    BuildPart,
    BuildSketch,
    BuildLine,
    Polyline,
    make_face,
)


def make_primitive(shape: str, p: dict):
    if shape == "box":
        return Box(p.get("width", 1.0), p.get("depth", 1.0), p.get("height", 1.0))
    if shape == "cylinder":
        r = p.get("radius", p.get("radiusBottom", 0.5))
        return Cylinder(radius=r, height=p.get("height", 1.0))
    if shape == "cone":
        return Cone(bottom_radius=p.get("radius", 0.5), top_radius=0.0, height=p.get("height", 1.0))
    if shape == "sphere":
        return Sphere(radius=p.get("radius", 0.5))
    if shape == "torus":
        return Torus(major_radius=p.get("radius", 0.5), minor_radius=p.get("tube", 0.1))
    if shape == "extrude":
        pts = [(pt[0], -pt[1]) for pt in p.get("points", [])]
        h = p.get("height", 1.0)
        with BuildPart() as bp:
            with BuildSketch(Plane.XY.offset(-h / 2.0)):
                Polygon(*pts, align=None)
            extrude(amount=h)
        return bp.part
    if shape == "lathe":
        profile = [(max(0.0, pt[0]), pt[1]) for pt in p.get("profile", [])]
        if profile and profile[0][0] > 1e-6:
            profile.insert(0, (0.0, profile[0][1]))
        if profile and profile[-1][0] > 1e-6:
            profile.append((0.0, profile[-1][1]))
        with BuildPart() as bp:
            with BuildSketch(Plane.XZ):
                with BuildLine():
                    Polyline(*profile, close=True)
                make_face()
            revolve(axis=Axis.Z)
        return bp.part
    raise ValueError(f"Unsupported shape: {shape}")


def y_up_to_z_up_loc(pos, rot_deg):
    # glTF (X, Y, Z) -> CAD Z-up (X, -Z, Y)
    x, y, z = pos
    rx, ry, rz = rot_deg
    return Location((x, -z, y)) * Rotation(rx, -rz, ry)


def build_from_spec(spec_path: Path, out_dir: Path):
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    solids = []
    for part in spec.get("parts", []):
        base_solid = make_primitive(part["shape"], part.get("params", {}))
        pos = part.get("position", [0, 0, 0])
        rot = part.get("rotationDeg", [0, 0, 0])
        arr = part.get("array") or {}
        count = int(arr.get("count", 1))
        instances = []
        if count > 1 and arr.get("type") == "radial":
            rad = float(arr.get("radius", 0.0))
            for i in range(count):
                ang = (i / count) * 2.0 * math.pi
                p_i = [pos[0] + math.cos(ang) * rad, pos[1], pos[2] + math.sin(ang) * rad]
                r_i = [rot[0], rot[1] - math.degrees(ang), rot[2]]
                instances.append(base_solid.moved(y_up_to_z_up_loc(p_i, r_i)))
        elif count > 1:
            off = arr.get("offset", [0, 0, 0])
            for i in range(count):
                p_i = [pos[0] + off[0] * i, pos[1] + off[1] * i, pos[2] + off[2] * i]
                instances.append(base_solid.moved(y_up_to_z_up_loc(p_i, rot)))
        else:
            instances.append(base_solid.moved(y_up_to_z_up_loc(pos, rot)))

        m_axis = part.get("mirror")
        for s in instances:
            solids.append(s)
            if m_axis == "x":
                solids.append(mirror(s, about=Plane.YZ))
            elif m_axis == "y":
                solids.append(mirror(s, about=Plane.XY))
            elif m_axis == "z":
                solids.append(mirror(s, about=Plane.XZ))

    assembly = Compound(children=solids)
    out_dir.mkdir(parents=True, exist_ok=True)
    name = spec.get("meta", {}).get("name", "model")
    step_path = out_dir / f"{name}.step"
    stl_path = out_dir / f"{name}.stl"
    export_step(assembly, str(step_path))
    export_stl(assembly, str(stl_path))
    print(f"[build123d] Exported {step_path} and {stl_path} ({len(solids)} solids)")


if __name__ == "__main__":
    here = Path(__file__).parent
    build_from_spec(here / "model-spec.json", here / "out")
`;

const BUILD_MANIFOLD_PY = `"""Track B (Watertight Procedural Meshes): Build guaranteed manifold .glb/.stl via manifold3d + trimesh."""
import json
import math
from pathlib import Path

import manifold3d as m3d
import numpy as np
import trimesh


def make_manifold_part(shape: str, p: dict):
    if shape == "box":
        return m3d.Manifold.cube([p.get("width", 1.0), p.get("height", 1.0), p.get("depth", 1.0)], center=True)
    if shape == "cylinder":
        h = p.get("height", 1.0)
        r_bot = p.get("radius", p.get("radiusBottom", 0.5))
        r_top = p.get("radius", p.get("radiusTop", r_bot))
        seg = max(16, int(p.get("radialSegments", 32)))
        return m3d.Manifold.cylinder(h, r_bot, r_top, seg, center=True).rotate([-90, 0, 0])
    if shape == "cone":
        h = p.get("height", 1.0)
        r = p.get("radius", 0.5)
        seg = max(16, int(p.get("radialSegments", 32)))
        return m3d.Manifold.cylinder(h, r, 0.0, seg, center=True).rotate([-90, 0, 0])
    if shape == "sphere":
        return m3d.Manifold.sphere(p.get("radius", 0.5), max(16, int(p.get("widthSegments", 24))))
    if shape == "torus":
        r_maj = p.get("radius", 0.5)
        r_min = p.get("tube", 0.1)
        seg_r = max(12, int(p.get("radialSegments", 16)))
        seg_t = max(16, int(p.get("tubularSegments", 32)))
        circle = m3d.CrossSection.circle(r_min, seg_r).translate([r_maj, 0])
        return m3d.Manifold.revolve(circle, seg_t).rotate([-90, 0, 0])
    if shape == "extrude":
        pts = [(pt[0], pt[1]) for pt in p.get("points", [])]
        cs = m3d.CrossSection([pts])
        h = p.get("height", 1.0)
        return m3d.Manifold.extrude(cs, h).translate([0, 0, -h / 2.0]).rotate([-90, 0, 0])
    if shape == "lathe":
        profile = [(max(0.0, pt[0]), pt[1]) for pt in p.get("profile", [])]
        if profile and profile[0][0] > 1e-6:
            profile.insert(0, (0.0, profile[0][1]))
        if profile and profile[-1][0] > 1e-6:
            profile.append((0.0, profile[-1][1]))
        seg = max(16, int(p.get("radialSegments", 32)))
        cs = m3d.CrossSection([profile])
        return m3d.Manifold.revolve(cs, seg).rotate([-90, 0, 0])
    raise ValueError(f"Unsupported shape: {shape}")


def to_trimesh(solid: m3d.Manifold) -> trimesh.Trimesh:
    mesh = solid.to_mesh()
    verts = np.asarray(mesh.vert_properties)[:, :3]
    faces = np.asarray(mesh.tri_verts)
    return trimesh.Trimesh(vertices=verts, faces=faces, process=True)


def build_from_spec(spec_path: Path, out_dir: Path):
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    scene = trimesh.Scene()
    for part in spec.get("parts", []):
        base = make_manifold_part(part["shape"], part.get("params", {}))
        pos = part.get("position", [0, 0, 0])
        rot = part.get("rotationDeg", [0, 0, 0])
        arr = part.get("array") or {}
        count = int(arr.get("count", 1))
        instances = []
        if count > 1 and arr.get("type") == "radial":
            rad = float(arr.get("radius", 0.0))
            for i in range(count):
                ang = (i / count) * 2.0 * math.pi
                p_i = [pos[0] + math.cos(ang) * rad, pos[1], pos[2] + math.sin(ang) * rad]
                r_i = [rot[0], rot[1] - math.degrees(ang), rot[2]]
                instances.append((f"{part['id']}_{i}", base.rotate(r_i).translate(p_i)))
        elif count > 1:
            off = arr.get("offset", [0, 0, 0])
            for i in range(count):
                p_i = [pos[0] + off[0] * i, pos[1] + off[1] * i, pos[2] + off[2] * i]
                instances.append((f"{part['id']}_{i}", base.rotate(rot).translate(p_i)))
        else:
            instances.append((part["id"], base.rotate(rot).translate(pos)))

        m_axis = part.get("mirror")
        for name, s in instances:
            scene.add_geometry(to_trimesh(s), node_name=name)
            if m_axis == "x":
                scene.add_geometry(to_trimesh(s.mirror([1, 0, 0])), node_name=f"{name}_mirror")
            elif m_axis == "y":
                scene.add_geometry(to_trimesh(s.mirror([0, 1, 0])), node_name=f"{name}_mirror")
            elif m_axis == "z":
                scene.add_geometry(to_trimesh(s.mirror([0, 0, 1])), node_name=f"{name}_mirror")

    out_dir.mkdir(parents=True, exist_ok=True)
    name = spec.get("meta", {}).get("name", "model")
    glb_path = out_dir / f"{name}.glb"
    stl_path = out_dir / f"{name}.stl"
    scene.export(str(glb_path))
    scene.export(str(stl_path))
    print(f"[manifold3d] Exported {glb_path} and {stl_path}")


if __name__ == "__main__":
    here = Path(__file__).parent
    build_from_spec(here / "model-spec.json", here / "out")
`;

const BUILD_BLENDER_PY = `"""Track C (Blender Headless CLI): Render studio PNG and export .blend/.glb from model-spec.json."""
import json
import math
from pathlib import Path

import bmesh
import bpy


def hex_to_rgba(hex_color: str):
    h = hex_color.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0, 1.0)


def create_material(name: str, cfg: dict):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = hex_to_rgba(cfg.get("color", "#94a3b8"))
        bsdf.inputs["Roughness"].default_value = float(cfg.get("roughness", 0.5))
        bsdf.inputs["Metallic"].default_value = float(cfg.get("metalness", 0.1))
    return mat


def add_part_mesh(part: dict):
    shape = part["shape"]
    p = part.get("params", {})
    if shape == "box":
        bpy.ops.mesh.primitive_cube_add(size=1.0)
        obj = bpy.context.active_object
        obj.scale = (p.get("width", 1.0), p.get("depth", 1.0), p.get("height", 1.0))
        bpy.ops.object.transform_apply(scale=True)
    elif shape == "cylinder":
        r = p.get("radius", p.get("radiusBottom", 0.5))
        bpy.ops.mesh.primitive_cylinder_add(vertices=max(24, int(p.get("radialSegments", 32))), radius=r, depth=p.get("height", 1.0))
        obj = bpy.context.active_object
    elif shape == "cone":
        bpy.ops.mesh.primitive_cone_add(vertices=max(24, int(p.get("radialSegments", 32))), radius1=p.get("radius", 0.5), radius2=0.0, depth=p.get("height", 1.0))
        obj = bpy.context.active_object
    elif shape == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=20, radius=p.get("radius", 0.5))
        obj = bpy.context.active_object
    elif shape == "torus":
        bpy.ops.mesh.primitive_torus_add(major_segments=36, minor_segments=16, major_radius=p.get("radius", 0.5), minor_radius=p.get("tube", 0.1))
        obj = bpy.context.active_object
    elif shape == "extrude":
        bm = bmesh.new()
        h = p.get("height", 1.0)
        verts = [bm.verts.new((pt[0], -pt[1], -h / 2.0)) for pt in p.get("points", [])]
        face = bm.faces.new(verts)
        geom = bmesh.ops.extrude_face_region(bm, geom=[face])
        bmesh.ops.translate(bm, vec=(0, 0, h), verts=[e for e in geom["geom"] if isinstance(e, bmesh.types.BMVert)])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(part["id"])
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(part["id"], mesh)
        bpy.context.collection.objects.link(obj)
    else:
        bpy.ops.mesh.primitive_cube_add(size=0.1)
        obj = bpy.context.active_object
    obj.name = part["id"]
    bpy.ops.object.shade_auto_smooth()
    return obj


def build_scene(spec_path: Path, out_dir: Path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    mats = {k: create_material(k, v) for k, v in spec.get("materials", {}).items()}

    for part in spec.get("parts", []):
        obj = add_part_mesh(part)
        x, y, z = part.get("position", [0, 0, 0])
        rx, ry, rz = part.get("rotationDeg", [0, 0, 0])
        obj.location = (x, -z, y)
        obj.rotation_euler = (math.radians(rx), math.radians(-rz), math.radians(ry))
        mat = mats.get(part.get("material"))
        if mat:
            obj.data.materials.append(mat)
        if part.get("mirror") == "x":
            mod = obj.modifiers.new("MirrorX", type="MIRROR")
            mod.use_axis = (True, False, False)

    bpy.ops.object.light_add(type="AREA", location=(1.8, -1.8, 2.2))
    key = bpy.context.active_object
    key.data.energy = 180.0
    key.data.size = 1.5

    bpy.ops.object.camera_add(location=(1.2, -1.2, 0.85))
    cam = bpy.context.active_object
    cam.rotation_euler = (math.radians(62), 0.0, math.radians(45))
    bpy.context.scene.camera = cam
    bpy.context.scene.render.engine = "BLENDER_EEVEE_NEXT"
    bpy.context.scene.render.resolution_x = 1280
    bpy.context.scene.render.resolution_y = 960

    out_dir.mkdir(parents=True, exist_ok=True)
    name = spec.get("meta", {}).get("name", "model")
    bpy.context.scene.render.filepath = str(out_dir / f"{name}-studio.png")
    bpy.ops.render.render(write_still=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(out_dir / f"{name}.blend"))
    bpy.ops.export_scene.gltf(filepath=str(out_dir / f"{name}.glb"), export_format="GLB", export_yup=True)
    print(f"[blender] Exported {name}.blend, {name}.glb, and {name}-studio.png")


if __name__ == "__main__":
    here = Path(__file__).parent
    build_scene(here / "model-spec.json", here / "out")
`;

const README_MD = `# CAD & Blender Phase 2 Templates

Generated by \`big-harness\` (\`3d-modeling\` skill). Zero external MCP plugins; all tools are free and open-source.

## Track B1 — \`build123d\` (OCCT B-Rep CAD: \`.step\`, \`.stl\`)
\`\`\`bash
pip install build123d
python build_build123d.py
\`\`\`

## Track B2 — \`manifold3d\` + \`trimesh\` (Guaranteed Watertight: \`.glb\`, \`.stl\`)
\`\`\`bash
pip install manifold3d trimesh numpy
python build_manifold.py
\`\`\`

## Track C — Blender Headless CLI (\`.blend\`, \`.glb\`, studio render PNG)
\`\`\`bash
blender --background --python build_blender.py
\`\`\`
`;

export function scaffoldCadBlender(targetDir, options = {}) {
  const absOut = resolve(targetDir);
  mkdirSync(absOut, { recursive: true });
  const track = String(options.track || 'all').toLowerCase();

  const files = { 'README.md': README_MD };
  if (track === 'all' || track === 'build123d') files['build_build123d.py'] = BUILD_BUILD123D_PY;
  if (track === 'all' || track === 'manifold') files['build_manifold.py'] = BUILD_MANIFOLD_PY;
  if (track === 'all' || track === 'blender') files['build_blender.py'] = BUILD_BLENDER_PY;

  const written = [];
  for (const [name, content] of Object.entries(files)) {
    const dest = join(absOut, name);
    writeFileSync(dest, content, 'utf-8');
    written.push(dest);
  }

  const copied = [];
  if (options.spec && existsSync(resolve(options.spec))) {
    const dest = join(absOut, 'model-spec.json');
    copyFileSync(resolve(options.spec), dest);
    copied.push(dest);
  }

  return { ok: true, outDir: absOut, track, written, copied };
}

function parseCliArgs(argv) {
  const opts = { out: './build/cad', track: 'all', spec: '', json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (a === '--track' && argv[i + 1]) opts.track = argv[++i];
    else if (a === '--spec' && argv[i + 1]) opts.spec = argv[++i];
    else if (a === '--json') opts.json = true;
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  const res = scaffoldCadBlender(opts.out, { track: opts.track, spec: opts.spec });
  if (opts.json) console.log(JSON.stringify(res, null, 2));
  else {
    console.log(`[CAD/BLENDER] Scaffolded track="${res.track}" at ${res.outDir} (${res.written.length} file(s), ${res.copied.length} copied spec)`);
  }
}
