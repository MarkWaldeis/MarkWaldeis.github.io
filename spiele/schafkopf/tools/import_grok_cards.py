# Importiert die mit Grok Imagine restaurierten Karten als einheitliche Spieltexturen.
# Aufruf: python tools/import_grok_cards.py <ordner-mit-<slug>.jpg>
from PIL import Image, ImageDraw
import os, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.normpath(os.path.join(ROOT, '..', 'assets'))
OUT = os.path.join(ASSETS, 'cards')
W, H = 512, 768
ORDER = [s + r for s in 'EGHS' for r in ['A', '10', 'K', 'O', 'U', '9', '8', '7']]


def rounded_outer_mask(w, h, radius, inset=0):
    mask = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle((inset, inset, w - 1 - inset, h - 1 - inset), radius=radius, fill=255)
    return mask.point(lambda v: 255 - v)


def import_card(src, dst):
    im = Image.open(src).convert('RGB').resize((W, H), Image.Resampling.LANCZOS)
    # Generierte Karten haben teils Scan-/Hintergrundreste an den physischen
    # Kartenkanten. Der sichtbare Druck samt innerer Rahmenlinie bleibt
    # unveraendert; nur ein schmaler aeusserer Streifen wird einheitlich weiss.
    corners = rounded_outer_mask(W, H, 30, inset=9)
    white = Image.new('RGB', (W, H), (255, 255, 255))
    im = Image.composite(white, im, corners)
    im.save(dst, 'JPEG', quality=91, optimize=True, progressive=True)


def main():
    if len(sys.argv) != 2:
        raise SystemExit('Aufruf: python tools/import_grok_cards.py <ordner-mit-<slug>.jpg>')
    src_dir = sys.argv[1]
    os.makedirs(OUT, exist_ok=True)
    missing = []
    for slug in ORDER:
        src = os.path.join(src_dir, slug + '.jpg')
        if not os.path.exists(src):
            missing.append(slug)
            continue
        import_card(src, os.path.join(OUT, slug + '.jpg'))
        print('OK', slug)
    if missing:
        raise SystemExit('fehlende Karten: ' + ','.join(missing))
    print('IMPORT_DONE', len(ORDER), OUT)


if __name__ == '__main__':
    main()
