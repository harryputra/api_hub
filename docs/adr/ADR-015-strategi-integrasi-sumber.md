# ADR-015 — Mesin adapter deklaratif dengan strategi integrasi per resource

| | |
| --- | --- |
| **Status** | Diusulkan; keputusan akhir menunggu pilot ([rencana](../poc/ADR-015-rencana-pilot.md)) |
| **Tanggal** | 15 Desember 2026 |
| **Tenggat keputusan** | Sebelum pembangunan adapter Employee R1 (sesudah pilot Fase A) |
| **Pengambil keputusan** | Tech Lead / Solution Architect; ditinjau Security Reviewer |
| **Temuan terkait** | EV-K3, EV-T6; risiko A-03 (akses sumber belum ada) |
| **Kebutuhan terkait** | FR-018, FR-019, FR-023, FR-027, NFR-02, NFR-05 |
| **Rujukan SDD** | §3.4 (ADR-014), §5.1, §5.6, §8.3, §9.4 |

## Konteks

Setiap resource data saat ini dilayani adapter yang ditulis tangan. Resource `publications` (R0)
menghabiskan kira-kira 1.200 baris kode khusus resource: skema kontrak 236, OpenAPI 361, adapter
220, service 131, controller 23, dan uji adapter 254. Rencana R1–R3 menambah 6–8 resource
(Employee, Academic, Finance, Research). Dengan tim lima orang (A-01), biaya per resource sebesar
itu menjadi hambatan utama perluasan domain.

Rencana pengembangan baru yang diajukan Desember 2026 menawarkan pembangkitan API CRUD langsung
dari tabel sumber. Pola itu ditolak (lihat opsi B), tetapi dua gagasannya bernilai: penemuan skema
otomatis dan adapter SQL generik.

Fakta penting yang belum diketahui: sistem sumber apa saja yang ada, siapa pengelolanya (vendor
atau Unit TI), DBMS dan versinya, apakah punya API, dan apakah System Owner bersedia membuat view
integrasi. Karena itu keputusan ini tidak menetapkan satu cara integrasi. Ia menetapkan satu mesin
dengan beberapa strategi, lalu memilih strategi bawaan per kondisi sumber berdasarkan pengukuran
pilot.

## Faktor penentu

1. Tidak ada kebocoran: penegakan grant, field, batas baris, dan pseudonim tidak boleh melemah
   karena resource ditambahkan lewat konfigurasi.
2. Biaya menambah resource turun tajam dibanding adapter tulis tangan.
3. Konsumen tidak terikat ke skema internal sistem sumber.
4. Perubahan skema sumber terdeteksi sebelum konsumen menerima data yang salah.
5. Beban ke basis data transaksi sumber terkendali dan dapat diukur.
6. Dapat menyesuaikan diri dengan sumber apa pun yang ternyata tersedia: REST API, view, tabel,
   atau salinan berkala.

## Opsi yang dipertimbangkan

| Opsi | Ringkasan | Alasan ditolak |
| --- | --- | --- |
| A. Adapter tulis tangan per resource (keadaan sekarang) | Kontrol penuh, tanpa mesin generik | Biaya ±1.200 baris per resource; pola keamanan diulang di setiap adapter sehingga peluang salah berlipat |
| B. API CRUD dibangkitkan dari tabel sumber | Cepat menghasilkan endpoint | Konsumen terikat ke skema internal; data pribadi terbuka secara bawaan (bertentangan dengan NFR-05); beban ke basis data transaksi tak terkendali; makna kode status hilang; operasi tulis melanggar A-06 |
| C. Platform DB-to-API pihak ketiga di depan sumber | Tanpa menulis mesin | Penegakan grant, batas baris, kuota, pseudonim, dan audit tetap harus di Data Service, sehingga platform itu menjadi lapisan ketiga yang harus diamankan dan dirawat; menambah komponen tanpa bukti kebutuhan (EV-T6) |
| **D. Mesin adapter deklaratif dengan strategi per resource** | Diusulkan | – |

