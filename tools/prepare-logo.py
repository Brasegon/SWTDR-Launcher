"""
Prépare le logo du launcher à partir d'une image sur fond blanc.

    python tools/prepare-logo.py chemin/vers/logo.webp

Écrit trois calques dans src/renderer/src/assets/ :
  - logo.webp       le logo détouré : métal opaque, lueurs et fumées devenues translucides ;
  - logo-mask.webp  la silhouette du métal seul, qui borne le reflet animé ;
  - logo-heat.webp  les zones incandescentes, ajoutées par-dessus pour faire respirer la forge.

Dépendances : numpy, scipy, Pillow, opencv-python.
"""

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

OUT = Path(__file__).resolve().parent.parent / 'src' / 'renderer' / 'src' / 'assets'

# Au-delà de cette distance du métal (en px), lueurs et braises figées de l'image s'effacent :
# les braises sont animées par le launcher.
GLOW_REACH = (40, 130)
MARGIN = 28


def smoothstep(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def big(mask: np.ndarray, area: int) -> np.ndarray:
    """Ne garde que les plages d'au moins `area` pixels."""
    labels, count = ndimage.label(mask)
    sizes = ndimage.sum(mask, labels, index=np.arange(1, count + 1))
    return np.isin(labels, np.flatnonzero(sizes >= area) + 1)


def find_metal(rgb: np.ndarray) -> np.ndarray:
    """
    Sépare le métal (lettres, barre, emblème) de ce qui l'entoure : blanc, ombres portées,
    lueurs et fumée. Le fond est une tache qui part des bords et de l'intérieur des lettres,
    ne traverse que des couleurs « de fond » et s'arrête aux contours.
    """
    low, high = rgb.min(axis=2), rgb.max(axis=2)
    chroma = high - low
    sat = chroma / np.maximum(high, 1)
    # Teinte entre rouge (0) et jaune (1) : le métal est jaune, lueurs et fumée sont rosées ou orangées.
    hue = (rgb[..., 1] - rgb[..., 2]) / np.maximum(rgb[..., 0] - rgb[..., 2], 1e-3)

    gray = cv2.cvtColor(rgb.astype(np.uint8), cv2.COLOR_RGB2GRAY)
    edges = cv2.Canny(cv2.GaussianBlur(gray, (0, 0), 1.0), 50, 120) > 0

    neutral = chroma <= 16
    rosy = ~neutral & (hue <= 0.52)
    fond = (
        ((low >= 236) & (neutral | rosy))  # blanc
        | (neutral & (low >= 90))  # ombre portée
        | (rosy & (high >= 150))  # lueur
        # Fumée sombre : brun-rouge terne, là où le métal dans l'ombre reste saturé.
        | (~neutral & (hue <= 0.32) & (sat <= 0.56) & (low >= 45))
    )
    passable = fond & ~ndimage.binary_dilation(edges, iterations=1)

    # Départs : les bords, les plages blanches, et les ombres enfermées entre les lettres
    # (grises ou rosies par la lueur ; les filets de la barre argentée sont trop fins pour compter).
    seeds = big((low >= 218) & (neutral | rosy), 80)
    seeds |= big(ndimage.binary_erosion((chroma <= 12) & (low >= 160), iterations=2), 30)
    seeds |= big(
        ndimage.binary_erosion((chroma >= 18) & (hue <= 0.38) & (sat <= 0.25) & (low >= 130), iterations=2), 30
    )
    seeds[0, :] = seeds[-1, :] = seeds[:, 0] = seeds[:, -1] = True
    seeds &= passable

    regions, _ = ndimage.label(passable)
    reached = np.unique(regions[seeds])
    background = np.isin(regions, reached[reached > 0])

    def regrow(mask: np.ndarray) -> np.ndarray:
        # Rend au fond la bande retirée le long des contours.
        for _ in range(2):
            mask = mask | (ndimage.binary_dilation(mask) & fond & ~edges)
        return mask

    background = regrow(background)

    # Poches d'ombre enfermées entre deux lettres ou au creux d'une contreforme : trop étroites ou
    # trop sombres pour les départs ci-dessus, mais lisses, ternes et rosées. La barre argentée a
    # la même couleur : on la reconnaît à ce qu'elle court sur toute la largeur.
    mean = ndimage.uniform_filter(gray.astype(np.float32), 3)
    spread = np.sqrt(np.maximum(ndimage.uniform_filter(gray.astype(np.float32) ** 2, 3) - mean**2, 0))
    silver = ~background & (chroma <= 22) & (low >= 100)
    band = ndimage.binary_dilation(silver.sum(axis=1) >= 0.25 * silver.shape[1], iterations=3)
    pockets = ~background & (low >= 95) & (sat <= 0.22) & ((hue <= 0.4) | (chroma <= 6)) & (spread <= 6)
    pockets[band] = False
    pockets = big(pockets, 20)
    reached = np.unique(regions[pockets & passable])
    pockets |= np.isin(regions, reached[reached > 0])
    # Une poche étroite se prolonge au-delà de son cœur lisse : on la suit jusqu'aux contours.
    for _ in range(12):
        pockets |= ndimage.binary_dilation(pockets) & fond & ~edges & ~band[:, None]
    background = regrow(background | pockets)

    # Les éclats isolés (braises, poussières) ne sont pas du métal.
    return big(~background, 900)


def cut_out(rgb: np.ndarray):
    """Renvoie (couleur prémultipliée, opacité, découpe du métal)."""
    metal = find_metal(rgb)
    low = rgb.min(axis=2)

    # Bord adouci, rentré d'un pixel pour ne garder aucun liseré clair.
    matte = ndimage.gaussian_filter(ndimage.binary_erosion(metal, iterations=1).astype(np.float32), 0.8)
    matte = np.clip(matte, 0, 1)

    # Hors du métal on retire le blanc : il ne reste que la lueur, et l'ombre devient un voile.
    glow = rgb - low[..., None]
    glow_alpha = 1 - low / 255
    reach = 1 - smoothstep(*GLOW_REACH, ndimage.distance_transform_edt(~metal))
    glow = glow * reach[..., None]
    glow_alpha = glow_alpha * reach

    m = matte[..., None]
    return m * rgb + (1 - m) * glow, matte + (1 - matte) * glow_alpha, matte


def heat_layer(color: np.ndarray) -> np.ndarray:
    """Part incandescente de l'image, avec son halo : ce qu'on ajoute pour attiser la forge."""
    red, green, blue = (color[..., i] for i in range(3))
    # Du rouge à l'orangé ; l'or du métal, plus jaune, reste froid.
    orange = 1 - smoothstep(0.55, 0.68, green / np.maximum(red, 1))
    heat = smoothstep(60, 150, red - blue) * smoothstep(80, 190, red) * orange
    hot = color * ndimage.gaussian_filter(heat, 2)[..., None]
    return np.clip(hot + 1.8 * ndimage.gaussian_filter(hot, (10, 10, 0)), 0, 255)


def main(source: str) -> None:
    rgb = np.asarray(Image.open(source).convert('RGB')).astype(np.float32)
    color, alpha, matte = cut_out(rgb)

    # Recadrage sur ce qui reste visible.
    rows = np.flatnonzero((alpha > 0.02).any(axis=1))
    cols = np.flatnonzero((alpha > 0.02).any(axis=0))
    top = max(rows[0] - MARGIN, 0)
    bottom = min(rows[-1] + MARGIN, alpha.shape[0])
    left = max(cols[0] - MARGIN, 0)
    right = min(cols[-1] + MARGIN, alpha.shape[1])
    box = (slice(top, bottom), slice(left, right))
    color, alpha, matte = color[box], alpha[box], matte[box]

    def save(name: str, premultiplied: np.ndarray, opacity: np.ndarray, **options) -> None:
        straight = np.where(opacity[..., None] > 0.003, premultiplied / np.maximum(opacity[..., None], 0.003), 0)
        rgba = np.dstack([np.clip(straight, 0, 255), np.clip(opacity, 0, 1) * 255]).round().astype(np.uint8)
        Image.fromarray(rgba, 'RGBA').save(OUT / name, **options)
        print(f'{name}: {rgba.shape[1]}x{rgba.shape[0]}, {(OUT / name).stat().st_size // 1024} Ko')

    OUT.mkdir(parents=True, exist_ok=True)
    save('logo.webp', color, alpha, quality=92, method=6, exact=True)

    # Silhouette du métal : blanc, opacité = découpe.
    save('logo-mask.webp', np.full_like(color, 255) * matte[..., None], matte, lossless=True, method=6)

    hot = heat_layer(color)
    save('logo-heat.webp', hot, hot.max(axis=2) / 255, quality=88, method=6, exact=True)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
