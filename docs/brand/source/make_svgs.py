# Tokentank icon: hex cell, magenta frame, cyan level, gauge scale on the right.
import math, sys
OUT = sys.argv[1]
BODY, FRAME, LEVEL = '#0B0B10', '#FF2BD6', '#19F3FF'
LEVEL_Y = 35  # top of the liquid (64 grid)
def hexpts(cx, cy, r):
    return ' '.join(f'{cx + r*math.cos(math.radians(a)):.2f},{cy + r*math.sin(math.radians(a)):.2f}' for a in range(-90, 270, 60))
def ticks():
    # right inner wall of the inner hexagon sits at x = 32 + 23*cos(30°) ≈ 51.9
    out = []
    xr = 32 + 23 * math.cos(math.radians(30)) - 1.2
    for i, y in enumerate([23, 28, 33, 38, 43]):
        ln = 8 if i == 2 else 4.5
        col = BODY if y > LEVEL_Y else FRAME
        out.append(f'<rect x="{xr - ln:.2f}" y="{y - 0.7:.2f}" width="{ln}" height="1.4" fill="{col}"/>')
    return ''.join(out)
scan = ''.join(f'<rect x="0" y="{y}" width="64" height="1" fill="{BODY}" opacity=".45"/>' for y in range(LEVEL_Y + 3, 62, 3))
app = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="hx"><polygon points="{hexpts(32, 33, 23)}"/></clipPath></defs>
<polygon points="{hexpts(32, 33, 29)}" fill="{BODY}"/>
<polygon points="{hexpts(32, 33, 27)}" fill="none" stroke="{FRAME}" stroke-width="3.2" stroke-linejoin="miter"/>
<g clip-path="url(#hx)"><rect x="0" y="{LEVEL_Y}" width="64" height="30" fill="{LEVEL}"/>{scan}{ticks()}</g></svg>'''
tray = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><defs><clipPath id="hx"><polygon points="{hexpts(8, 8.3, 5.2)}"/></clipPath></defs>
<polygon points="{hexpts(8, 8.3, 7.2)}" fill="{BODY}" stroke="{FRAME}" stroke-width="1.1"/>
<g clip-path="url(#hx)"><rect x="0" y="8.6" width="16" height="8" fill="{LEVEL}"/></g></svg>'''
# 24 px tray: keep three ticks
def ticks24():
    xr = 12 + 8.6 * math.cos(math.radians(30)) - 0.6
    out = []
    for i, y in enumerate([8.5, 12.4, 16.3]):
        ln = 3.2 if i == 1 else 2
        col = BODY if y > 13 else FRAME
        out.append(f'<rect x="{xr - ln:.2f}" y="{y - 0.6:.2f}" width="{ln}" height="1.2" fill="{col}"/>')
    return ''.join(out)
tray24 = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><clipPath id="hx"><polygon points="{hexpts(12, 12.4, 8.6)}"/></clipPath></defs>
<polygon points="{hexpts(12, 12.4, 10.8)}" fill="{BODY}" stroke="{FRAME}" stroke-width="1.4"/>
<g clip-path="url(#hx)"><rect x="0" y="13" width="24" height="12" fill="{LEVEL}"/>{ticks24()}</g></svg>'''
open(f'{OUT}/icon.svg', 'w').write(app)
open(f'{OUT}/tray-16.svg', 'w').write(tray)
open(f'{OUT}/tray-24.svg', 'w').write(tray24)
