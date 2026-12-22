<div align="center">

<img src="public/icon.svg" width="84" alt="">

# Euclid

**DWG ve DXF çizimlerini tarayıcıda açan hızlı, ücretsiz görüntüleyici**

Kurulum ve hesap gerekmez. Dosyanız bilgisayarınızdan çıkmaz.

[**Siteyi aç**](https://kemal-keles.github.io/euclid/) &nbsp;·&nbsp; [**Bilgisayara indir**](https://github.com/Kemal-keles/euclid/releases/latest/download/Euclid.html) &nbsp;·&nbsp; [Sorun bildir](https://github.com/Kemal-keles/euclid/issues/new/choose) &nbsp;·&nbsp; [English](#english)

[![Derleme ve test](https://github.com/Kemal-keles/euclid/actions/workflows/pages.yml/badge.svg)](https://github.com/Kemal-keles/euclid/actions/workflows/pages.yml)
[![Sürüm](https://img.shields.io/github/v/release/Kemal-keles/euclid?label=s%C3%BCr%C3%BCm&color=f0a63a)](https://github.com/Kemal-keles/euclid/releases/latest)
[![Lisans: GPL-3.0](https://img.shields.io/badge/lisans-GPL--3.0--or--later-39424d)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/ekran-acik.png">
  <img src="docs/ekran-koyu.png" width="960" alt="Euclid'de açık bir kat planı: sağda katman listesi, salonun üzerinde alan ölçümü">
</picture>

</div>

Şartname ve proje eklerindeki çizimleri AutoCAD kurmadan açmak, ölçmek ve yazdırmak için yapıldı. Adını geometrinin kurucusu Öklid'den alır; 1.2 sürümünden başlayarak 1.x serisinin adı **Lemma**'dır. İlk sürümleri *Ozalit* adıyla yayınlandı.

## Kullanım

| | Nasıl | İnternet |
|---|---|---|
| **Web** | [Siteyi](https://kemal-keles.github.io/euclid/) açın, dosyayı pencereye bırakın. | İlk açılışta gerekir, sonra internetsiz de açılır. Tarayıcı verileri silinirse yeniden gerekir. |
| **Yerel** | [`Euclid.html`](https://github.com/Kemal-keles/euclid/releases/latest/download/Euclid.html) dosyasını indirin (yaklaşık 3 MB), çift tıklayın. USB bellekle taşınabilir. | Hiç gerekmez. |
| **Uygulama** | Chrome veya Edge'de sitedeki **Uygulama olarak yükle** düğmesine basın. `.dwg` ve `.dxf` dosyalarını sağ tık → *Birlikte aç* ile de açabilirsiniz. | Yüklerken gerekir, sonrası web ile aynıdır. |

Web sürümü kendini günceller; yenisi, açık Euclid sekmelerini kapatıp siteyi tekrar açınca gelir. Yerel dosya güncellenmez, yenisini indirmeniz gerekir.

## Özellikler

- **Dosya:** DWG (R13 – 2018 biçimi), DXF (metin ve ikili), DWT, DWS
- **Görünüm:** model ve pafta sekmeleri, görünüm pencereleri, katman aç/kapat, koyu / açık / siyah-beyaz zemin
- **Ölçü:** mesafe ve alan; uç, orta ve merkez noktalarını yakalar
- **Nesne bilgisi:** tıklanan nesnenin türü, katmanı, uzunluğu ve alanı
- **Yazı:** Türkçe karakterler (eski Windows-1254 dosyalar dahil) ve çizim içinde arama
- **Klavye:** `Ctrl+Z` ile geri alma, önceki görünüme dönme, paftalar arasında gezinme, sonucu kopyalama; tam liste için `F1`
- **Çıktı:** PNG kaydetme, yazdırma ve PDF
- **Hız:** 74 MB'lık, 400 bin çizgilik bir DXF yaklaşık 1,4 saniyede açılır (RTX 3070 Ti'lı masaüstünde ölçüldü; zayıf ofis bilgisayarlarında ölçülmedi)

<details>
<summary><b>Klavye ve fare kısayolları</b></summary>

| Tuş | İş | Tuş | İş |
|---|---|---|---|
| `Ctrl+Z` | Geri al (ölçü noktası, katman) | Tekerlek, `+` `−` | Yakınlaştır |
| `Ctrl+Y` | Yinele | Sürükle, ok tuşları | Kaydır (`Shift` ile hızlı) |
| `Ctrl+C` | Ölçüyü ya da seçili nesneyi kopyala | Çift tık, `F`, `Home` | Ekrana sığdır |
| `Ctrl+O` | Dosya aç | `Z`, `Shift+Z` | Önceki, sonraki görünüm |
| `Ctrl+F`, `F3` | Yazı ara, sonraki sonuç | `PgUp`, `PgDn` | Önceki, sonraki pafta |
| `Ctrl+S` | PNG olarak kaydet | `L` | Katmanlar |
| `Ctrl+P` | Yazdır | `H` | Seçili nesnenin katmanını gizle |
| `M`, `A` | Mesafe, alan ölç | `Y` | Yalnız o katmanı göster |
| `Enter` | Ölçüyü bitir | `T` | Bütün katmanları aç |
| `Backspace` | Son ölçü noktasını sil | `B` | Zemin |
| `Esc` | Vazgeç | `F1`, `?` | Kısayol listesi |

</details>

## Gizlilik ve güvenlik

- Çizim yalnızca tarayıcının içinde çözülür, hiçbir yere yüklenmez. Hesap, çerez, reklam ve kullanım takibi yoktur.
- Dosyayı çözen bölüm ayrı bir iş parçacığında çalışır. Ağ işlevleri baştan kapatılır, tarayıcının güvenlik ilkesi (CSP) de başka bir siteye bağlanmasını engeller. Her dosyadan sonra tümüyle kapatılıp yenilenir.
- Yerel dosyada ağ erişimi bütün program için kapalıdır.
- Bağımlılıklar ve derleme adımları sürüm ve özet değeriyle sabitlenmiştir.

Güvenlik açığı bildirmek için [SECURITY.md](SECURITY.md) dosyasına bakın.

## Bilinen sınırlar

> [!IMPORTANT]
> DWG okuma şimdiye kadar tek bir gerçek projeyle (DWG 2018) denendi; eski sürümler henüz gerçek dosyayla sınanmadı. Resmî metraj, imalat veya teklif için ölçüleri yetkili çizimden doğrulayın.

- 3B katı modeller, eklentilere özgü (proxy) nesneler ve PDF altlıkları gösterilmez. Gösterilemeyen türler ekranda yazılır.
- Eklenmiş resimlerin yalnızca çerçevesi ve dosya adı görünür. Ayrı dosyadaki xref çizimleri açılmaz, adları bildirilir.
- Wipeout maskeleri, xref/blok kırpma, çizim sırası ve çizgi kalınlıkları uygulanmaz.
- SHX yazı tipleri yerine Arial kullanılır; yazı genişlikleri AutoCAD'den biraz farklı olabilir.
- Milyonlarca nesne üreten ya da aynı yere yüzlerce kat binen çizimlerin fazlası gösterilmez; bu durumda ekranda uyarı çıkar.
- DOS döneminden kalma (kod sayfası 857) DXF dosyalarında Türkçe harfler yanlış çıkabilir.

## Geliştirme

Node.js 22 veya üstü gerekir.

```sh
npm ci --ignore-scripts
npm run dev     # http://localhost:5173
npm test
npm run build   # dist/ ve dist/euclid.html
```

| Dosya | Görevi |
|---|---|
| `src/dxf.js`, `src/dwg.js` | Dosyayı ortak bir yapıya çevirir |
| `src/build.js` | Bu yapıyı ekran kartı tamponlarına dönüştürür |
| `src/renderer.js` | WebGL2 ile çizer |
| `src/worker.js` | Çözme işini ayrı bir iş parçacığında yürütür |
| `test/make_samples.py` | Örnek çizimler üretir (`ezdxf` gerekir) |

Hata bildirimleri ve katkılar için [Issues](https://github.com/Kemal-keles/euclid/issues) sayfasını kullanın. Bu sayfa herkese açıktır; gizli bir projeyi eklemeyin.

## Lisans

[GPL-3.0-or-later](LICENSE). DWG okuma [libredwg-web](https://github.com/mlightcad/libredwg-web) ([LibreDWG](https://www.gnu.org/software/libredwg/), GPL-3.0), dolgu üçgenleme [earcut](https://github.com/mapbox/earcut) (ISC) ile yapılır. DWG ve AutoCAD, Autodesk'in ticari markalarıdır; bu projenin Autodesk ile ilgisi yoktur.

---

## English

**Euclid is a fast, free DWG/DXF viewer that runs entirely in your browser.** Files never leave your computer.

[Open the site](https://kemal-keles.github.io/euclid/) or [download the single-file offline version](https://github.com/Kemal-keles/euclid/releases/latest/download/Euclid.html) (about 3 MB, no installation). It has layers, layouts and viewports, distance and area measuring with snapping, text search, PNG export and printing. The interface is in Turkish. DWG decoding uses LibreDWG and has only been tried with one real project (DWG 2018) so far, so verify critical dimensions against the authoritative drawing. Licensed under GPL-3.0-or-later.