## Keputusan

Diusulkan **opsi D**.

### 1. Pembagian tanggung jawab tiga lapis

| Lapis | Dikerjakan oleh | Isi |
| --- | --- | --- |
| Kontrak | Tim + Data Owner | Resource kanonik: nama field dalam bahasa domain, definisi, klasifikasi, atribut batas baris, kesegaran. Disusun bersama aplikasi konsumen pertama, tidak diturunkan dari tabel. |
| Antarmuka sumber | System Owner | REST API yang ada, view integrasi di skema khusus dengan user hanya-SELECT, atau izin salinan berkala. |
| Mesin | Tim | Satu implementasi per strategi yang membaca deskriptor resource. |

### 2. Lima strategi di belakang port adapter yang sama (ADR-014)

| Kode | Strategi | Prasyarat |
| --- | --- | --- |
| S1 | Adapter ditulis tangan | Logika yang tidak muat deskriptor: agregasi lintas sumber, transformasi rumit |
| S2 | HTTP deklaratif | Sumber punya REST API (vendor, sistem nasional) |
| S3 | SQL generik ke view integrasi | System Owner membuat view dan user hanya-SELECT |
| S4 | SQL generik langsung ke tabel | Tidak ada view; pilihan terakhir |
| S5 | Replika: salinan berkala ke PostgreSQL milik data plane, dilayani seperti S3 | Sumber rapuh, lambat, atau menolak beban per request |

S1 tetap ada sebagai jalan keluar. Strategi S2–S5 dibaca dari deskriptor.

### 3. Batas antara yang dinamis dan yang tetap

| Dinamis (deskriptor dan koneksi) | Tetap (kode, tidak dapat diatur) |
| --- | --- |
| Koneksi: jenis, alamat, nama variabel environment untuk kredensial | Verifikasi token dan scope |
| Strategi per resource | Evaluasi grant dan snapshot kebijakan (ADR-003) |
| Relasi atau endpoint sumber, pemetaan field, peta nilai enum | Constraint Guard dan proyeksi field (ADR-013) |
| Filter dan atribut batas yang didukung beserta operatornya | Kueri berparameter; identifier hanya dari deskriptor yang tervalidasi |
| Kunci urut kursor, field pseudonim, batas halaman, timeout | Hanya baca; timeout di sisi server; audit dan redaksi log |

Deskriptor diperlakukan sebagai kode: disimpan di repositori, divalidasi skema zod dan aturan
silang, di-review lewat PR, dan diuji contract test di CI. Kredensial tidak pernah ditulis di
deskriptor; deskriptor hanya memuat nama variabel environment (ADR-005) berawalan `SOURCE_`.
Awalan ini mencegah deskriptor mengirim rahasia lain milik Data Service, misalnya kunci
pseudonim, ke host sumber sebagai sandi. Format dan validasinya ada di paket
`@apihub/source-descriptor`, diperiksa CI dengan `pnpm check:descriptors`.

Selama pilot dan R1, deskriptor dibundel ke image Data Service dan berubah lewat deploy ulang.
Distribusi deskriptor lewat snapshot Redis, sehingga berlaku tanpa deploy, hanya dibangun bila
pilot menunjukkan kebutuhannya.

### 4. Penemuan skema dan deteksi perubahan

Worker (control plane) membaca metadata relasi sumber: kolom, tipe, nullability, dan index. Worker
tidak mengambil sampel nilai data. Hasilnya dipakai untuk:

1. **Deteksi perubahan skema (drift).** Skema sumber dibandingkan setiap hari dengan deskriptor
   yang disetujui. Kolom hilang, tipe berubah, atau index hilang memicu alert.
2. **Draf data contract.** Kolom, tipe, dan nullability mengisi draf Lampiran B Rencana. Definisi
   bisnis, klasifikasi, atribut batas, dan persetujuan tetap diisi manusia.

