# GoodNotes Pro — iPad & Apple Pencil Not Stüdyosu (Sideloadly `.ipa`)

GoodNotes 6 arayüzü ve özellikleriyle tasarlanmış, **iPad + Apple Pencil** uyumlu kapsamlı not alma, PDF işaretleme, eşzamanlı ders ses kaydı ve çalışma kartları (Flashcards) uygulaması.

---

## ✨ Dahil Olan GoodNotes 6 Özellikleri

1. **Kütüphane & Klasör Sistemi:** İç içe klasörler, favoriler, çöp kutusu, tam metin arama, tam yedek alma/geri yükleme.
2. **Özel Kapaklar & 12 Kağıt Şablonu:** Krem (GoodNotes Sarısı), Beyaz ve Koyu kağıt renklerinde; *Cornell Not Sistemi, Günlük Ajanda, Haftalık Planlayıcı, Noktalı, Kareli, Dar/Geniş Çizgili, Yapılacaklar, İki Sütunlu, Müzik Notaları ve İzometrik* şablonlar.
3. **Çoklu Sekme (Multi-Tab) Çubuğu:** Aynı anda birden fazla defter ve PDF'i sekmeler halinde açıp aralarında geçiş yapma.
4. **240Hz Apple Pencil Çizim Motoru & Avuç İçi Reddi:**
   - **Dolma Kalem**, **Tükenmez Kalem** ve **Fırça Kalem** (basınç + hız hassasiyetli)
   - **Mürekkep Arkası Fosforlu Kalem** + Otomatik düz çizgiye hizalama
   - **Akıllı Şekil Tanıma:** Kalemi çizim sonunda yarım saniye basılı tutarak (*Draw & Hold*) veya Şekil Aracıyla çizgi, ok, daire, dikdörtgen ve üçgenleri otomatik düzeltme + içini boyama
   - **Silgi Modları:** Hassas silgi, Çizgi silgisi, Geniş silgi ve *"Sadece Fosforlu Kalemi Sil"* seçeneği
   - **Kement (Lasso):** Yazı ve şekilleri seçip taşıma, boyutlandırma, çoğaltma, rengini değiştirme ve **Çıkartma (Elements)** olarak kaydetme
   - **Parmak Jestleri:** Apple Pencil modunda kalem yazar; tek parmak kaydırır, iki parmak yakınlaştırır, **2 parmak dokunuş Geri Al (Undo)**, **3 parmak dokunuş İleri Al (Redo)** yapar.
5. **Büyüteç Yazım Penceresi (Zoom Window):** Sayfa üzerindeki mavi kutuyu ekranın altında büyüterek rahat el yazısı yazma ve sağ mavi bölgeye ulaşınca otomatik satır ilerletme.
6. **Eşzamanlı Ders Ses Kaydı:** Ses kaydı sırasında yazılan her satır zaman damgasıyla kaydedilir; kaydı dinlerken notlar sesle eşzamanlı aydınlanır ve nota dokununca ses o saniyeye atlar.
7. **PDF İçe & Dışa Aktarma:** Çok sayfalı PDF'leri defter olarak açıp üzerine not alma ve tüm defteri yüksek çözünürlüklü PDF veya PNG olarak dışa aktarma.
8. **Çalışma Kartları (Flashcards):** Aralıklı tekrar (Spaced Repetition) kutu sistemiyle soru-cevap kartları oluşturup çalışma.

---

## 🚀 Adım Adım iPad'e Sideloadly ile Kurulum (`.ipa` Üretimi)

Bilgisayarınıza hiçbir ek program kurmadan GitHub üzerinden ücretsiz `.ipa` dosyasını oluşturabilirsiniz:

### Adım 1: Projeyi GitHub'a Yükleyin
1. [github.com](https://github.com) hesabınıza giriş yapın ve sağ üstten **`+` → `New repository`** seçeneğine tıklayın.
2. Repo adına örneğin `goodnotes-pro` yazın, **Public** seçin (ücretsiz sınırsız macOS derlemesi için) ve **Create repository** butonuna basın.
3. Açılan sayfada **`uploading an existing file`** bağlantısına tıklayın.
4. Bu klasörün (`not alma`) içindeki **tüm dosya ve klasörleri** (özellikle `.github`, `scripts`, `www`, `package.json`, `capacitor.config.json`) tarayıcı ekranına sürükleyip bırakın.
   > **Önemli:** `.github` klasörünün de sürüklendiğinden emin olun (Windows'ta gizli klasör değilse doğrudan görünür).
5. Alttaki **Commit changes** yeşil butonuna tıklayın.

### Adım 2: `.ipa` Dosyasını İndirin
1. GitHub reponuzun üst menüsünden **Actions** sekmesine tıklayın.
2. **"Build Unsigned iPad IPA (Sideloadly)"** işleminin otomatik başladığını göreceksiniz (yaklaşık **3–4 dakika** sürer).
3. İşlem yanında yeşil onay işareti **✅** çıktığında üzerine tıklayın ve sayfanın en altındaki **Artifacts** bölümünden **`GoodNotesPro-Sideloadly-IPA`** dosyasını indirin.
4. İndirdiğiniz `.zip` dosyasının içinden **`GoodNotesPro-Unsigned.ipa`** dosyasını çıkarın.

### Adım 3: Sideloadly ile iPad'e Kurun
1. iPad'inizi kablo ile Windows bilgisayarınıza bağlayın ve **Sideloadly** programını açın.
2. **Apple ID** kutusuna Apple hesabınızı yazın.
3. `GoodNotesPro-Unsigned.ipa` dosyasını Sideloadly penceresindeki IPA kutusuna sürükleyin ve **Start** butonuna basın.
4. Kurulum bittiğinde iPad'inizde:
   - **Ayarlar → Genel → VPN ve Aygıt Yönetimi** bölümünden kendi Apple hesabınıza dokunup **Güven (Trust)** deyin.
   - **Ayarlar → Gizlilik ve Güvenlik → Geliştirici Modu (Developer Mode)** kapalıysa açın.
5. Artık **GoodNotes Pro** iPad'inizde tam ekran ve çevrimdışı kullanıma hazır!
