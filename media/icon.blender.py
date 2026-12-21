# The 3D part of the marketplace icon, rendered by `npm run icon` (scripts/icon.mjs), which puts it on the tile of
# media/icon.svg: three thick rounded project windows, a green "GP" tile like the rows of the lists, and a ring arrow
# around the stack (the jump back to a project). Transparent film, 1024 x 1024.
#
# Blender 4.2 or newer: blender -b --factory-startup -P media/icon.blender.py -- <out.png>
import bpy, math, sys
from mathutils import Vector

out = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'BLENDER_EEVEE'
scene.render.resolution_x = scene.render.resolution_y = 1024
scene.render.film_transparent = True
scene.view_settings.view_transform = 'Standard'


def linear(hex_):
    """An sRGB hex colour as the linear RGB Blender takes."""
    h = hex_.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def material(name, hex_, roughness=0.35, emission=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    rgb = linear(hex_)
    bsdf.inputs['Base Color'].default_value = (*rgb, 1)
    bsdf.inputs['Roughness'].default_value = roughness
    if emission:
        bsdf.inputs['Emission Color'].default_value = (*rgb, 1)
        bsdf.inputs['Emission Strength'].default_value = emission
    return m


def slab(name, location, size, mat, bevel):
    """A box with rounded edges."""
    bpy.ops.mesh.primitive_cube_add(location=location)
    o = bpy.context.object
    o.name = name
    o.scale = (size[0] / 2, size[1] / 2, size[2] / 2)
    bpy.ops.object.transform_apply(scale=True)
    mod = o.modifiers.new('bevel', 'BEVEL')
    mod.width, mod.segments, mod.limit_method = bevel, 10, 'NONE'
    bpy.ops.object.shade_smooth()
    o.data.materials.append(mat)
    return o


# The stack of project windows.
T, GAP, W, H = 0.3, 0.2, 2.5, 1.8  # thickness, air between them, width, depth
z = lambda level: level * (T + GAP)
slab('window1', (0, 0, z(0)), (W, H, T), material('blue', '#2E5BD6', 0.3), 0.14)
slab('window2', (0, 0, z(1)), (W, H, T), material('light-blue', '#6AA8FF', 0.25), 0.14)
slab('window3', (0, 0, z(2)), (W, H, T), material('white', '#FFFFFF', 0.3), 0.14)
top = z(2) + T / 2

# On the top window: the GP tile and a few lines of text.
BX, BY, BS = -0.5, 0.12, 1.18
slab('tile', (BX, BY, top + 0.08), (BS, BS, 0.16), material('green', '#3FB27F', 0.3), 0.14)
line = material('line', '#7E9FE8', 0.4)
slab('line1', (0.72, 0.4, top + 0.035), (0.62, 0.2, 0.07), line, 0.04)
slab('line2', (0.62, 0.02, top + 0.035), (0.42, 0.18, 0.07), line, 0.04)
slab('line3', (0.0, -0.64, top + 0.035), (2.0, 0.18, 0.07), line, 0.04)

# "GP", turned to face the camera's horizontal rather than the tile's edge, so it reads at small sizes.
bpy.ops.object.text_add(location=(BX, BY, top + 0.165), rotation=(0, 0, math.radians(45)))
text = bpy.context.object
text.data.body = 'GP'
for font in ('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 'C:/Windows/Fonts/arialbd.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'):
    try:
        text.data.font = bpy.data.fonts.load(font)
        break
    except (OSError, RuntimeError):
        pass
text.data.size, text.data.extrude = 0.56, 0.02
text.data.align_x, text.data.align_y = 'CENTER', 'CENTER'
text.data.materials.append(material('letters', '#FFFFFF', 0.4, 0.3))

# The ring arrow: an arc around the middle of the stack, with a cone at its end pointing along it.
R, ZC, A0, A1 = 1.95, z(1), math.radians(-35), math.radians(250)
ring = material('ring', '#3FDCA8', 0.3, 0.12)
points = [Vector((R * math.cos(A0 + (A1 - A0) * i / 80), R * math.sin(A0 + (A1 - A0) * i / 80), ZC)) for i in range(81)]
curve = bpy.data.curves.new('ring', 'CURVE')
curve.dimensions, curve.bevel_depth, curve.bevel_resolution, curve.use_fill_caps = '3D', 0.17, 6, True
spline = curve.splines.new('POLY')
spline.points.add(len(points) - 1)
for p, v in zip(spline.points, points):
    p.co = (*v, 1)
scene.collection.objects.link(bpy.data.objects.new('ring', curve))
curve.materials.append(ring)
tangent = Vector((-math.sin(A1), math.cos(A1), 0))
bpy.ops.mesh.primitive_cone_add(vertices=48, radius1=0.46, depth=0.8, location=points[-1] + tangent * 0.3)
head = bpy.context.object
head.rotation_euler = Vector((0, 0, 1)).rotation_difference(tangent).to_euler()
head.data.materials.append(ring)

# Orthographic camera looking down more steeply than isometric, so the stack fills the tile.
bpy.ops.object.empty_add(location=(0, 0, z(1) - 0.15))
target = bpy.context.object
bpy.ops.object.camera_add(location=(6, -6, 10))
camera = bpy.context.object
camera.data.type, camera.data.ortho_scale = 'ORTHO', 5.9
scene.camera = camera
track = camera.constraints.new('TRACK_TO')
track.target, track.track_axis, track.up_axis = target, 'TRACK_NEGATIVE_Z', 'UP_Y'

# A key light from the front left, a fill from the right, and a faint blue sky.
bpy.ops.object.light_add(type='AREA', location=(-3, -5, 9))
key = bpy.context.object
key.data.energy, key.data.size, key.rotation_euler = 1600, 7, (math.radians(30), math.radians(-20), 0)
bpy.ops.object.light_add(type='AREA', location=(6, 3, 6))
fill = bpy.context.object
fill.data.energy, fill.data.size, fill.rotation_euler = 600, 8, (math.radians(-35), math.radians(45), 0)
world = bpy.data.worlds.new('sky')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.6
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.8, 0.85, 1, 1)

scene.render.filepath = out
bpy.ops.render.render(write_still=True)