ERD dan inventaris seluruh basis data tidak termasuk keputusan ini.

### 5. Ketentuan keamanan mesin SQL

1. Nama skema, relasi, dan kolom hanya berasal dari deskriptor, cocok dengan pola identifier
   aman, dan dicocokkan dengan hasil introspeksi saat start. Nilai selalu bind parameter.
2. Tanpa `SELECT *`. Hanya kolom yang dipetakan dan diizinkan proyeksi. Batas `page_size + 1`.
3. Filter dan batas baris hanya untuk field yang terdaftar dengan operator `eq`, `in`, `gte`,
   `lte`. Field pseudonim tidak dapat difilter.
4. Timeout di sisi server per kueri: `statement_timeout` (PostgreSQL), `MAX_EXECUTION_TIME`
   (MySQL). Timeout klien saja tidak menghentikan kueri di server.
5. Kredensial runtime hanya SELECT ke relasi yang dipetakan. Pengguna untuk penemuan skema
   terpisah dari pengguna runtime.
6. Data Service boleh memakai driver basis data hanya untuk koneksi **sumber**, dan hanya di
   paket mesin adapter. Larangan ADR-002 tetap: Data Service tidak memakai `@apihub/db`, tidak
   punya kredensial control plane, dan tidak tersambung ke jaringan `db`. Pemeriksa batas impor
   (`scripts/check-boundaries.mjs`) diperbarui saat mesin SQL masuk.

## Konsekuensi

**Positif**

- Biaya menambah resource dari sumber yang didukung turun menjadi deskriptor dan contract test.
- Pola keamanan ditulis dan diuji sekali di mesin, bukan diulang per adapter.
- Integrasi dapat menyesuaikan diri dengan sumber apa pun yang ternyata tersedia.
- Drift skema terdeteksi lebih awal.

**Negatif**

- Satu bug mesin berdampak ke semua resource yang memakainya. Mitigasi: Constraint Guard tetap
  memeriksa ulang setiap record, suite kebocoran dijalankan untuk setiap strategi dan resource.
- Data Service kini membawa driver basis data dan kredensial ke sistem sumber, sehingga
  permukaan serangannya bertambah.
- S4 menyalin logika bisnis sumber (misalnya arti "aktif") ke deskriptor, sehingga rapuh saat
  sumber berubah.
- S5 menyimpan salinan data pribadi di data plane: perlu klasifikasi, retensi, dan DPIA.
- Dialek SQL menambah matriks uji. Pilot dibatasi PostgreSQL dan MySQL.

## Validasi

Pilot Fase A dengan sumber tiruan, lalu Fase B dengan satu sumber nyata, memakai kriteria K-1
sampai K-8 di [rencana pilot](../poc/ADR-015-rencana-pilot.md). Keamanan (K-1) bersifat gugur.
Hasil pilot menetapkan strategi bawaan per kondisi sumber dan mengubah status ADR ini.

## Ambang peninjauan ulang

- Strategi apa pun gagal K-1 di pilot: strategi itu tidak dipakai.
- Lebih dari 30% resource di R2 memerlukan S1: mesin deklaratif ditinjau ulang.
- Sumber nyata memakai DBMS selain PostgreSQL dan MySQL/MariaDB: dialek ditambah lewat ADR baru.
- Perubahan deskriptor lebih dari sekali per minggu: distribusi lewat snapshot Redis dibangun.

## Rujukan

- `docs/poc/ADR-015-rencana-pilot.md` — rencana dan kriteria pilot
- `docs/integrasi/kuesioner-integration-discovery.md` — kuesioner sistem sumber
- `docs/SDD.md` §3.4 (ADR-014), §5.6 (adapter), §8.3 (perlindungan data)
- `docs/RENCANA_PENGEMBANGAN_POLMAN_API_HUB.md` Lampiran A dan B
