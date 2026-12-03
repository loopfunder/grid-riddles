import os
import json
import math
import subprocess
import bpy
import bmesh
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
SHOTS_DIR = os.path.join(REPO_ROOT, "shots")
os.makedirs(SHOTS_DIR, exist_ok=True)

# Real accepted Grid Riddle q027 ("Quarter Turn at the Kiln", maker ~sol-seed-e)
# Example 2: 4x7 input -> 7x4 rotated gravity-settled + recoloured output
riddle = json.load(open(os.path.join(REPO_ROOT, "riddles", "q027.json")))
ex_in = riddle["examples"][1]["input"]    # 7 rows x 4 cols
ex_out = riddle["examples"][1]["output"]  # 4 rows x 7 cols

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# Cycles Metal GPU
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    has_gpu = False
    for d in prefs.devices:
        if d.type == "METAL":
            d.use = True
            has_gpu = True
        else:
            d.use = False
    scene.cycles.device = "GPU" if has_gpu else "CPU"
except Exception:
    scene.cycles.device = "CPU"

scene.cycles.samples = 144
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8

scene.view_settings.view_transform = "AgX"
try:
    scene.view_settings.look = "AgX - Medium High Contrast"
except Exception:
    scene.view_settings.look = "None"
scene.view_settings.exposure = -0.90

scene.render.resolution_x = 1600
scene.render.resolution_y = 1200
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "JPEG"
scene.render.image_settings.quality = 94


