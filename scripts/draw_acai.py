"""產生阿財的預設造型包（resources/pet/acai.svg、pet.json）與頭像。執行：python scripts/draw_acai.py"""
import json, math, random
random.seed(7)
FUR, DARK, LIGHT, LINE = '#5f3826', '#472819', '#84543a', '#9a6a4e'
BLUE, SHADE, CREAM, BLACK, RED = '#a8d0e6', '#83b2cc', '#f0e6cf', '#24262c', '#cf4128'

def blob(cx, cy, rx, ry, n, fill=FUR, line=LINE, curls=0):
    """捲毛輪廓：一圈小圓弧"""
    p = [(cx + rx * math.cos(2 * math.pi * i / n), cy + ry * math.sin(2 * math.pi * i / n)) for i in range(n)]
    d = f'M{p[0][0]:.1f} {p[0][1]:.1f}'
    for i in range(n):
        a, b = p[i], p[(i + 1) % n]
        r = math.dist(a, b) * .56
        d += f'A{r:.1f} {r:.1f} 0 0 1 {b[0]:.1f} {b[1]:.1f}'
    s = f'<path d="{d}Z" fill="{fill}" stroke="{line}" stroke-width="1.2"/>'
    for _ in range(curls):
        t, k = random.random() * 2 * math.pi, math.sqrt(random.random()) * .78
        x, y, q = cx + rx * k * math.cos(t), cy + ry * k * math.sin(t), random.choice((-1, 1)) * (2.4 + random.random() * 1.6)
        s += f'<path d="M{x-q:.1f} {y:.1f}q{q:.1f} {-abs(q)*1.3:.1f} {q*1.7:.1f} 0q{-q*.3:.1f} {abs(q)*.8:.1f} {-q*.9:.1f} {abs(q)*.3:.1f}" fill="none" stroke="{random.choice((DARK, LIGHT, LIGHT))}" stroke-width="1.3" stroke-linecap="round" opacity=".75"/>'
    return s

def paw(x, fill):
    return f'<ellipse cx="{x}" cy="166" rx="13" ry="6.5" fill="{fill}" stroke="{LINE}" stroke-width="1"/>' + ''.join(f'<path d="M{x+d} 167v4" stroke="{DARK}" stroke-width="1.4" stroke-linecap="round"/>' for d in (2, 7))
def hind(x, fill, c): return blob(x, 128, 17, 19, 12, fill, curls=c) + blob(x - 3, 150, 11, 13, 9, fill, curls=c // 2) + paw(x + 2, fill)
def front(x, fill, blue, c):
    cuff = ''.join(f'<rect x="{x-14.5}" y="{y}" width="29" height="5" rx="1.5" fill="{f}"/>' for y, f in ((128, CREAM), (133, BLACK), (138, CREAM)))
    return blob(x, 152, 11.5, 12, 9, fill, curls=c) + paw(x + 4, fill) + f'<path d="M{x-14} 104Q{x} 96 {x+14} 104L{x+14} 130H{x-14}Z" fill="{blue}"/>' + cuff

eye = lambda x: f'<circle cx="{x}" cy="57" r="7.6" fill="#2a1710"/><circle cx="{x}" cy="57" r="6.2" fill="#8a4a1d"/><circle cx="{x}" cy="57" r="3.7" fill="#140b07"/><circle cx="{x+2.2}" cy="54.6" r="2" fill="#fff"/>'
shut = lambda x: f'<path d="M{x-7} 56q7 6 14 0" fill="none" stroke="#1d0f0a" stroke-width="2.6" stroke-linecap="round"/>'
g = lambda i, s: f'<g id="{i}">{s}</g>'
svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 180">' + ''.join([
    g('legHindFar', hind(76, DARK, 0)), g('legFrontFar', front(149, DARK, SHADE, 0)),
    g('tail', f'<path d="M54 106Q44 100 41 90" stroke="{FUR}" stroke-width="9" fill="none" stroke-linecap="round"/>' + blob(38, 80, 13, 13, 10, curls=6)),
    g('trunk', blob(62, 114, 21, 25, 13, curls=8) + f'<path d="M66 90C86 80 122 78 146 90L148 126C124 144 88 144 68 136Q60 112 66 90Z" fill="{BLUE}" stroke="{SHADE}" stroke-width="1.5"/><path d="M66 90Q60 112 68 136L75 138Q67 113 73 87Z" fill="{CREAM}"/><path d="M92 100q8 14 4 32M112 94q4 10 2 20" stroke="{SHADE}" stroke-width="1.6" fill="none" stroke-linecap="round"/>'),
    g('legHind', hind(60, FUR, 6)), g('legFront', front(130, FUR, BLUE, 5)),
    g('head', f'<path d="M106 84Q114 112 142 113Q170 112 176 86Z" fill="{BLUE}" stroke="{SHADE}" stroke-width="1.5"/><path d="M118 92Q142 108 167 92" stroke="{RED}" stroke-width="9" fill="none"/><path d="M127 93v10M156 94v9" stroke="{BLACK}" stroke-width="3"/>'
      + blob(143, 60, 38, 35, 19, curls=20) + blob(143, 32, 29, 20, 15, curls=16)
      + g('earFar', blob(183, 62, 15, 25, 12, curls=9)) + g('earNear', blob(103, 63, 16, 27, 13, curls=11))
      + blob(147, 77, 20, 14, 13, '#6d432e', LIGHT, 5)
      + g('mouthOpen', '<path d="M138 82Q147 100 157 82Z" fill="#7c2a2a"/><path d="M143 88q5 9 9 0z" fill="#e8848c"/>')
      + f'<path d="M138 82q5 4 9.5 0q5 4 9.500 0" fill="none" stroke="#2a1710" stroke-width="2" stroke-linecap="round"/><ellipse cx="147.500" cy="70" rx="7" ry="5.200" fill="#2c1610"/><ellipse cx="145.500" cy="68" rx="2.300" ry="1.200" fill="#8f6a5c"/>'
      + g('eyesOpen', eye(126) + eye(166)) + g('eyesShut', shut(126) + shut(166)))]) + '</svg>'
