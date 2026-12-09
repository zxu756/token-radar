"""Shrinks screenshots to a 256-colour palette PNG so three fit the dossier's 1.5 MiB with room to spare.

Usage: python3 tools/squeeze.py screenshots/*.png   (needs Pillow)
"""
import sys

from PIL import Image

for path in sys.argv[1:]:
    image = Image.open(path).convert('RGB')
    image.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)
    print(path, image.size)