def srgb_to_linear(hex_str):
    h = hex_str.lstrip("#")
    r, g, b = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    def conv(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (conv(r), conv(g), conv(b), 1.0)


def make_ceramic(name, hex_color, rough=0.16, coat=0.92, bump_s=140.0, bump_str=0.04):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb_to_linear(hex_color)
    bsdf.inputs["Roughness"].default_value = rough
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.05
    tc = nt.nodes.new("ShaderNodeTexCoord")
    n = nt.nodes.new("ShaderNodeTexNoise")
    n.inputs["Scale"].default_value = bump_s
    n.inputs["Detail"].default_value = 5.0
    nt.links.new(tc.outputs["Object"], n.inputs["Vector"])
    b = nt.nodes.new("ShaderNodeBump")
    b.inputs["Strength"].default_value = bump_str
    b.inputs["Distance"].default_value = 0.00025
    nt.links.new(n.outputs["Fac"], b.inputs["Height"])
    nt.links.new(b.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_mat(name, hex_color, rough=0.5, metal=0.0, bump_s=0.0, bump_str=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb_to_linear(hex_color)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if bump_s > 0 and bump_str > 0:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        n = nt.nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = bump_s
        n.inputs["Detail"].default_value = 6.0
        nt.links.new(tc.outputs["Object"], n.inputs["Vector"])
        b = nt.nodes.new("ShaderNodeBump")
        b.inputs["Strength"].default_value = bump_str
        b.inputs["Distance"].default_value = 0.0004
        nt.links.new(n.outputs["Fac"], b.inputs["Height"])
        nt.links.new(b.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


# Kiln-fired ceramic glaze palette (0=matte stoneware background, 2=terracotta, 3=ochre gold, 5=cobalt, 6=celadon teal, 7=warm coral)
mat_table = make_mat("KilnStoneTable", "#262523", rough=0.72, bump_s=90.0, bump_str=0.08)
mat_oak = make_mat("TrayOak", "#6E4B2E", rough=0.44, bump_s=40.0, bump_str=0.05)
mat_grout = make_mat("ClayBed", "#3A3631", rough=0.80, bump_s=180.0, bump_str=0.06)
mat_brass = make_mat("BrassChevron", "#D6A844", rough=0.20, metal=1.0)

GLAZE = {
    "0": make_ceramic("Glaze_Stone", "#DDD5C4", rough=0.55, coat=0.18, bump_s=180.0, bump_str=0.05),
    "2": make_ceramic("Glaze_Terracotta", "#C44A2D", rough=0.16, coat=0.92),
    "3": make_ceramic("Glaze_Ochre", "#D99A26", rough=0.16, coat=0.92),
    "5": make_ceramic("Glaze_Cobalt", "#1F4F8C", rough=0.15, coat=0.95),
    "6": make_ceramic("Glaze_Celadon", "#1F8A7B", rough=0.15, coat=0.95),
    "7": make_ceramic("Glaze_Plum", "#7C3B6E", rough=0.16, coat=0.92),
}


def add_box(name, size, loc, mat, bevel=0.001, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        m = obj.modifiers.new("Bevel", "BEVEL")
        m.width = bevel
        m.segments = 3
    obj.data.materials.append(mat)
    return obj


# Dark ceramicist studio table
add_box("StudioTable", (0.9, 0.8, 0.02), (0, 0, -0.01), mat_table, bevel=0.0)

PITCH = 0.0175


def build_ceramic_tray(name, rows_str, cx, cy):
    nr = len(rows_str)
    nc = len(rows_str[0])
    tw = nc * PITCH
    th = nr * PITCH
    fw = 0.0085
    bed_h = 0.006
    wall_h = 0.0125

    add_box(f"{name}_Bed", (tw + 0.003, th + 0.003, bed_h), (cx, cy, bed_h / 2), mat_grout, bevel=0.0004)
    add_box(f"{name}_FN", (tw + 2 * fw + 0.003, fw, wall_h), (cx, cy + th / 2 + fw / 2 + 0.0015, wall_h / 2), mat_oak, bevel=0.001)
    add_box(f"{name}_FS", (tw + 2 * fw + 0.003, fw, wall_h), (cx, cy - th / 2 - fw / 2 - 0.0015, wall_h / 2), mat_oak, bevel=0.001)
    add_box(f"{name}_FW", (fw, th + 0.003, wall_h), (cx - tw / 2 - fw / 2 - 0.0015, cy, wall_h / 2), mat_oak, bevel=0.001)
    add_box(f"{name}_FE", (fw, th + 0.003, wall_h), (cx + tw / 2 + fw / 2 + 0.0015, cy, wall_h / 2), mat_oak, bevel=0.001)

    for r, row in enumerate(rows_str):
        for c, ch in enumerate(row):
            tx = cx + (c - (nc - 1) / 2.0) * PITCH
            ty = cy + ((nr - 1) / 2.0 - r) * PITCH
            is_color = (ch != "0")
            tile_h = 0.0082 if is_color else 0.0044
            tile_s = PITCH * 0.88
            t = add_box(f"{name}_T_{r}_{c}", (tile_s, tile_s, tile_h), (tx, ty, bed_h + tile_h / 2), GLAZE.get(ch, GLAZE["0"]), bevel=0.0014)
            # Tiny organic artisan tilt on glazed tiles so specular kiln highlights dance!
            if is_color:
                t.rotation_euler = (math.radians(((r * 7 + c * 11) % 5 - 2) * 0.45), math.radians(((r * 13 + c * 5) % 5 - 2) * 0.45), 0)


# Left tray: input mosaic (4x7); Right tray: rotated gravity-settled kiln output mosaic (7x4)
build_ceramic_tray("InputTray", ex_in, cx=-0.072, cy=0.000)
build_ceramic_tray("OutputTray", ex_out, cx=0.068, cy=-0.008)

# Subtle sculpted solid brass transform chevron resting between the two trays (pure geometry, NO text!)
add_box("ChevTop", (0.018, 0.0042, 0.0042), (-0.015, 0.0055, 0.0021), mat_brass, bevel=0.0005, rot=(0, 0, math.radians(-38)))
add_box("ChevBot", (0.018, 0.0042, 0.0042), (-0.015, -0.0055, 0.0021), mat_brass, bevel=0.0005, rot=(0, 0, math.radians(38)))

# Two loose spare glazed ceramic tiles resting artistically near front-right corner of the table
add_box("SpareTile1", (PITCH * 0.88, PITCH * 0.88, 0.0075), (0.082, -0.078, 0.0038), GLAZE["6"], bevel=0.0014, rot=(0, 0, math.radians(16)))
add_box("SpareTile2", (PITCH * 0.88, PITCH * 0.88, 0.0075), (0.106, -0.072, 0.0038), GLAZE["3"], bevel=0.0014, rot=(0, 0, math.radians(-11)))

# Warm ceramics studio lighting
world = bpy.data.worlds.new("KilnWorld")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = srgb_to_linear("#1A1816")
bg.inputs["Strength"].default_value = 0.22


def add_area_light(name, loc, target, energy, sx, sy, color):
    ld = bpy.data.lights.new(name, type="AREA")
    ld.energy = energy
    ld.shape = "RECTANGLE"
    ld.size = sx
    ld.size_y = sy
    ld.color = color
    lo = bpy.data.objects.new(name, ld)
    bpy.context.collection.objects.link(lo)
    lo.location = loc
    lo.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return lo


add_area_light("KilnKey", (-0.34, -0.24, 0.30), (0.0, 0.0, 0.01), 18.0, 0.44, 0.32, (1.0, 0.95, 0.86))
add_area_light("KilnFill", (0.38, -0.10, 0.28), (0.0, 0.0, 0.01), 6.0, 0.40, 0.30, (0.82, 0.92, 1.0))
add_area_light("KilnRim", (0.02, 0.36, 0.20), (0.0, 0.0, 0.01), 11.0, 0.44, 0.14, (1.0, 0.96, 0.90))

cam_data = bpy.data.cameras.new("GridCam")
cam_data.lens = 65.0
cam_data.dof.use_dof = True
cam_data.dof.aperture_fstop = 8.0
cam_obj = bpy.data.objects.new("GridCam", cam_data)
bpy.context.collection.objects.link(cam_obj)
scene.camera = cam_obj

cam_pos = Vector((0.025, -0.335, 0.305))
cam_target = Vector((-0.002, -0.006, 0.010))
cam_obj.location = cam_pos
cam_obj.rotation_euler = (cam_target - cam_pos).to_track_quat("-Z", "Y").to_euler()
cam_data.dof.focus_distance = (cam_target - cam_pos).length

blend_path = os.path.join(SCRIPT_DIR, "cover.blend")
bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)

cover_path = os.path.join(SHOTS_DIR, "cover.jpg")
scene.render.filepath = cover_path
bpy.ops.render.render(write_still=True)

small_path = os.path.join(SHOTS_DIR, "cover-small.jpg")
subprocess.run(["sips", "-z", "600", "800", "-s", "format", "jpeg", "-s", "formatOptions", "90", cover_path, "--out", small_path], check=True)
print(f"Rendered {cover_path} and {small_path}")
