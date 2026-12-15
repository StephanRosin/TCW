"""Draw original unbranded racket illustrations from stock data in Blender background mode."""

import json
import math
import subprocess
import sys
import tempfile
from math import cos, pi, sin, sqrt
from pathlib import Path

import bpy
from mathutils import Vector

if not bpy.app.background:
    raise RuntimeError("Use Blender in background mode")
args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
folder = Path(__file__).resolve().parent
target = folder.parents[2] / "public/guide/frames"
target.mkdir(parents=True, exist_ok=True)
scratch = tempfile.TemporaryDirectory()
out = Path(scratch.name)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 7
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 3
scene.render.resolution_x = 1280
scene.render.resolution_y = 560
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world.color = (0.28, 0.32, 0.36)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
bpy.ops.object.camera_add(location=(-2.2, -4.75, 10))
cam = bpy.context.object
cam.rotation_euler = (-cam.location).to_track_quat("-Z", "Y").to_euler()
cam.rotation_euler.rotate_axis("Z", 0.405)
cam.data.type = "ORTHO"
cam.data.ortho_scale = 7.48
scene.camera = cam
for at, power, size in [
    ((1, 4, 5), 480, 4),
    ((-3, -3, 2.5), 190, 2),
    ((4, -1, -3), 340, 3),
    ((4, -3, 3), 175, 1.5),
]:
    bpy.ops.object.light_add(type="AREA", location=at)
    light = bpy.context.object
    light.rotation_euler = (-light.location).to_track_quat("-Z", "Y").to_euler()
    light.data.energy = power
    light.data.shape = "RECTANGLE"
    light.data.size = size
    light.data.size_y = 0.6
paint = {
    "EZONE": ("0758c9", "00cffa", "162452"),
    "VCORE": ("cd1030", "fa6415", "342038"),
    "Percept": ("91cfa5", "e9fc9f", "17453f"),
    "Boom": ("16b3a2", "67f5d1", "0c212a"),
    "Gravity": ("122235", "64cad6", "134f7b"),
    "Radical": ("ff531a", "ff9340", "1f2844"),
    "Extreme": ("c9e938", "f4ff87", "48622a"),
    "Speed": ("e5e4e1", "a2b1be", "111723"),
    "Pure Aero": ("515760", "effc18", "13191c"),
    "Pure Drive": ("1354cc", "8addff", "101c55"),
    "Pure Strike": ("ededed", "ff2819", "22212b"),
    "Blade": ("255843", "9dfa13", "0f382a"),
    "Clash": ("17191e", "f41e2c", "87121a"),
}


def material(color, metal=0.0, rough=0.4):
    mat = bpy.data.materials.new(color)
    mat.use_nodes = True
    node = mat.node_tree.nodes.get("Principled BSDF")
    node.inputs["Base Color"].default_value = tuple(
        (v / 255) ** 2.2 for v in bytes.fromhex(color)
    ) + (1,)
    node.inputs["Metallic"].default_value = metal
    node.inputs["Roughness"].default_value = rough
    return mat


def tube(path, r, h, mat, N=10, expo=1, axis=False):
    start = len(verts)
    for i, p in enumerate(path):
        t = (
            Vector(path[min(i + 1, len(path) - 1)]) - Vector(path[max(i - 1, 0)])
        ).normalized()
        u = Vector((-t.y, t.x, 0)).normalized()
        v = t.cross(u)
        if axis:
            u, v = Vector((0, 1, 0)), Vector((0, 0, 1))
        for j in range(N):
            a = (j + 0.5) * 2 * pi / N

            def power(x):
                return math.copysign(abs(x) ** expo, x)

            verts.append(Vector(p) + u * r * power(cos(a)) + v * h * power(sin(a)))
            if i:
                q = start + (i - 1) * N + j
                w = start + (i - 1) * N + (j + 1) % N
                faces.append((q, w, w + N, q + N))
                materials.append(mat(i / (len(path) - 1)) if callable(mat) else mat)
    for n in [0, len(path) - 1]:
        ends = tuple(start + n * N + j for j in range(N))
        faces.append(ends if n else ends[::-1])
        materials.append(mat(n / (len(path) - 1)) if callable(mat) else mat)


