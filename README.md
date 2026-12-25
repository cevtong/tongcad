# tongCAD

© 2026 Ahmet Cevdet Tongarlak. Lisans: GPL-3.0 (`LICENSE`). Hiçbir garanti verilmez.

Tarayıcıda DWG ve DXF açan, çizen, alan ve uzunluk ölçen uygulama: https://cevtong.github.io/tongcad/

Açılan çizimler kullanıcının bilgisayarında kalır, hiçbir yere gönderilmez.

## Üçüncü taraf bileşenler

- `libredwg.js`, `libredwg.wasm`: [LibreDWG](https://github.com/LibreDWG/libredwg), [@mlightcad/libredwg-web](https://github.com/mlightcad/libredwg-web) 0.9.8 derlemesi, GPL-3.0 (`LICENSE`)
- `inter*.woff2`, `tight*.woff2`: Inter ve Inter Tight, SIL Open Font License 1.1

## Yeni sürüm

`kaynak/index.html` içindeki `VER` değiştirilir. `libredwg.js` ve `libredwg.wasm` kök klasörden `kaynak` klasörüne kopyalanır, sonra: `python3 kaynak/build.py kaynak .`
