"""Yayin klasorunu hazirlar: python3 build.py <kaynak> <cikti>. Surum, dosyalarin icerigindendir."""
import re,sys,json,hashlib,shutil,pathlib
src,out=map(pathlib.Path,sys.argv[1:3]);out.mkdir(parents=True,exist_ok=True)
here=pathlib.Path(__file__).parent
h=(src/'index.html').read_text('utf8')
head='<link rel="manifest" href="manifest.webmanifest"><link rel="icon" href="simge-48.png"><link rel="apple-touch-icon" href="simge-tel-180.png"><meta name="apple-mobile-web-app-title" content="tongCAD"><meta name="theme-color" content="#191c1f">\n'
if 'rel="manifest"' not in h:h=h.replace('<meta name="viewport"',head+'<meta name="viewport"',1)
# yazi tipleri uygulamanin kendi klasorunden; CSP: sayfa kendi adresi disinda hicbir yere baglanamaz
h,n=re.subn(r'<link rel="stylesheet" href="https://fonts[^>]*>','<link rel="stylesheet" href="fonts.css">',h);assert n==1
csp="default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self' blob:; form-action 'none'; base-uri 'none'"
h=h.replace('<meta charset="utf-8">','<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'">',1);assert csp in h
FONTS=['fonts.css','inter.woff2','inter-ext.woff2','tight.woff2','tight-ext.woff2']
for f in FONTS:shutil.copy(here/f,out/f)
(out/'index.html').write_text(h,'utf8')
for f in('cad.js','libredwg.js','libredwg.wasm'):
    if (src/f).resolve()!=(out/f).resolve():shutil.copy(src/f,out/f)
json.dump({"id":"./","name":"tongCAD","short_name":"tongCAD","lang":"tr","description":"DWG ve DXF açan, çizen ve alan ölçen uygulama","start_url":"./","scope":"./","display":"standalone","background_color":"#191c1f","theme_color":"#191c1f",
 "icons":[{"src":f"simge-{n}.png","sizes":f"{n}x{n}","type":"image/png"} for n in(192,512)]+[{"src":"simge-tel-512.png","sizes":"512x512","type":"image/png","purpose":"maskable"}],
 "file_handlers":[{"action":"./","accept":{"application/acad":[".dwg"],"application/dxf":[".dxf"]}}],"launch_handler":{"client_mode":"focus-existing"}},open(out/'manifest.webmanifest','w',encoding='utf8'),ensure_ascii=False,indent=1)
names=['index.html','cad.js','libredwg.js','libredwg.wasm','manifest.webmanifest','simge-192.png','simge-512.png','simge-48.png','simge-tel-180.png','simge-tel-512.png']+FONTS
v=hashlib.sha256(b''.join((out/n).read_bytes() for n in names)).hexdigest()[:12]
(out/'sw.js').write_text((here/'sw.template.js').read_text('utf8').replace('__V__',v).replace('__FILES__',json.dumps(['./']+names[1:])),'utf8');print(v)