open('resources/pet/acai.svg', 'w', encoding='utf8').write(svg)

pivots = dict(legHindFar=[76, 118], legFrontFar=[149, 108], tail=[54, 106], trunk=[62, 128], legHind=[60, 118], legFront=[130, 108], head=[140, 96], earFar=[178, 44], earNear=[109, 44], mouthOpen=[147, 82], eyesOpen=[146, 57], eyesShut=[146, 57], whole=[100, 172])
SIT = dict(trunk=dict(r=-18, y=16), head=dict(x=-14, y=-6), legFront=dict(x=-8, y=-1, sy=1.02), legFrontFar=dict(x=-8, y=-1, sy=1.02), legHind=dict(y=15, sx=1.15, sy=.72), legHindFar=dict(y=15, sx=1.1, sy=.72), tail=dict(y=22, r=-25))
LIE = dict(trunk=dict(y=31), head=dict(x=6, y=36), legFront=dict(y=47, r=-82), legFrontFar=dict(y=43, r=-80), legHind=dict(y=30, sx=1.2, sy=.45), legHindFar=dict(y=30, sx=1.2, sy=.45), tail=dict(y=34, r=-40))
SHUT = dict(eyesOpen=dict(o=0), eyesShut=dict(o=1))
def mix(*ds):
    out = {}
    for d in ds:
        for k, v in d.items(): out[k] = {**out.get(k, {}), **v}
    return out
def anim(ms, base, **tracks):
    """tracks：部位=[(時間0..1, {變化}), …]，與底姿勢合併"""
    a = {'ms': ms, 'pose': base}
    if tracks: a['tracks'] = {k: [[t, {**base.get(k, {}), **v}] for t, v in f] for k, f in tracks.items()}
    return a
