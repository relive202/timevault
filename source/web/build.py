import base64, hashlib, json, os
D = os.path.dirname(os.path.abspath(__file__)); R = os.path.dirname(D)
rd = lambda p: open(os.path.join(D, p), encoding='utf-8').read()
rr = lambda p: open(os.path.join(R, p), encoding='utf-8').read()
h256 = lambda s: "'sha256-" + base64.b64encode(hashlib.sha256(s.encode('utf-8')).digest()).decode() + "'"

core = rd('core.js').replace("'__TT_BYTECODE__'", "'" + rr('tt_bytecode.txt').strip() + "'").replace("'__GT_BYTECODE__'", "'" + rr('gt_bytecode.txt').strip() + "'")
assert '__TT_BYTECODE__' not in core and '__GT_BYTECODE__' not in core
app = '\n'.join(rd(name) for name in ('goals.js', 'i18n_ar.js', 'app.js'))
tests = rd('tests.js')
runner = rd('runner.js').replace('__MOCK_BYTECODE__', rr('mock_bytecode.txt').strip()).replace('__FAKE_BYTECODE__', rd('fake_bytecode.txt').strip())
for script in (core, app, tests, runner): assert '</script' not in script.lower()
app_csp = ("default-src 'none'; script-src " + h256(app) +
           "; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'")
index = rd('index.template.html').replace('{{CSP}}', app_csp).replace('{{CSS}}',rd('style.css')).replace('{{APP}}',app)

test_csp = ("default-src 'none'; script-src " + ' '.join(h256(x) for x in (core, tests, runner)) +
            " https://cdn.jsdelivr.net/npm/ethers@6.13.4/dist/ethers.umd.min.js https://cdn.jsdelivr.net/npm/ganache@7.9.2/dist/web/ganache.min.js 'wasm-unsafe-eval' 'unsafe-eval'" +
            "; style-src 'unsafe-inline'; connect-src 'none'; worker-src blob:; base-uri 'none'; form-action 'none'; object-src 'none'")
tpage = rd('tests.template.html')
for k, v in {'{{CSP}}': test_csp, '{{CORE}}': core, '{{TESTS}}': tests, '{{RUNNER}}': runner}.items():
    assert k in tpage, k; tpage = tpage.replace(k, v)

out = os.path.join(D, 'dist'); os.makedirs(out, exist_ok=True)
open(os.path.join(out, 'index.html'), 'w', encoding='utf-8').write(index)
open(os.path.join(out, 'tests.html'), 'w', encoding='utf-8').write(tpage)
json.dump({'name': 'TimeVault', 'short_name': 'TimeVault', 'description': 'Track savings goals and countdowns.', 'start_url': './', 'scope': './',
           'display': 'standalone', 'background_color': '#f6f6fb', 'theme_color': '#f6f6fb',
           'icons': [{'src': 'icon-192.png', 'sizes': '192x192', 'type': 'image/png'}, {'src': 'icon-512.png', 'sizes': '512x512', 'type': 'image/png'},
                     {'src': 'icon-512-maskable.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'}]},
          open(os.path.join(out, 'manifest.webmanifest'), 'w'), indent=2)

# icons
from PIL import Image, ImageDraw
def icon(size, maskable=False):
    s = 4; S = size * s; im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    pad = 0 if maskable else int(S * 0.06); r = 0 if maskable else int(S * 0.22)
    g = Image.new('RGBA', (S, S)); gd = ImageDraw.Draw(g)
    for i in range(2 * S):  # diagonal gradient #8B6CFF -> #3F7BFF
        k = i / (2 * S); gd.line([(i, 0), (0, i)], fill=(int(139 + (63 - 139) * k), int(108 + (123 - 108) * k), 255, 255), width=2)
    m = Image.new('L', (S, S), 0); ImageDraw.Draw(m).rounded_rectangle([pad, pad, S - pad, S - pad], radius=r, fill=255)
    im.paste(g, (0, 0), m)
    c = S / 2; R = S * (0.25 if maskable else 0.29); w = int(S * 0.065)
    d.ellipse([c - R, c - R, c + R, c + R], outline=(255, 255, 255, 255), width=w)
    k = S * 0.068; d.ellipse([c - k, c - k * 1.6, c + k, c + k * 0.4], fill=(255, 255, 255, 255))
    d.rounded_rectangle([c - k * 0.45, c - k * 0.4, c + k * 0.45, c + k * 1.9], radius=int(k * 0.4), fill=(255, 255, 255, 255))
    return im.resize((size, size), Image.LANCZOS)
for sz in (180, 192, 512): icon(sz).save(os.path.join(out, 'icon-%d.png' % sz))
icon(512, True).save(os.path.join(out, 'icon-512-maskable.png'))

# ---- Android app version: identical page, but libraries are bundled inside the app (no code loaded from the internet)
aout = os.path.join(D, 'dist-android'); os.makedirs(aout, exist_ok=True)
aindex = index.replace('<link rel="manifest" href="manifest.webmanifest">', '')
open(os.path.join(aout, 'index.html'), 'w', encoding='utf-8').write(aindex)
open(os.path.join(aout, 'libs.txt'), 'w').close()

fp = lambda s: h256(s).strip("'")
open(os.path.join(out, 'FINGERPRINTS.txt'), 'w').write(
    'TimeVault build fingerprints\n\nLegacy safety core: %s\nApp screens: %s\nTest page core: %s\n\nGoalTimelock code: 0x9ea0a457432e78e589fdb1dffa3bd2c2e67b2fec599fb539b9de8b81b27e9bca\nTokenTimelock code: 0x29b075c113591090dc177f4c04c75fa4d97f33dcb4b479e05fc78c7138b43d07\n' % (fp(core), fp(app), fp(core)))
print('built', len(index), len(tpage), fp(core), fp(app))
