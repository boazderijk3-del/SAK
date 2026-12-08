# Maakt een kleine Material Symbols Sharp met alleen de iconen van de meldpagina.
# De volledige font is 3,5 MB: te zwaar voor een telefoon met slecht bereik in een
# club. Deze is een paar kB. Draaien na een nieuw icoon (pip install fonttools brotli):
#   python iconen/maak_subset.py ../../node_modules/material-symbols/material-symbols-sharp.woff2 \
#       src/iconen/material-symbols-sharp-meldpagina.woff2 "$(cat iconen/lijst.txt)"
import sys
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset
bron, uit = sys.argv[1], sys.argv[2]
iconen = sys.argv[3].split(",")
f = TTFont(bron)
f = instancer.instantiateVariableFont(f, {"FILL": 0, "GRAD": 0, "opsz": 24, "wght": 400})
opts = subset.Options()
opts.layout_features = ["liga", "rlig", "calt", "ccmp"]
opts.layout_closure = False
opts.flavor = "woff2"
opts.name_IDs = ["*"]
s = subset.Subsetter(opts)
s.populate(text="abcdefghijklmnopqrstuvwxyz_0123456789", glyphs=iconen)
s.subset(f)
f.flavor = "woff2"
f.save(uit)