swing = lambda a, b, k='r': [(0, {k: a}), (.5, {k: b}), (1, {k: a})]
wag = lambda b=0: swing(b - 24, b + 26)
OPEN = [(0, dict(o=0)), (.2, dict(o=1)), (.45, dict(o=1)), (.6, dict(o=0)), (1, dict(o=0))]
walk = lambda ms, a, h: anim(ms, {}, legFront=swing(-a, a), legFrontFar=swing(a, -a), legHind=swing(a, -a), legHindFar=swing(-a, a), head=[(0, dict(y=0)), (.25, dict(y=-h)), (.5, dict(y=0)), (.75, dict(y=-h)), (1, dict(y=0))], tail=swing(-8, 12), earNear=swing(4, -4), earFar=swing(-4, 4))
actions = dict(
    stand=anim(0, {}), walk=walk(760, 20, 2), trot=walk(420, 32, 5), sit=anim(0, SIT), lie=anim(0, LIE),
    sleep=anim(3600, mix(LIE, SHUT, dict(head=dict(x=10, y=50, r=5))), trunk=swing(1, 1.035, 'sy')),
    wag=anim(360, mix(SIT), tail=wag(-20), head=swing(-2, 2)),
    tilt=anim(0, mix(SIT, dict(head=dict(x=-14, y=-6, r=17), earNear=dict(r=-8)))),
    stretch=anim(1800, {}, trunk=[(0, dict(r=0)), (.3, dict(r=15)), (.7, dict(r=15)), (1, dict(r=0))], head=[(0, dict(y=0)), (.3, dict(x=8, y=22, r=-8)), (.7, dict(x=8, y=22, r=-8)), (1, dict(y=0))], legFront=[(0, dict(r=0)), (.3, dict(r=-55, y=26)), (.7, dict(r=-55, y=26)), (1, dict(r=0))], legFrontFar=[(0, dict(r=0)), (.3, dict(r=-52, y=25)), (.7, dict(r=-52, y=25)), (1, dict(r=0))]),
    scratch=anim(240, mix(SIT, dict(head=dict(x=-20, y=0, r=-14), eyesOpen=dict(o=0), eyesShut=dict(o=1))), legHind=[(0, dict(r=-105, x=14, y=0, sx=1, sy=.95)), (.5, dict(r=-125, x=14, y=0, sx=1, sy=.95)), (1, dict(r=-105, x=14, y=0, sx=1, sy=.95))]),
    yawn=anim(1700, mix(SIT, SHUT), head=[(0, dict(r=0)), (.3, dict(r=-14)), (.6, dict(r=-14)), (1, dict(r=0))], mouthOpen=[(0, dict(o=0)), (.25, dict(o=1, sy=1.5)), (.6, dict(o=1, sy=1.5)), (.8, dict(o=0)), (1, dict(o=0))]),
    bark=anim(620, SIT, head=[(0, dict(r=0)), (.2, dict(r=-10, y=-11)), (.5, dict(r=0)), (1, dict(r=0))], mouthOpen=OPEN, tail=wag(-20)),
    sniff=anim(700, {}, head=[(0, dict(x=12, y=38, r=16)), (.5, dict(x=16, y=42, r=20)), (1, dict(x=12, y=38, r=16))], trunk=swing(5, 6), tail=wag()),
    happy=anim(420, mix(SIT, SHUT), tail=wag(-20), head=swing(-5, 5)),
    paw=anim(900, mix(SIT, dict(mouthOpen=dict(o=1))), legFront=[(0, dict(r=-62, y=-2, sy=.95)), (.5, dict(r=-76, y=-6, sy=.95)), (1, dict(r=-62, y=-2, sy=.95))], tail=wag(-20)),
    look=anim(420, mix(SIT, dict(head=dict(x=-16, y=-8, r=-13))), tail=wag(-20)),
    hang=anim(700, dict(head=dict(y=-4), earNear=dict(r=10), earFar=dict(r=-10)), legFront=swing(-14, 4), legFrontFar=swing(4, -14), legHind=swing(18, 30), legHindFar=swing(30, 18), tail=swing(-60, -45)),
    land=anim(420, {}, whole=[(0, dict(sx=1, sy=1)), (.25, dict(sx=1.12, sy=.82)), (.6, dict(sx=.96, sy=1.06)), (1, dict(sx=1, sy=1))]))
for a in actions.values():
    a['pose'] = mix(dict(eyesShut=dict(o=0), mouthOpen=dict(o=0)), a['pose'])
json.dump(dict(name='阿財', builtin=1, svg='acai.svg', viewBox=[210, 180], pivots=pivots, actions=actions), open('resources/pet/pet.json', 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
# 頭像：同一張向量圖，拿掉閉眼與張嘴，並補成正方形
import re
face = re.sub(r'<g id="(eyesShut|mouthOpen)">.*?</g>', '', svg).replace('viewBox="0 0 210 180"', 'viewBox="0 -15 210 210"')
open('src/renderer/src/pet/avatar.svg', 'w', encoding='utf8').write(face)
