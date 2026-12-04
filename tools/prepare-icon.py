"""
Prépare l'icône du launcher à partir d'une image carrée sur fond transparent.

    python tools/prepare-icon.py chemin/vers/icone.png

Écrit :
  - build/icon.ico                      Windows : exécutable, installeur, barre des tâches ;
  - build/icon.png                      512 px : Linux, macOS, et la fenêtre hors Windows ;
  - src/renderer/src/assets/icon.png    la marque de la barre de titre.

En dessous de 32 px le dessin complet devient illisible : les petites tailles ne gardent que
l'emblème central (voir EMBLEM).

Dépendances : numpy, Pillow.
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent

# Disque central de l'image : centre (x, y) et rayon, en fraction de sa largeur.
# À ajuster si l'icône change ; None pour garder le dessin complet à toutes les tailles.
EMBLEM = (0.501, 0.486, 0.202)

ICO_SIZES = (16, 20, 24, 32, 40, 48, 64, 128, 256)
# Taille à partir de laquelle le dessin complet reste lisible.
FULL_FROM = 32
# Marque de la barre de titre : affichée en 18 px, fournie en double.
MARK_SIZE = 36


def fit_square(image: Image.Image, margin: float) -> Image.Image:
    """Recadre au plus près du dessin, dans un carré, avec une marge (en fraction du côté)."""
    alpha = np.asarray(image)[..., 3]
    rows = np.flatnonzero((alpha > 8).any(axis=1))
    cols = np.flatnonzero((alpha > 8).any(axis=0))
    side = max(cols[-1] - cols[0], rows[-1] - rows[0]) + 1
    side = int(round(side * (1 + 2 * margin)))
    left = int(round((cols[0] + cols[-1] + 1 - side) / 2))
    top = int(round((rows[0] + rows[-1] + 1 - side) / 2))
    square = Image.new('RGBA', (side, side))
    square.paste(image, (-left, -top))
    return square


def cut_emblem(image: Image.Image) -> Image.Image:
    """Isole le disque central."""
    x, y, radius = (value * image.width for value in EMBLEM)
    yy, xx = np.mgrid[0 : image.height, 0 : image.width]
    pixels = np.asarray(image).astype(np.float32)
    # Bord adouci sur trois pixels.
    pixels[..., 3] *= np.clip((radius + 1.5 - np.hypot(xx - x, yy - y)) / 3, 0, 1)
    return Image.fromarray(pixels.astype(np.uint8), 'RGBA')


def shrink(image: Image.Image, size: int) -> Image.Image:
    # Réduction en couleurs prémultipliées : sans cela, les bords transparents bavent.
    small = image.convert('RGBa').resize((size, size), Image.LANCZOS).convert('RGBA')
    if size <= 48:
        small = small.filter(ImageFilter.UnsharpMask(radius=0.6, percent=60, threshold=0))
    return small


def main(source: str) -> None:
    image = Image.open(source).convert('RGBA')
    full = fit_square(image, 0.006)
    emblem = fit_square(cut_emblem(image), 0.01) if EMBLEM else full

    def at(size: int) -> Image.Image:
        return shrink(full if size >= FULL_FROM else emblem, size)

    build = ROOT / 'build'
    build.mkdir(exist_ok=True)

    # Entrées en BMP plutôt qu'en PNG : lues partout, y compris par l'installeur NSIS.
    entries = [at(size) for size in ICO_SIZES]
    entries[-1].save(
        build / 'icon.ico',
        format='ICO',
        sizes=[(size, size) for size in ICO_SIZES],
        append_images=entries[:-1],
        bitmap_format='bmp',
    )
    at(512).save(build / 'icon.png', optimize=True)

    mark = ROOT / 'src' / 'renderer' / 'src' / 'assets' / 'icon.png'
    shrink(emblem, MARK_SIZE).save(mark, optimize=True)

    for path in (build / 'icon.ico', build / 'icon.png', mark):
        print(f'{path.relative_to(ROOT)}: {path.stat().st_size // 1024} Ko')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