def frame(data, family):
    global verts, faces, materials
    verts, faces, materials = [], [], []
    colors = [material(c, 0.28, 0.24) for c in paint[family]]
    colors.extend(
        [
            material("111521", 0.08, 0.3),
            material("20242d", 0.02, 0.55),
            material("caccc9", 0.05, 0.36),
            material("edece9", 0.02, 0.68),
            material("6b7280", 0.4, 0.33),
        ]
    )
    L = data["length"] / 100
    start = -L / 2
    iso = data["brand"] == "Yonex"
    power = family in ["Boom", "Pure Drive", "EZONE", "Extreme"]
    thick = (
        float(data["beam"].split("/")[0]) / 200
        if data["beam"]
        else (0.127 if power else 0.112)
    )
    scale = sqrt(data["head"] / 100)
    a = 1.699 * scale
    b = 1.311 * scale
    cx = L / 2 - a - 0.063

    def xy(angle):
        x = cos(angle)
        y = sin(angle) * (1 + 0.052 * x)
        if iso:
            y *= 1 + 0.18 * max(0, x) ** 2
            x += 0.12 * max(0, x) * (1 - x * x)
        if family == "Gravity":
            y *= 1 + 0.09 * x
        return cx + a * x, b * y

    def hoop(first, last, steps=200, dr=0, z=0):
        path = []
        for j in range(steps + 1):
            angle = first + (last - first) * j / steps
            x, y = xy(angle)
            path.append((x + dr * cos(angle), y + dr * sin(angle), z))
        return path

    def design(t):
        f = min(t, 1 - t) * 2
        if family in ["Pure Aero", "Clash"]:
            return (
                1 if 0.27 < f < 0.385 or 0.74 < f < 0.77 else 2 if 0.4 < f < 0.6 else 0
            )
        if family == "Speed":
            return 2 if f < 0.36 or 0.7 < f < 0.78 else 0
        if family == "Pure Strike":
            return 1 if 0.45 < f < 0.61 else 2 if 0.40 < f < 0.45 else 0
        return 1 if 0.29 < f < 0.31 or 0.64 < f < 0.67 else 2 if 0.68 < f < 0.83 else 0

    tube(hoop(0, 2 * pi), 0.064, thick, design, 16, 0.7)
    tube(hoop(-1.03, 1.03, 70, 0.058), 0.022, thick * 0.92, 3, 12, 0.61)
    tube(hoop(-0.97, 0.97, 70, 0.063, thick * 0.72), 0.014, 0.011, 4, 8)
    for side in [-1, 1]:
        p0 = Vector((start + 1.68, side * 0.055, 0))
        p1 = Vector((start + 2.18, side * 0.15, 0))
        p2 = Vector((cx - 1.10 * a, side * 0.28 * b, 0))
        p3 = Vector((*xy(side * 2.31), 0))
        path = []
        for i in range(81):
            t = i / 80
            u = 1 - t
            path.append(
                tuple(p0 * u**3 + 3 * p1 * t * u * u + 3 * p2 * t * t * u + p3 * t**3)
            )
        tube(
            path,
            0.076,
            thick,
            lambda t: 2 if t < 0.38 else 1 if 0.4 < t < 0.48 else 0,
            16,
            0.59,
        )
        tube([(x, y, z + thick * 0.93) for x, y, z in path[16:48]], 0.014, 0.01, 1, 8)
        for i in range(6):
            tube(
                [(x, y, z + thick * 0.96) for x, y, z in path[5 + i * 2 : 7 + i * 2]],
                0.022,
                0.008,
                7,
                6,
            )
    m, c = map(int, data["pattern"].split("×"))

    def root(val, dim):
        lo = 0
        hi = pi if dim == 0 else pi / 2
        for _ in range(20):
            mid = (lo + hi) / 2
            if (xy(mid)[dim] > val) == (dim == 0):
                lo = mid
            else:
                hi = mid
        return (hi + lo) / 2

    for axis, n in enumerate([m, c]):
        for j in range(n):
            f = (2 * j + 1 - n) / n
            f *= 0.84 + 0.11 * f * f
            if axis:
                ang = root(cx + f * a, 0)
                x, y = xy(ang)
                ends = [(x, -y, 0.005), (x, y, 0.005)]
            else:
                ang = root(abs(f) * b, 1)
                x, y = xy(ang)
                left = cx - a * sqrt(1 - f * f)
                ends = [(left, f * b, -0.005), (x, f * b, -0.005)]
            tube(ends, 0.0066, 0.0066, 5, 6)
            for x, y, z in ends:
                d = Vector((x - cx, y, 0)).normalized()
                tube(
                    [Vector((x, y, z)) + d * l for l in [-0.084, -0.066]],
                    0.019,
                    0.019,
                    3,
                    8,
                )
                tube(
                    [Vector((x, y, z)) + d * l for l in [0.05, 0.076]],
                    0.023,
                    0.023,
                    4,
                    8,
                )
    grip = 6 if family in ["Speed", "Pure Strike", "EZONE"] else 4

    def handle(x1, x2, r, mat):
        tube([(start + x1, 0, 0), (start + x2, 0, 0)], r, r * 1.065, mat, 8, 1, True)

    handle(0.04, 1.83, 0.16, grip)
    for j in range(15):
        x = 0.04 + j * 0.1125
        handle(x, x + 0.108, 0.18 if j == 0 else 0.168, grip)
    line = []
    for j in range(450):
        angle = 2 * pi * j / 30
        radius = (
            0.168 * math.cos(pi / 8) / math.cos((angle + pi / 8) % (pi / 4) - pi / 8)
        )
        line.append(
            (
                start + 0.05 + j * 0.1125 / 30,
                radius * cos(angle),
                radius * 1.065 * sin(angle),
            )
        )
    tube(line, 0.006, 0.006, 5 if grip == 6 else 3, 6)
    handle(0, 0.06, 0.198, 3)
    handle(0.063, 0.09, 0.191, 0)
    handle(1.72, 1.82, 0.176, 3)
    handle(1.809, 1.84, 0.166, 1)
    mesh = bpy.data.meshes.new("stock")
    mesh.from_pydata(verts, [], faces)
    for mat in colors:
        mesh.materials.append(mat)
    for polygon, i in zip(mesh.polygons, materials):
        polygon.material_index = i
        polygon.use_smooth = len(polygon.vertices) == 4
    obj = bpy.data.objects.new("frame", mesh)
    scene.collection.objects.link(obj)
    return obj


seen = set()
for data in json.loads((folder / "data/rackets.json").read_text()):
    family = next(key for key in paint if data["model"].startswith(key))
    name = (
        family.replace(" ", "-").lower()
        + "-"
        + str(data["head"])
        + "-"
        + data["pattern"].replace("×", "x")
        + ("-plus" if data["length"] > 690 else "")
    )
    if name in seen or (args and name not in args):
        continue
    seen.add(name)

    obj = frame(data, family)
    scene.render.filepath = str(out / (name + ".png"))
    bpy.ops.render.render(write_still=True)
    subprocess.run(
        [
            "cwebp",
            "-quiet",
            "-q",
            "88",
            "-m",
            "6",
            scene.render.filepath,
            "-o",
            str(target / (name + ".webp")),
        ],
        check=True,
    )
    bpy.data.objects.remove(obj, do_unlink=True)
scratch.cleanup()
