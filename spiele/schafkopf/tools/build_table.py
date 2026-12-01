# Baut den hölzernen Biergarten-Spieltisch als eigenes Blender-GLB.
import bpy, os, math

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.normpath(os.path.join(ROOT, '..', 'assets'))
TEX = os.environ.get('SCHAFKOPF_WOOD_TEX', os.path.join(ASSETS, 'design', 'wood-texture.webp'))
OUT = os.environ.get('SCHAFKOPF_TABLE_GLB', os.path.join(ASSETS, 'models', 'biergarten-table.glb'))
os.makedirs(os.path.dirname(OUT), exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)

def principled(mat):
    mat.use_nodes = True
    return mat.node_tree.nodes.get('Principled BSDF')

def wood_material(name, tex_path, tint=(1, 1, 1, 1), rough=.42):
    m = bpy.data.materials.new(name)
    b = principled(m)
    b.inputs['Roughness'].default_value = rough
    if b.inputs.get('Coat Weight'):
        b.inputs['Coat Weight'].default_value = .22
        b.inputs['Coat Roughness'].default_value = .3
    img = bpy.data.images.load(tex_path)
    tex = m.node_tree.nodes.new('ShaderNodeTexImage')
    tex.image = img
    mix = m.node_tree.nodes.new('ShaderNodeMixRGB')
    mix.blend_type = 'MULTIPLY'
    mix.inputs['Fac'].default_value = .3
    mix.inputs[2].default_value = tint
    m.node_tree.links.new(tex.outputs['Color'], mix.inputs[1])
    m.node_tree.links.new(mix.outputs['Color'], b.inputs['Base Color'])
    return m

def color_material(name, rgba, rough=.45, metallic=0):
    m = bpy.data.materials.new(name)
    b = principled(m)
    b.inputs['Base Color'].default_value = rgba
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metallic
    return m

def glass_material():
    m = bpy.data.materials.new('Glas')
    b = principled(m)
    b.inputs['Base Color'].default_value = (.72, .9, 1, .28)
    b.inputs['Roughness'].default_value = .08
    if b.inputs.get('Transmission Weight'):
        b.inputs['Transmission Weight'].default_value = .75
    if b.inputs.get('Alpha'):
        b.inputs['Alpha'].default_value = .32
    m.surface_render_method = 'DITHERED'
    return m

wood = wood_material('Eichenholz', TEX)
darkwood = wood_material('Dunkle Tischkante', TEX, (.58, .34, .16, 1), .48)
lightwood = wood_material('Tischinlay', TEX, (1.08, .86, .54, 1), .38)
green = color_material('Bierdeckelgruen', (.06, .24, .12, 1), .55)
gold = color_material('Goldlinie', (.9, .58, .16, 1), .3, .25)
beer = color_material('Bier', (.95, .42, .04, 1), .24)
foam = color_material('Schaum', (1, .91, .68, 1), .72)
glass = glass_material()

def cube(name, loc, scale, mat, bevel=.03):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    ob = bpy.context.object
    ob.name = name
    ob.scale = (scale[0]/2, scale[1]/2, scale[2]/2)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if mat: ob.data.materials.append(mat)
    if bevel:
        mod = ob.modifiers.new('Gerundete Kanten', 'BEVEL')
        mod.width = bevel
        mod.segments = 3
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return ob

def cyl(name, loc, radius, depth, mat, vertices=48, scale_y=1):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=loc)
    ob = bpy.context.object
    ob.name = name
    if scale_y != 1:
        ob.scale.y = scale_y
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if mat: ob.data.materials.append(mat)
    bevel = ob.modifiers.new('Kantenrundung', 'BEVEL')
    bevel.width = min(.018, depth * .18)
    bevel.segments = 2
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    return ob

# Platte, erhöhte Kanten und eine dezente elliptische Spielmitte.
# Eine einzige durchgehende, abgerundete Platte. Bewusst keine aufgesetzten
# Zierleisten oder Inlays: Im Spiel soll sie wie ein realer Biertisch wirken.
cube('Tischplatte', (0, 0, -.12), (5.25, 3.28, .24), wood, .11)

# Herkunft bleibt im Tischzentrum; die Oberkante liegt bei z=0.
for ob in bpy.context.scene.objects:
    ob.select_set(True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=False, export_yup=True, export_apply=True)
print('TABLE_OK', OUT, flush=True)
