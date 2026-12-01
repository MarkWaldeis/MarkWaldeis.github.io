# Erzeugt 32 eindeutige bayerische Schafkopf-Kartentexturen.
# Nutzt das lokal von Grok erzeugte Ornament als feines Wappenwatermark.
from PIL import Image, ImageDraw, ImageFont, ImageEnhance, ImageFilter
import os, math, json

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.normpath(os.path.join(ROOT, '..', 'assets'))
OUT = os.environ.get('SCHAFKOPF_CARDS_DIR', os.path.join(ASSETS, 'cards'))
ORNAMENT = os.environ.get('SCHAFKOPF_ORNAMENT', os.path.join(ASSETS, 'grok-ornament.jpg'))
ART_DIR = os.environ.get('SCHAFKOPF_ART_DIR', os.path.join(ASSETS, 'design'))
SUIT_ART_DIR = os.environ.get('SCHAFKOPF_SUIT_ART_DIR', ART_DIR)
FACE_ART_DIR = os.environ.get('SCHAFKOPF_FACE_ART_DIR', ART_DIR)
os.makedirs(OUT, exist_ok=True)
W, H = 512, 768

SUITS = {
    'E': {'name':'Eichel','color':(105,67,28),'accent':(164,111,43)},
    'G': {'name':'Gras','color':(27,112,58),'accent':(70,150,72)},
    'H': {'name':'Herz','color':(178,28,39),'accent':(218,64,61)},
    'S': {'name':'Schellen','color':(207,143,19),'accent':(239,185,49)},
}
RANKS = ['7','8','9','10','U','O','K','A']

def font(size, bold=True):
    candidates = [
        r'C:\Windows\Fonts\arialbd.ttf' if bold else r'C:\Windows\Fonts\arial.ttf',
        r'C:\Windows\Fonts\segoeuib.ttf' if bold else r'C:\Windows\Fonts\segoeui.ttf',
        r'C:\Windows\Fonts\calibrib.ttf',
    ]
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

F_BIG = font(88)
F_CORNER = font(58)
F_SMALL = font(24)
F_MED = font(108)

def rounded(draw, box, radius, fill, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)

def paste_rotated(base, tile, center, angle=0):
    if angle:
        tile = tile.rotate(angle, expand=True, resample=Image.Resampling.BICUBIC)
    x = int(center[0]-tile.width/2); y = int(center[1]-tile.height/2)
    base.alpha_composite(tile, (x,y))

def art_image(name, base=ART_DIR):
    path = os.path.join(base, name)
    if not os.path.exists(path): return None
    return Image.open(path).convert('RGBA')

SUIT_ART = {s: art_image(f'suit-{n}.webp', SUIT_ART_DIR) for s, n in {
    'E': 'eichel', 'G': 'gras', 'H': 'herz', 'S': 'schellen'
}.items()}
FACE_ART = {r: art_image(f'face-{n}.webp', FACE_ART_DIR) for r, n in {
    'U': 'unter', 'O': 'ober', 'K': 'koenig'
}.items()}

