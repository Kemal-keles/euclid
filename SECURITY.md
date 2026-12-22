# Güvenlik

## Açık bildirme

Güvenlik açıklarını lütfen herkese açık Issues sayfasına yazmayın. Bunun yerine [özel bildirim formunu](https://github.com/Kemal-keles/euclid/security/advisories/new) kullanın; yazdıklarınızı yalnızca proje sahibi görür.

Bildirimde şunlar işe yarar: web sitesi mi yerel dosya mı (yerel dosyanın sürümü açılış ekranında yazar), hangi tarayıcı, sorunu yeniden üretme adımları ve varsa **gizli olmayan** örnek bir dosya.

Bu bir gönüllü projesidir, yanıt süresi garanti edilmez.

## Desteklenen sürüm

Düzeltmeler yalnızca [son sürüme](https://github.com/Kemal-keles/euclid/releases/latest) gelir. Yerel `Euclid.html` dosyası kendini güncellemez; yeni sürümü indirip eskisinin yerine koyun.

## Kapsam

Çizim dosyaları güvenilmeyen veri sayılır. Özellikle şunlar açık kabul edilir:

- Açılan bir dosyanın sayfada veya çözücüde kod çalıştırabilmesi
- Çizimin ya da bilgilerinin bilgisayardan dışarı gönderilebilmesi
- Bir dosyanın, programın sonraki açılışlarını etkileyebilmesi
- Yayın sürecine (GitHub Actions, bağımlılıklar) sızma yolu

Bozuk bir dosyanın yalnızca açılmaması ya da "Vazgeç" ile durdurulabilen uzun bir bekleme güvenlik açığı değildir; bunları [Issues](https://github.com/Kemal-keles/euclid/issues) sayfasından bildirebilirsiniz.

## Bilinen durum

DWG okuyan LibreDWG'nin [GHSA-w5cw-g5gp-p6vf](https://github.com/LibreDWG/libredwg/security/advisories/GHSA-w5cw-g5gp-p6vf) hatası, özel hazırlanmış bir DWG 2007 dosyasının çözücüyü dakikalarca meşgul etmesine yol açabilir. Sayfa çalışmaya devam eder, "Vazgeç" işlemi durdurur. Düzeltmeyi içeren bir `libredwg-web` paketi henüz yayınlanmadı.

---

**English:** Please report vulnerabilities through [private vulnerability reporting](https://github.com/Kemal-keles/euclid/security/advisories/new), not public issues. Only the latest release is supported. Drawings are treated as untrusted input: code execution, data leaving the machine, persistence across sessions and supply-chain issues are in scope. A damaged file that merely fails to open, or a long wait that "Cancel" can stop, is not a vulnerability. Known issue: LibreDWG's [GHSA-w5cw-g5gp-p6vf](https://github.com/LibreDWG/libredwg/security/advisories/GHSA-w5cw-g5gp-p6vf) lets a crafted DWG 2007 file keep the decoder busy for minutes; the page stays usable and "Cancel" stops it. No `libredwg-web` package with the fix has been published yet.
