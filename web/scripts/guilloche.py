"""Draws the site's guilloche artwork (rosette and product seals) into public/landing/art/.

    cd public/landing/art && python3 ../../../scripts/guilloche.py
"""
import math, sys
def curve(fn, n=360):
    pts=[]
    for i in range(n):
        t=i/n*2*math.pi
        r=fn(t)
        pts.append((r*math.cos(t), r*math.sin(t)))
    return "M"+" L".join(f"{x:.1f} {y:.1f}" for x,y in pts)+"Z"
IRIS='''<linearGradient id="iris" gradientUnits="userSpaceOnUse" x1="-460" y1="-460" x2="460" y2="460"><stop offset="0" stop-color="#4f7bff"/><stop offset=".45" stop-color="#8a6bff"/><stop offset=".75" stop-color="#ff3d86"/><stop offset="1" stop-color="#ff6a45"/></linearGradient>'''
def rosette(families, size, anim=True, sw=1.15, stroke="url(#iris)", base=.28):
    defs=[IRIS]; base_l=[]; top_l=[]
    for idx,(fn,copies,step,n) in enumerate(families):
        pid=f"c{idx}"
        defs.append(f'<path id="{pid}" d="{curve(fn,n)}"/>')
        uses="".join(f'<use href="#{pid}" transform="rotate({k*step:.2f})"/>' for k in range(copies))
        base_l.append(uses); top_l.append(f'<g class="f f{idx}">{uses}</g>')
    h=size/2
    if anim:
        style=f'''<style>.b{{opacity:{base}}}.t{{opacity:1}}
@media (prefers-reduced-motion:no-preference){{.t .f{{animation:draw 3.2s cubic-bezier(.16,1,.3,1) both}}.t .f0{{animation-delay:.1s}}.t .f1{{animation-delay:.35s}}.t .f2{{animation-delay:.6s}}.t .f3{{animation-delay:.85s}}}}
@keyframes draw{{from{{clip-path:circle(0 at 50% 50%);opacity:0}}to{{clip-path:circle(71% at 50% 50%);opacity:1}}}}</style>'''
        body=f'<g class="b">{"".join(base_l)}</g><g class="t">{"".join(top_l)}</g>'
    else:
        style=''; body="".join(base_l)
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{-h} {-h} {size} {size}" width="{size}" height="{size}">{style}<defs>{"".join(defs)}</defs><g fill="none" stroke="{stroke}" stroke-width="{sw}">{body}</g></svg>'
S=math.sin; C=math.cos
hero=[
 (lambda t: 385+52*S(8*t), 16, 360/8/16, 640),
 (lambda t: 268+78*S(6*t)+14*S(30*t), 18, 360/6/18, 720),
 (lambda t: 150+88*S(5*t), 14, 360/5/14, 600),
 (lambda t: 58+26*S(8*t), 10, 360/8/10, 360),
]
open('rosette.svg','w').write(rosette(hero, 920))
def seal(f,name): open(name,'w').write(rosette(f,240,anim=False,sw=.55))
seal([(lambda t: 100+12*S(12*t),12,360/12/12,480),(lambda t: 66+26*S(6*t),12,360/6/12,480),(lambda t: 30+12*S(8*t),8,360/8/8,240)],'seal-pass.svg')
seal([(lambda t: 100+12*S(15*t),12,360/15/12,480),(lambda t: 64+28*S(5*t)+5*S(25*t),12,360/5/12,480),(lambda t: 30+12*S(6*t),8,360/6/8,240)],'seal-authenticator.svg')
seal([(lambda t: 100+12*S(10*t),12,360/10/12,480),(lambda t: 66+24*S(9*t)+6*C(18*t),12,360/9/12,480),(lambda t: 30+14*S(4*t),8,360/4/8,240)],'seal-business.svg')
seal([(lambda t: 100+10*S(18*t),12,360/18/12,480),(lambda t: 62+22*S(7*t)+8*S(21*t),12,360/7/12,480),(lambda t: 28+14*S(10*t),8,360/10/8,240)],'seal-mail.svg')
seal([(lambda t: 100+11*S(14*t),12,360/14/12,480),(lambda t: 64+24*S(4*t)+6*S(16*t),12,360/4/12,480),(lambda t: 30+13*S(7*t),8,360/7/8,240)],'seal-drive.svg')

# A tileable guilloche band for section edges.
def band(color, name, h=64, opacity=1):
    W=480; lines=[]
    for k in range(16):
        ph=k*math.pi/8; pts=[]
        for x in range(0,W+1,6):
            y=h/2+(h*0.36)*S(2*math.pi*x/W*2+ph)*C(2*math.pi*x/W+ph/2)
            pts.append(f"{x} {y:.1f}")
        lines.append('<path d="M'+' L'.join(pts)+'"/>')
    open(name,'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {h}" width="{W}" height="{h}" preserveAspectRatio="none"><g fill="none" stroke="{color}" stroke-opacity="{opacity}" stroke-width=".6">{"".join(lines)}</g></svg>')
band('#3d6bff','band-dark.svg',opacity=.55)
band('#0e1a2b','band-light.svg',opacity=.28)

# Microtext: a line that reads as a rule until you look closely.
txt="VAULTSPEC · ENCRYPTED ON YOUR DEVICE · "
for name,col in (('micro-dark.svg','#6d85ad'),('micro-light.svg','#8a97ab')):
    open(name,'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" width="220" height="8"><text x="0" y="6.5" textLength="220" lengthAdjust="spacing" font-family="Helvetica, Arial, sans-serif" font-size="6" fill="{col}">{txt}</text></svg>')

# The iris underline: a few interleaved waves, used as a mask over the iris gradient.
W,H=96,16; waves=[]
for k in range(4):
    ph=k*math.pi/2; pts=[]
    for x in range(0,W+1,2):
        pts.append(f"{x} {H/2+(H*0.34)*S(2*math.pi*x/W*2+ph):.2f}")
    waves.append('<path d="M'+' L'.join(pts)+'"/>')
open('wave.svg','w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" preserveAspectRatio="none"><g fill="none" stroke="#000" stroke-width="1.3">{"".join(waves)}</g></svg>')