def suit_tile(suit, size=90):
    art = SUIT_ART.get(suit)
    if art:
        # Von Grok erzeugte, gravierte Farbsymbole; Hoehe ist die massgebliche Groesse.
        scale = (size * 1.28) / art.height
        dims = (max(1, int(art.width * scale)), max(1, int(art.height * scale)))
        return art.resize(dims, Image.Resampling.LANCZOS)
    # Transparenter Vektorfallback je nach bayerischer Farbe.
    scale = size/100.0
    tile = Image.new('RGBA', (int(140*scale), int(140*scale)), (0,0,0,0))
    d = ImageDraw.Draw(tile)
    def scbox(x0,y0,x1,y1): return [int(x0*scale),int(y0*scale),int(x1*scale),int(y1*scale)]
    def scpt(x,y): return (int(x*scale),int(y*scale))
    if suit == 'H':
        red=(176,24,38,255); dark=(112,11,25,255)
        d.ellipse(scbox(22,20,67,68), fill=red)
        d.ellipse(scbox(53,20,98,68), fill=red)
        d.polygon([scpt(23,48),scpt(97,48),scpt(60,118)], fill=red)
        d.ellipse(scbox(27,24,58,54), fill=(216,54,62,255))
        d.line([scpt(32,54),scpt(60,109),scpt(90,54)], fill=dark, width=max(2,int(3*scale)))
    elif suit == 'G':
        green=(22,111,55,255); light=(68,164,82,255); stem=(83,57,25,255)
        d.ellipse(scbox(24,14,105,91), fill=green)
        d.polygon([scpt(60,18),scpt(105,61),scpt(58,91),scpt(24,58)], fill=green)
        d.line([scpt(60,17),scpt(61,121)], fill=stem, width=max(3,int(6*scale)))
        d.line([scpt(61,48),scpt(88,35)], fill=light, width=max(2,int(4*scale)))
        d.line([scpt(61,65),scpt(37,50)], fill=light, width=max(2,int(4*scale)))
        d.line([scpt(61,81),scpt(88,68)], fill=light, width=max(2,int(4*scale)))
    elif suit == 'E':
        brown=(128,75,28,255); dark=(80,45,17,255); cap=(91,57,20,255); hi=(190,130,62,255)
        d.ellipse(scbox(28,45,92,122), fill=brown)
        d.pieslice(scbox(24,20,96,85), 180, 360, fill=cap)
        d.rectangle(scbox(24,51,96,64), fill=cap)
        d.line([scpt(60,20),scpt(63,5)], fill=dark, width=max(3,int(6*scale)))
        for xx in (36,50,64,78):
            d.arc(scbox(xx-11,26,xx+11,65), 180, 360, fill=hi, width=max(1,int(2*scale)))
        d.ellipse(scbox(39,63,61,101), fill=(155,96,41,255))
    elif suit == 'S':
        gold=(221,157,24,255); dark=(135,88,9,255); hi=(255,217,83,255)
        d.pieslice(scbox(25,10,95,91), 180, 360, fill=gold)
        d.polygon([scpt(25,55),scpt(95,55),scpt(103,86),scpt(17,86)], fill=gold)
        d.rectangle(scbox(14,80,106,91), fill=dark)
        d.ellipse(scbox(51,91,70,111), fill=dark)
        d.ellipse(scbox(37,24,62,57), fill=hi)
        d.line([scpt(31,82),scpt(36,52)], fill=(255,226,124,255), width=max(2,int(4*scale)))
    return tile

def draw_suit(img, suit, center, size=90, angle=0):
    tile = suit_tile(suit, size)
    paste_rotated(img, tile, center, angle)

def pip_positions(rank):
    # y-Koordinaten im Mittelfeld, x als Anteil der Kartenbreite.
    if rank == 'A': return [(0,.0,2.0)]
    if rank == '10': return [(-.16,.31),(.16,.31),(-.16,.12),(.16,.12),(-.16,-.07),(.16,-.07),(-.16,-.26),(.16,-.26),(0,.215),(0,-.165)]
    if rank == '9': return [(-.16,.31),(.16,.31),(-.16,.12),(.16,.12),(0,0),(-.16,-.12),(.16,-.12),(-.16,-.31),(.16,-.31)]
    if rank == '8': return [(-.16,.31),(.16,.31),(-.16,.11),(.16,.11),(-.16,-.11),(.16,-.11),(-.16,-.31),(.16,-.31)]
    if rank == '7': return [(-.16,.31),(.16,.31),(-.16,.11),(.16,.11),(0,0),(-.16,-.31),(.16,-.31)]
    return []

def ornament_image():
    p = ORNAMENT
    if not os.path.exists(p): return None
    im = Image.open(p).convert('RGBA')
    # Mittiges goldenes Ornament ausschneiden und stark aufhellen/transparent machen.
    w, h = im.size
    im = im.crop((int(w*.166), int(h*.098), int(w*.834), int(h*.902))).resize((390,470), Image.Resampling.LANCZOS)
    alpha = im.getchannel('A').point(lambda a: int(a*0.18))
    im.putalpha(alpha)
    return im
ORN = ornament_image()

