# python fonts/heads.py   (needs fonttools and brotli)
# The letters of the headings alone, one weight and one width, small enough to go inside ui.css: a page then
# has its headings from its first moment and no line moves when the whole font arrives. Prints the bytes.
import base64, io, os, re
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
here = os.path.dirname(os.path.abspath(__file__))
font = instantiateVariableFont(TTFont(os.path.join(here, 'Archivo-latin-wdth.woff2')), {'wght': 900, 'wdth': 125})
o = subset.Options(); o.flavor = 'woff2'; o.layout_features = ['kern', 'mark', 'ccmp']; o.hinting = False
s = subset.Subsetter(o); s.populate(unicodes=[*range(32, 127), *range(0xc0, 0x100), 0x2026]); s.subset(font)
out = io.BytesIO(); font.flavor = 'woff2'; font.save(out); css = os.path.join(here, '..', 'ui.css')
text = open(css, encoding='utf8', newline='').read()
new, n = re.subn(r'(font-family:Heads;src:url\()[^)]*', lambda m: m[1] + 'data:font/woff2;base64,' + base64.b64encode(out.getvalue()).decode(), text)
assert n == 1; open(css, 'w', encoding='utf8', newline='').write(new); print(len(out.getvalue()))
