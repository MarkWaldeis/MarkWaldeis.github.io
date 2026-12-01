# Baut aus jeder Schafkopf-Kartentextur ein eigenes 3D-Kartenmodell.
# Ergebnis pro Karte: <slug>.blend, <slug>.glb, <slug>.png-Render.
import bpy, os, math, sys, json
from mathutils import Vector

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.normpath(os.path.join(ROOT, '..', 'assets'))
TEX_DIR = os.environ.get('SCHAFKOPF_CARDS_DIR', os.path.join(ASSETS, 'cards'))
BLEND_DIR = os.environ.get('SCHAFKOPF_BLENDS_DIR', os.path.join(ROOT, 'blends'))
GLB_DIR = os.environ.get('SCHAFKOPF_MODELS_DIR', os.path.join(ASSETS, 'models'))
RENDER_DIR = os.path.join(ROOT, 'renders')
for p in (BLEND_DIR, GLB_DIR, RENDER_DIR): os.makedirs(p, exist_ok=True)

CARD_W, CARD_H, CARD_T = 0.63, 0.89, 0.012
CORNER_R, CORNER_SEG = 0.045, 5

def wipe():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    for datablocks in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.cameras, bpy.data.lights):
        pass

def rounded_outline(w,h):
    hw,hh,r=w/2,h/2,CORNER_R
    pts=[]
    for cx,cy,a0 in [(hw-r,hh-r,0),(-hw+r,hh-r,90),(-hw+r,-hh+r,180),(hw-r,-hh+r,270)]:
        for i in range(CORNER_SEG):
            a=math.radians(a0+i*90.0/CORNER_SEG)
            pts.append((cx+r*math.cos(a),cy+r*math.sin(a)))
    return pts

def mat_image(name,path,rough=.38,metallic=0.0):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    bsdf=m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value=rough
    if bsdf.inputs.get('Metallic'): bsdf.inputs['Metallic'].default_value=metallic
    if bsdf.inputs.get('Coat Weight'):
        bsdf.inputs['Coat Weight'].default_value=.18
        bsdf.inputs['Coat Roughness'].default_value=.28
    img=bpy.data.images.load(path)
    tex=m.node_tree.nodes.new('ShaderNodeTexImage')
    tex.image=img
    m.node_tree.links.new(tex.outputs['Color'],bsdf.inputs['Base Color'])
    return m

def edge_mat():
    m=bpy.data.materials.new('Kartenkante')
    m.use_nodes=True
    b=m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value=(0.09,0.065,0.035,1)
    b.inputs['Roughness'].default_value=.52
    return m

def make_mesh(slug,front,back):
    pts=rounded_outline(CARD_W,CARD_H)
    n=len(pts); t=CARD_T/2
    verts=[(x,y,t) for x,y in pts]+[(x,y,-t) for x,y in pts]
    faces=[list(range(n)),list(range(2*n-1,n-1,-1))]
    for i in range(n):
        j=(i+1)%n
        faces.append((i,n+i,n+j,j))
    me=bpy.data.meshes.new(slug+'_mesh')
    me.from_pydata(verts,[],faces)
    me.update()
    me.materials.append(mat_image('Vorderseite',front,.34,.03))
    me.materials.append(mat_image('Rueckseite',back,.42,0))
    me.materials.append(edge_mat())
    me.polygons[0].material_index=0
    me.polygons[1].material_index=1
    for p in me.polygons[2:]: p.material_index=2
    uv=me.uv_layers.new(name='UVMap')
    for p in me.polygons:
        for li in p.loop_indices:
            vx,vy,_=verts[me.loops[li].vertex_index]
            u=vx/CARD_W+.5; v=vy/CARD_H+.5
            uv.data[li].uv=(u if p.index==0 else 1-u,v)
    ob=bpy.data.objects.new(slug,me)
    bpy.context.scene.collection.objects.link(ob)
    bevel=ob.modifiers.new('Feine Kantenrundung','BEVEL')
    bevel.width=.003
    bevel.segments=3
    bevel.limit_method='ANGLE'
    bpy.context.view_layer.objects.active=ob
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    return ob

def add_render_rig():
    sc=bpy.context.scene
    cd=bpy.data.cameras.new('Kamera')
    cam=bpy.data.objects.new('Kamera',cd)
    sc.collection.objects.link(cam)
    cam.location=(0,0,1.55)
    cd.type='ORTHO'; cd.ortho_scale=1.02
    sc.camera=cam
    ld=bpy.data.lights.new('Licht','AREA')
    ld.energy=85; ld.shape='DISK'; ld.size=1.0
    lo=bpy.data.objects.new('Licht',ld)
    lo.location=(0,-.25,1.2)
    sc.collection.objects.link(lo)
    sc.world.color=(.035,.055,.045)
    sc.render.engine='BLENDER_EEVEE'
    sc.render.resolution_x=512; sc.render.resolution_y=768; sc.render.resolution_percentage=100
    sc.render.image_settings.file_format='PNG'
    sc.render.film_transparent=False
    sc.render.image_settings.color_mode='RGBA'

def export_card(slug):
    front=os.path.join(TEX_DIR,slug+'.png')
    back=os.path.join(TEX_DIR,'back.jpg')
    wipe()
    obj=make_mesh(slug,front,back)
    blend=os.path.join(BLEND_DIR,slug+'.blend')
    bpy.ops.wm.save_as_mainfile(filepath=blend,copy=True)
    glb=os.path.join(GLB_DIR,slug+'.glb')
    # Die spielbaren GLBs enthalten nur die Karte selbst. Kamera/Licht sind
    # ausschliesslich fuer optionale Einzelrenders und gehoeren nicht ins Asset.
    bpy.ops.export_scene.gltf(filepath=glb,export_format='GLB',use_selection=False,export_yup=True,export_apply=True)
    if os.environ.get('SCHAFKOPF_RENDER') == '1':
        add_render_rig()
        bpy.context.scene.render.filepath=os.path.join(RENDER_DIR,slug+'.png')
        bpy.ops.render.render(write_still=True)
    print('CARD_OK',slug,flush=True)

def main():
    cards=[]
    for fn in sorted(os.listdir(TEX_DIR)):
        if fn.endswith('.png') and fn!='back.png': cards.append(fn[:-4])
    only=os.environ.get('SCHAFKOPF_ONLY')
    if only: cards=[x for x in cards if x in only.split(',')]
    for slug in cards:
        export_card(slug)
    print('BLENDER_DONE',len(cards),flush=True)

main()