def make_card(suit, rank):
    info = SUITS[suit]
    img = Image.new('RGBA',(W,H),(246,238,213,255))
    d = ImageDraw.Draw(img)
    # zartes Papier und bayerischer Rahmen
    for y in range(H):
        shade = int(9*y/H)
        d.line([(0,y),(W,y)], fill=(246-shade,238-shade,213-shade,255))
    rounded(d,(13,13,W-13,H-13),30,(250,244,224,255),(43,89,60,255),7)
    rounded(d,(25,25,W-25,H-25),22,(248,241,219,255),(197,151,61,255),3)
    # feine Innenlinie
    rounded(d,(39,39,W-39,H-39),16,None,(92,119,83,255),1)
    if ORN:
        x=(W-ORN.width)//2; y=(H-ORN.height)//2+18
        img.alpha_composite(ORN,(x,y))
        d = ImageDraw.Draw(img)
    # Mittelpanel
    rounded(d,(73,105,W-73,H-105),20,(255,250,232,255),(202,171,99,255),2)
    # Ecken, unten gespiegelt
    col = info['color']
    for cx,cy,rot in [(64,82,0),(W-64,H-82,180)]:
        tw = suit_tile(suit,42)
        txt = rank
        # Rang und Symbol als zusammengesetzte kleine Ecke
        tile = Image.new('RGBA',(100,120),(0,0,0,0))
        td = ImageDraw.Draw(tile)
        bb = td.textbbox((0,0),txt,font=F_CORNER)
        td.text(((100-(bb[2]-bb[0]))/2,0),txt,font=F_CORNER,fill=col+(255,))
        tile.alpha_composite(tw,(int((100-tw.width)/2),int(62)))
        paste_rotated(img,tile,(cx,cy),rot)
    # Hauptmotiv
    if rank in ('U','O','K'):
        # Grok-Holzschnittfigur auf einem ruhigen ornamentalen Kartenschild.
        cx,cy=W//2,H//2+8
        rounded(d,(94,122,W-94,620),26,(249,239,211,255),(196,151,61,255),3)
        rounded(d,(105,133,W-105,609),20,None,(78,100,66,210),1)
        face = FACE_ART.get(rank)
        if face:
            fh = 405
            fw = int(face.width * fh / face.height)
            art = face.resize((fw,fh),Image.Resampling.LANCZOS)
            img.alpha_composite(art,(cx-fw//2,cy-fh//2+10))
        else:
            d.text((cx,cy-72),rank,font=F_MED,anchor='mm',fill=col+(255,))
        draw_suit(img,suit,(cx,580),62,0)
        role={'U':'UNTER','O':'OBER','K':'KÖNIG'}[rank]
        d.text((cx,638),role,font=F_SMALL,anchor='mm',fill=(77,62,40,255))
    else:
        positions=pip_positions(rank)
        for item in positions:
            xrel,yrel,*rest=item
            scale=rest[0] if rest else 1.0
            x=W/2+xrel*W
            y=H/2+12+yrel*(H*0.58)
            size=int((96 if rank!='A' else 210)*scale)
            draw_suit(img,suit,(x,y),size,180 if y>H/2+20 else 0)
    # schmaler Familienstreifen unten
    d.rounded_rectangle((91,H-91,W-91,H-63),radius=12,fill=(43,89,60,235))
    d.text((W/2,H-77),info['name'].upper(),font=F_SMALL,anchor='mm',fill=(241,219,146,255))
    # leichte Papierkante
    img = img.filter(ImageFilter.UnsharpMask(radius=1,percent=105,threshold=4))
    path=os.path.join(OUT,f'{suit}{rank}.jpg')
    img.convert('RGB').save(path,'JPEG',quality=88,optimize=True)
    return path

def make_back():
    src=ORNAMENT
    im=Image.open(src).convert('RGB').resize((H,H),Image.Resampling.LANCZOS)
    # quadratisches Ornament hoehenfuellend zuschneiden, damit keine Streifen entstehen
    x=(H-W)//2
    canvas=im.crop((x,0,x+W,H))
    d=ImageDraw.Draw(canvas)
    rounded(d,(13,13,W-13,H-13),30,None,(214,172,72,255),8)
    rounded(d,(27,27,W-27,H-27),23,None,(245,225,160,255),2)
    canvas.save(os.path.join(OUT,'back.jpg'),'JPEG',quality=88,optimize=True)

paths=[]
for s in SUITS:
    for r in RANKS:
        paths.append(make_card(s,r))
make_back()
with open(os.path.join(ROOT,'manifest.json'),'w',encoding='utf-8') as f:
    json.dump({'cards':[os.path.basename(p) for p in paths]},f,indent=2)
print('erzeugt',len(paths),'Karten + back.jpg in',OUT)
