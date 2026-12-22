# Ozalit

Tarayıcıda çalışan, hızlı ve hafif **DWG / DXF görüntüleyici**. Şartname ve proje eklerindeki çizimleri AutoCAD kurmadan açmak, ölçmek ve yazdırmak için. Adını, projelerin mavi zeminli kopyasından alır.

**Aç:** https://kemal-keles.github.io/ozalit/

- **Dosyanız bilgisayarınızdan çıkmaz.** Çizim tarayıcının içinde çözülür, hiçbir yere yüklenmez.
- **Kurulum yok.** İlk açılıştan sonra internetsiz de çalışır; Chrome ve Edge'de uygulama olarak yüklenebilir.
- **Tek dosyalık sürüm** (`ozalit.html`, yaklaşık 3 MB): https://kemal-keles.github.io/ozalit/ozalit.html adresini farklı kaydedin, çift tıklayıp kullanın. İnternete kapalı ortamlar için uygundur; bu sürümde ağ erişimi tümüyle kapalıdır.

## Neler yapar

| | |
|---|---|
| Dosya | DWG (R13 – 2018 biçimi), DXF (metin ve ikili), DWT, DWS |
| Görünüm | Model ve pafta sekmeleri, görünüm pencereleri, katman aç/kapat, koyu / açık / siyah-beyaz zemin |
| Ölçü | Mesafe ve alan; uç, orta ve merkez noktalarını yakalar |
| Bilgi | Tıklanan nesnenin türü, katmanı, uzunluğu, alanı |
| Yazı | Türkçe karakterler (eski Windows-1254 dosyalar dahil), çizim içinde arama |
| Çıktı | PNG kaydetme, yazdırma / PDF |

### Kısayollar

Tekerlek: yakınlaştır · Sürükle: kaydır · Çift tık veya `F`: sığdır · `M`: mesafe · `A`: alan · `Ctrl+F`: ara · `L`: katmanlar · `B`: zemin · `Ctrl+O`: dosya aç · `Ctrl+P`: yazdır · `Esc`: vazgeç

## Hız

RTX 3070 Ti'lı bir masaüstünde ölçüldü: 74 MB'lık, 400 bin çizgilik (1,4 milyon parça) bir DXF yaklaşık 1,4 saniyede açılıyor, bir kare yaklaşık 1 ms'de çiziliyor. Daha zayıf ofis bilgisayarlarında ölçülmedi.

## Bilinen eksikler

- 3B katı modeller, eklentilere özgü (proxy) nesneler ve PDF altlıkları gösterilmez. Gösterilemeyen türler ekranda yazılır.
- Eklenmiş resimlerin yalnızca çerçevesi ve dosya adı görünür. Ayrı dosyadaki xref çizimleri açılmaz, adları bildirilir.
- Wipeout maskeleri, xref/blok kırpma, çizim sırası ve çizgi kalınlıkları uygulanmaz.
- SHX yazı tipleri yerine Arial kullanılır; yazı genişlikleri AutoCAD'den biraz farklı olabilir.
- DOS döneminden kalma (kod sayfası 857) DXF dosyalarında Türkçe harfler yanlış çıkabilir.
- DWG çözümü [LibreDWG](https://www.gnu.org/software/libredwg/) ile yapılır. Otomatik testler DXF örnekleriyle çalışır; **gerçek DWG dosyalarıyla sistemli bir test henüz yapılmadı.**

Resmî metraj, imalat veya teklif için ölçüleri yetkili çizimden doğrulayın.

## Geliştirme

```
npm install
npm run dev     # http://localhost:5173
npm test
npm run build   # dist/ ve dist/ozalit.html
```

`src/dxf.js` ve `src/dwg.js` dosyayı ortak bir yapıya çevirir, `src/build.js` bunu ekran kartı tamponlarına dönüştürür, `src/renderer.js` WebGL2 ile çizer. Çözme işi ayrı bir iş parçacığında (`src/worker.js`) yapılır. `test/make_samples.py` örnek çizimler üretir (`ezdxf` gerekir).

## Lisans

GPL-3.0-or-later. DWG okuma [libredwg-web](https://github.com/mlightcad/libredwg-web) (LibreDWG, GPL-3.0), dolgu üçgenleme [earcut](https://github.com/mapbox/earcut) (ISC) ile yapılır. DWG ve AutoCAD, Autodesk'in ticari markalarıdır; bu projenin Autodesk ile ilgisi yoktur.

---

**English:** A fast, lightweight DWG/DXF viewer that runs entirely in the browser. Files never leave your computer. WebGL2 renderer, layers, layouts, measuring, search, PNG export and printing. The UI is in Turkish. Works offline as a PWA or as a single HTML file. Licensed under GPL-3.0-or-later.
