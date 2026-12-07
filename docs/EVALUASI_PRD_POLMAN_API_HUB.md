---
judul: Laporan Evaluasi PRD & SDD POLMAN API HUB v1.0
versi: 1.0
tanggal: 7 Desember 2026
status: Final untuk dibahas di rapat validasi
dokumen_dievaluasi: PRD_SDD_POLMAN_API_HUB.docx (versi 1.0, 7 Desember 2026)
---

# Laporan Evaluasi PRD & SDD POLMAN API HUB

## Kontrol Dokumen

| Atribut | Keterangan |
|---|---|
| Dokumen yang dievaluasi | PRD & SDD – POLMAN API HUB, versi 1.0, 7 Desember 2026 (18 bab, 30 tabel) |
| Jenis evaluasi | Telaah dokumen (desk review): kelengkapan, konsistensi internal, kelayakan teknis, kesiapan eksekusi |
| Pembaca sasaran | Pimpinan, Unit TI, calon Data Owner, tim teknis pelaksana |
| Dokumen pendamping | Rencana Pengembangan POLMAN API HUB (RENCANA_PENGEMBANGAN_POLMAN_API_HUB) |
| Batasan | Evaluasi tidak memverifikasi kondisi sistem sumber, jaringan, atau anggaran Polman. Hal yang belum diketahui ditandai `[ASUMSI]` atau dijadikan pertanyaan terbuka. |

## 1. Ringkasan Eksekutif

PRD & SDD POLMAN API HUB v1.0 adalah draf yang kuat di sisi tata kelola dan keamanan. Dokumen ini sudah menetapkan prinsip yang tepat: least privilege, deny-by-default, field allowlist, pemisahan control plane dan data plane, larangan akses database langsung, serta rujukan standar yang benar (OAuth 2.0 Security BCP RFC 9700, Problem Details RFC 9457, OWASP API Security, UU PDP No. 27/2022). Dokumen juga jujur menandai hal yang belum diketahui sebagai TBD.

Namun dokumen belum siap dijadikan baseline pelaksanaan. Ada lima temuan kritis:

1. **Data plane masih melewati control plane.** Alur runtime (§9.4) meneruskan setiap request API dari gateway ke aplikasi NestJS yang juga menjalankan portal. Jika portal bermasalah, seluruh API data ikut berhenti. Ini bertentangan dengan prinsip pemisahan di §2.1.
2. **Pilihan gateway mengandalkan fitur berbayar.** Validasi token OIDC berbasis JWKS di Kong (plugin `openid-connect`) hanya tersedia di Kong Enterprise. PRD tidak membahas edisi dan lisensi, padahal keputusan ini mengubah arsitektur.
3. **Otorisasi tingkat baris tidak dirancang.** PRD mengatur field yang boleh dilihat, tetapi tidak mengatur record mana yang boleh dilihat. Dashboard prodi TRIN dapat menarik data mahasiswa prodi lain bila scope-nya sama.
4. **MVP tidak terdefinisi.** 17 dari 22 kebutuhan fungsional berprioritas Must, dan roadmap disusun per lapisan teknis. Akibatnya nilai pertama bagi pengguna baru muncul sekitar bulan ke-5 sampai ke-6.
5. **Prasyarat tata kelola belum menjadi gerbang proyek.** Penetapan Data Owner, skema klasifikasi data, dasar pemrosesan data pribadi, dan perjanjian penggunaan data adalah jalur kritis. PRD menempatkannya sebagai TBD tanpa tenggat dan tanpa pemilik keputusan yang mengikat.

**Rekomendasi:** lanjutkan proyek, tetapi terbitkan PRD v1.1 yang menutup kelima temuan kritis dan delapan temuan tinggi sebelum Gate 0 (akhir fase Discovery). Rencana Pengembangan pendamping sudah menyusun urutan kerja untuk itu.

**Skor kematangan keseluruhan: 2,9 dari 5** (memadai sebagai draf, belum siap sebagai baseline).

## 2. Metode Evaluasi

Setiap bab PRD ditelaah terhadap empat pertanyaan:

1. **Kelengkapan.** Apakah bab memuat informasi yang dibutuhkan tim untuk membangun dan menguji?
2. **Konsistensi.** Apakah isi bab selaras dengan bab lain (state, ERD, matriks permission, roadmap)?
3. **Kelayakan.** Apakah rancangan dapat dibangun dan dioperasikan oleh tim 4–6 orang dengan perangkat lunak open source?
4. **Keterlacakan.** Apakah kebutuhan dapat ditelusuri ke use case, kriteria penerimaan, dan pengujian?

Klaim teknis tentang produk pihak ketiga diperiksa terhadap dokumentasi resmi produk (Kong, Apache APISIX) pada Desember 2026.

### 2.1 Skala skor

| Skor | Makna |
|---|---|
| 1 | Belum ada atau tidak dapat dipakai |
| 2 | Ada, tetapi kurang lengkap atau tidak konsisten sehingga berisiko salah bangun |
| 3 | Memadai untuk draf; perlu dilengkapi sebelum baseline |
| 4 | Baik; siap dieksekusi dengan revisi kecil |
| 5 | Siap dijadikan baseline |

### 2.2 Tingkat keparahan temuan

| Tingkat | Makna |
|---|---|
| Kritis | Harus diselesaikan sebelum Gate 0. Jika dibiarkan, arsitektur atau rencana harus dibongkar di tengah jalan. |
| Tinggi | Harus diselesaikan sebelum desain detail modul terkait dimulai. |
| Sedang | Diselesaikan dalam PRD v1.1 atau dalam sprint perancangan modul terkait. |
| Rendah | Perbaikan mutu dokumen. |

## 3. Scorecard Kematangan

| No | Area | Bab PRD | Skor | Alasan utama |
|---|---|---|---|---|
| 1 | Visi, masalah, tujuan | 1–2 | 3 | Tujuan jelas. Masalah belum diukur: tidak ada data jumlah integrasi point-to-point atau koneksi database langsung saat ini. |
| 2 | Ruang lingkup dan prioritas | 3, 5 | 2 | In/out-of-scope baik. Prioritas tidak membedakan: 17 dari 22 FR berstatus Must. MVP tidak didefinisikan. |
| 3 | Stakeholder dan use case | 4 | 3 | Persona lengkap. Use case belum punya alur alternatif, prasyarat, dan hasil akhir. |
| 4 | Kebutuhan fungsional | 5 | 3 | Cakupan luas. Rumusan FR belum dapat diuji dan belum tertaut ke use case. |
| 5 | Kebutuhan nonfungsional | 6 | 3 | Kategori lengkap. Belum ada target revocation, waktu approval, dan performa portal. |
| 6 | Model otorisasi | 7 | 3 | RBAC, scope, dan field entitlement baik. Otorisasi tingkat baris dan akses atas nama pengguna belum ada. |
| 7 | Arsitektur teknis | 9 | 2 | Data plane bergantung pada control plane. Edisi gateway tidak dibahas. Stack terlalu berat untuk trafik awal. |
| 8 | Model data | 10 | 3 | Struktur dasar benar. Grant tidak tertaut ke permohonan, approval multi-owner tidak tergambar, beberapa entitas hilang. |
| 9 | Spesifikasi API | 11 | 4 | Standar umum, error, dan versioning baik. Perlu cursor pagination dan kepastian format error. |
| 10 | Keamanan dan privasi | 12 | 4 | Kontrol lengkap dan sesuai praktik terbaik. Perlu target revocation dan rancangan audit tahan ubah. |
| 11 | Analytics dan observability | 13 | 3 | Metrik dan dashboard lengkap. Pipeline terlalu kompleks untuk fase awal. |
| 12 | Deployment dan operasi | 14 | 3 | Zona jaringan dan environment jelas. Model operasi (on-call, dukungan) belum ada. |
| 13 | Pengujian dan penerimaan | 15 | 3 | Jenis uji lengkap. Kriteria penerimaan belum berformat Given/When/Then dan belum tertaut ke FR. |
| 14 | Roadmap dan sumber daya | 16 | 2 | Urutan fase per lapisan teknis. Tidak ada estimasi effort, ukuran tim, biaya, atau tanggal. |
| 15 | Tata kelola dan kepatuhan | 7.4, 17 | 2 | Prinsip benar. Keputusan kunci masih TBD tanpa tenggat dan tanpa instrumen kebijakan. |
| | **Rata-rata** | | **2,9** | |

## 4. Kekuatan Dokumen

Hal berikut sebaiknya dipertahankan di versi berikutnya:

- **Tata kelola di depan.** Persetujuan Data Owner, tujuan pemrosesan, masa berlaku akses, dan re-approval saat scope berubah sudah dirancang sejak awal (§8.3).
- **Least privilege berlapis.** RBAC untuk portal, scope OAuth untuk kapabilitas API, dan field entitlement untuk atribut data dipisahkan dengan benar (§7.1).
- **Keamanan sesuai praktik terbaik.** Token singkat, secret tampil sekali, asymmetric signing key, tidak ada secret di frontend, dan larangan mencatat payload sensitif ke log (§12).
- **Kontrak API baku.** OpenAPI 3.x, versioning di path, Problem Details, correlation ID, dan tabel perilaku konsumen per kode HTTP (§11).
- **Analytics tidak menghambat request.** Event dikirim asynchronous sehingga gangguan pipeline tidak menghentikan API (§13.1).
- **Pilot yang hati-hati.** Pilot memakai data publikasi dan profil dosen terbatas, bukan data keuangan atau data pribadi sensitif (§16.1).
- **Kejujuran asumsi.** Endpoint ditulis sebagai rancangan, bukan klaim ketersediaan. Hostname, SLA, dan retensi ditandai TBD.

## 5. Temuan Kritis

| ID | Bagian PRD | Temuan | Dampak | Rekomendasi |
|---|---|---|---|---|
| EV-K1 | §2.1, §9.1, §9.4 langkah 4–5 | Gateway meneruskan request data ke "upstream API Hub", yaitu aplikasi NestJS yang juga menjalankan portal, approval, dan administrasi. Data plane bergantung pada control plane. | Satu titik kegagalan: deploy portal, lonjakan beban admin, atau bug di modul approval dapat menghentikan seluruh API data. Skala dan siklus rilis keduanya terikat. | Pisahkan menjadi dua deployable: **Portal & Management API** (control plane) dan **Data Service** (adapter, validasi grant, filter baris dan field). Kode boleh berada di satu monorepo dan berbagi pustaka, tetapi proses, skala, dan rilisnya terpisah. Data Service membaca kebijakan dari cache yang disinkronkan, sehingga tetap melayani walau portal mati. |
| EV-K2 | §9.2, TBD-07 | PRD mengandalkan Kong untuk validasi OIDC/JWT, scope policy, dan rate limit, tanpa menetapkan edisi. Plugin `openid-connect` (validasi token via discovery dan JWKS) hanya ada di Kong Enterprise. Plugin `jwt` di Kong open source memerlukan consumer dan public key yang didaftarkan statis, tanpa rotasi kunci otomatis dari JWKS. | Tanpa lisensi, sebagian arsitektur §9 tidak dapat dibangun seperti tertulis. Rotasi signing key Keycloak dapat memutus seluruh API bila public key di gateway tidak ikut diperbarui. | Jadikan pemilihan gateway keputusan Gate 0 melalui ADR-001 dan proof of concept. Kandidat: (a) Apache APISIX (open source, punya plugin `openid-connect` dengan `bearer_only`, `use_jwks`, `required_scopes`, dan `limit-count` berbasis Redis); (b) Kong open source dengan plugin `jwt` dan sinkronisasi public key otomatis. Apa pun pilihannya, Data Service tetap memvalidasi token dan grant sendiri (pertahanan berlapis). |
| EV-K3 | §7.1, §10.3, §18.1 | Entitlement hanya mengatur field (`field_entitlements`). Tidak ada konsep batas record, misalnya "aplikasi prodi TRIN hanya boleh membaca mahasiswa TRIN" atau "dashboard jurusan hanya melihat dosen jurusannya". | Aplikasi yang sah untuk scope `academic.students.read` dapat menarik seluruh mahasiswa institusi. Ini melanggar prinsip minimisasi data UU PDP dan merupakan risiko kebocoran terbesar sistem. | Tambahkan **data-scope constraint** pada grant: atribut pembatas per resource (misalnya `organization_id IN (...)`, `entry_year >= ...`) yang diterapkan Data Service di sisi server dan tidak dapat ditimpa parameter query. Tambahkan entitas `grant_data_constraints` dan uji negatif wajib. |
| EV-K4 | §5, §15.2, §16 | 17 dari 22 FR berprioritas Must. Acceptance criteria MVP mencakup hampir semua modul. Roadmap tersusun per lapisan (foundation, portal, approval, baru integrasi), sehingga data pertama mengalir ke aplikasi pilot sekitar bulan ke-5 sampai ke-6. | Tidak ada umpan balik pengguna nyata sebelum setengah anggaran waktu terpakai. Risiko besar membangun portal lengkap untuk alur yang ternyata berbeda di lapangan. | Tetapkan ulang prioritas dengan MoSCoW per rilis. Susun roadmap sebagai irisan vertikal: R0 Walking Skeleton (satu endpoint publikasi end-to-end, sekitar bulan ke-3), R1 MVP Pilot (bulan ke-5), R2 General Availability (bulan ke-9), R3 Ekspansi (bulan ke-10 s.d. 12). Rinciannya ada di Rencana Pengembangan. |
| EV-K5 | §7.4, §17.2, §17.3 | Data Owner per domain, skema klasifikasi data, dasar pemrosesan data pribadi, retensi, dan RACI approval masih TBD. Tidak ada tenggat, tidak ada instrumen penetapan (SK/kebijakan), dan tidak ada gerbang yang menahan proyek bila belum selesai. | Approval tidak dapat berjalan tanpa Data Owner yang sah. Tim teknis berisiko menunggu atau, lebih buruk, menetapkan sendiri siapa yang berwenang. | Jadikan paket tata kelola sebagai keluaran wajib Fase 0: SK Direktur tentang Tata Kelola Data dan API, penetapan Data Owner per domain, skema klasifikasi 4 tingkat, DPIA awal untuk domain berisiko, serta API Terms of Use. Gate 0 tidak lulus tanpa SK Data Owner untuk minimal domain pilot. |

## 6. Temuan Tinggi

| ID | Bagian PRD | Temuan | Dampak | Rekomendasi |
|---|---|---|---|---|
| EV-T1 | §8.2 | Status permohonan dan status grant digabung dalam satu tabel. Status `Active`, `Renewal Requested`, dan `Provisioning Failed` muncul sebagai tujuan transisi tetapi tidak didefinisikan. Transisi `Rejected → New Request` mencampur objek lama dan baru. | Pengembang akan menafsirkan sendiri. Bug status dan celah otorisasi (misalnya grant aktif dari permohonan yang sudah ditolak) mudah muncul. | Pisahkan tiga state machine: AccessRequest, AccessGrant, dan Credential. Rancangan perbaikan ada di Bagian 9. |
| EV-T2 | §10.2–10.4 | (1) `access_grants` tidak menyimpan rujukan ke `access_requests`, padahal KPI menuntut 100% grant tertelusur. (2) `approved_by` satu kolom, padahal approval lintas domain melibatkan beberapa Data Owner. (3) Tidak ada katalog field per resource, sehingga `field_set` JSONB bebas isi. (4) Tidak ada pemetaan scope ke endpoint. (5) Tidak ada tabel klasifikasi, versi kebijakan, notifikasi, dan outbox. (6) Semua pengguna disebut `developers`, padahal approver dan admin bukan developer. | Keterlacakan audit tidak dapat dibuktikan. Field entitlement tidak dapat divalidasi terhadap daftar field resmi. | Revisi ERD sesuai Bagian 10 laporan ini. |
| EV-T3 | §8.4, FR-007 | Provisioning menyentuh tiga sistem (PostgreSQL, Keycloak, gateway) tanpa pola konsistensi. Hanya ada status `Provisioning Failed`. | Kegagalan parsial menghasilkan client Keycloak tanpa grant, atau grant tanpa route. Konfigurasi gateway bisa menyimpang dari database tanpa terdeteksi. | Pakai transactional outbox, idempotency key per langkah provisioning, retry dengan backoff, job rekonsiliasi berkala, dan deteksi drift konfigurasi gateway terhadap sumber kebenaran di PostgreSQL. |
| EV-T4 | §12.1, §8.4 | Token berlaku 5 menit. PRD menyebut "pertimbangkan introspection" tetapi tidak menetapkan berapa cepat pencabutan akses harus efektif. | Saat insiden, aplikasi yang dicabut tetap dapat menarik data hingga token kedaluwarsa. Tidak ada angka yang dapat diuji. | Tetapkan SLO revocation, usulan ≤60 detik. Mekanisme: Data Service memeriksa status grant per request dari cache Redis (TTL ≤30 detik) yang juga di-invalidasi melalui event saat revoke atau suspend. |
| EV-T5 | §7, §12.1 | Hanya OAuth 2.0 Client Credentials yang dibahas. Tidak ada pola untuk aplikasi yang bertindak atas nama pengguna, misalnya aplikasi mahasiswa yang menampilkan data milik mahasiswa itu sendiri. | Kebutuhan ini hampir pasti muncul. Tanpa keputusan, tim akan memakai client credentials untuk semua kasus sehingga aplikasi memegang akses ke data semua orang. | Putuskan lewat ADR-006. Usulan: R1 dan R2 hanya server-to-server (eksplisit out-of-scope di PRD). Akses atas nama pengguna (Authorization Code + PKCE atau token exchange, dengan filter "data milik sendiri") dirancang untuk R3. |
| EV-T6 | §9.2, §13.1, §14 | Stack awal memuat gateway, Keycloak, NestJS, PostgreSQL, Redis, ClickHouse, Prometheus, Grafana, OpenTelemetry Collector, Loki atau ELK, secret manager, dan antrean pesan. Trafik yang diasumsikan 10–50 RPS rata-rata. | Beban operasi besar untuk tim 4–6 orang. Waktu habis untuk merawat infrastruktur, bukan membangun fitur. | Terapkan kompleksitas bertahap. R0–R2: PostgreSQL (tabel usage dipartisi per bulan), Prometheus, Grafana, Loki. ClickHouse dan antrean pesan baru ditambahkan bila volume event harian melewati ambang yang disepakati (ADR-004). |
| EV-T7 | §2.3 | KPI hanya teknis (availability, keterlacakan, dokumentasi). Tidak ada KPI adopsi dan manfaat, dan tidak ada baseline kondisi saat ini. | Manfaat proyek tidak dapat dibuktikan ke pimpinan. Tidak ada dasar untuk memutuskan prioritas domain. | Tambahkan KPI adopsi dan manfaat: jumlah aplikasi produksi, waktu dari daftar ke panggilan API pertama, lead time approval, jumlah koneksi database langsung yang dimatikan, dan kepuasan developer. Baseline diukur di Fase 0. |
| EV-T8 | §3.3, §9.5 | Adapter integrasi adalah bagian tersulit, tetapi PRD hanya memberi satu baris per domain. Tidak ada format inventaris sistem sumber, data contract, model kanonik, kamus data, SLA kesegaran data, atau pola sinkronisasi. | Estimasi Fase 4–5 tidak dapat dipercaya. Definisi data yang berbeda antar sistem (misalnya status mahasiswa) akan muncul sebagai bug di dashboard. | Tetapkan template Integration Discovery per sistem sumber dan data contract per resource (field, tipe, definisi bisnis, sumber otoritatif, klasifikasi, kesegaran). Data contract disetujui Data Owner sebelum adapter dibangun. |

## 7. Temuan Sedang

| ID | Bagian PRD | Temuan | Rekomendasi |
|---|---|---|---|
| EV-S1 | §11.1, §12.2 | Pagination berbasis `page`/`page_size` (offset). Lambat untuk dataset besar dan memudahkan ekstraksi massal. | Pakai cursor pagination untuk resource besar, `page_size` maksimum per endpoint, dan kuota jumlah record per hari per grant. |
| EV-S2 | §11.6 | Contoh response memakai identifier yang menyerupai NIM. Identifier alami (NIM, NIP, NIK) mudah dikorelasikan lintas sistem. | Putuskan lewat ADR-008: identifier publik pseudonim per domain, dengan identifier alami hanya sebagai field yang perlu entitlement khusus. |
| EV-S3 | §10.3, §12.5 | `audit_events` adalah tabel biasa. Admin database dapat mengubah atau menghapus jejak. | Audit append-only (tanpa UPDATE/DELETE untuk role aplikasi), rantai hash per entri, dan ekspor berkala ke penyimpanan terpisah. |
| EV-S4 | §8.3 | Tidak ada batas waktu approval, eskalasi saat approver tidak merespons, delegasi saat cuti, atau kanal notifikasi. | Tetapkan SLA approval (usulan 5 hari kerja), pengingat otomatis, eskalasi ke atasan Data Owner, delegasi bertanggal, notifikasi email. |
| EV-S5 | §3.1, §4 | Pengalaman developer minim: tidak ada konsol coba-API, koleksi Postman, contoh kode, changelog, halaman status, atau kanal dukungan. | Masukkan paket developer experience ke R1 (panduan mulai cepat, try-it di sandbox, koleksi Postman) dan R2 (changelog, halaman status). |
| EV-S6 | §15.2 | Kriteria penerimaan berupa daftar kalimat, tidak berformat Given/When/Then, dan tidak tertaut ke FR atau UC. | Susun matriks keterlacakan FR → UC → AC → kasus uji. Tulis AC dalam Given/When/Then. |
| EV-S7 | §1, §9 | Tidak ada catatan alternatif yang dipertimbangkan (Kong vs APISIX/Tyk/KrakenD, NestJS vs alternatif, ClickHouse vs PostgreSQL). | Kelola keputusan arsitektur sebagai ADR bernomor di repositori. Daftar ADR ada di Rencana Pengembangan. |
| EV-S8 | §3.1, FR-015, §14.3 | Sandbox disebut memakai data sintetis, tanpa cara pembuatan dan pemeliharaannya. | Generator data sintetis per resource berdasarkan data contract, dengan distribusi yang realistis dan tanpa salinan data produksi. |
| EV-S9 | §16 | Tidak ada estimasi effort, ukuran tim, kebutuhan server, atau kategori biaya. | Lihat Rencana Pengembangan Bagian 6–7. |
| EV-S10 | §14, §16.2 | Tidak ada model operasi setelah go-live: siapa on-call, jam dukungan, alur tiket, tinjauan SLO berkala. | Tetapkan model dukungan tiga tingkat dan jadwal tinjauan SLO bulanan sebelum GA. |
| EV-S11 | §17, §18.3 | Kebijakan pendukung belum disebut sebagai keluaran: API Terms of Use, SOP approval, kebijakan retensi, prosedur insiden data pribadi. | Masukkan sebagai keluaran tata kelola dengan pemilik dan tenggat. |

## 8. Temuan Rendah

| ID | Bagian PRD | Temuan | Rekomendasi |
|---|---|---|---|
| EV-R1 | Kontrol Dokumen | Versi 1.0 dipakai untuk dokumen berstatus draf. Tidak ada riwayat revisi, tabel pengesahan, atau glosarium. | Pakai 0.x untuk draf, 1.0 untuk versi yang disahkan. Tambahkan riwayat revisi, tabel pengesahan, dan glosarium istilah (grant, scope, entitlement, data plane). |
| EV-R2 | Seluruh dokumen | PRD dan SDD digabung. Pimpinan dan Data Owner harus membaca SQL dan struktur modul; tim teknis harus menyaring isi bisnis. | Pada versi 2.0, pisahkan PRD (bisnis dan kebutuhan) dari SDD (rancangan teknis). |
| EV-R3 | §11 | Header rate limit dan caching tidak ditetapkan. | Tetapkan header `RateLimit-*` dan `Retry-After`, serta `ETag`/`Cache-Control` untuk resource yang dapat di-cache. |
| EV-R4 | §11.1 | Format error "Problem Details (RFC 9457) atau standar institusi" membuka dua kemungkinan. | Tetapkan RFC 9457 dengan field tambahan `code` dan `request_id`, seperti contoh di §11.7. |
| EV-R5 | §7.2 | Notasi matriks permission ambigu: `Limited`, `Ops***`, `Request`, `Status`. | Pakai notasi baku C/R/U/D/A (approve) dan definisikan setiap catatan kaki. |

## 9. Analisis Konsistensi: State Machine

Tabel §8.2 memakai satu daftar status untuk tiga objek berbeda. Rancangan perbaikan memisahkannya.

### 9.1 AccessRequest (permohonan)

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Submitted: kirim
    Draft --> Cancelled: batal
    Submitted --> UnderReview: admin memeriksa kelengkapan
    UnderReview --> NeedsRevision: diminta revisi
    NeedsRevision --> Submitted: kirim ulang
    NeedsRevision --> Cancelled: batal
    UnderReview --> Approved: semua Data Owner terkait setuju
    UnderReview --> Rejected: salah satu Data Owner menolak
    Approved --> [*]: grant dibuat
    Rejected --> [*]
    Cancelled --> [*]
```

Permohonan yang ditolak bersifat final. Pengajuan ulang membuat permohonan baru yang menautkan permohonan lama (`previous_request_id`).

### 9.2 AccessGrant (hak akses hasil approval)

```mermaid
stateDiagram-v2
    [*] --> PendingProvisioning
    PendingProvisioning --> Active: provisioning sukses
    PendingProvisioning --> ProvisioningFailed: gagal setelah batas retry
    ProvisioningFailed --> PendingProvisioning: retry manual oleh operator
    Active --> Suspended: insiden atau pelanggaran
    Suspended --> Active: dipulihkan dengan alasan
    Active --> Expired: valid_until terlewati
    Active --> Revoked: dicabut
    Suspended --> Revoked: dicabut
    Expired --> [*]
    Revoked --> [*]
```

Perpanjangan akses adalah permohonan baru bertipe `renewal` yang merujuk grant lama, bukan status grant.

### 9.3 Credential (OAuth client per aplikasi per environment)

```mermaid
stateDiagram-v2
    [*] --> Active: diterbitkan, secret tampil sekali
    Active --> Rotating: rotasi dimulai, secret lama dan baru berlaku
    Rotating --> Active: secret lama dicabut setelah verifikasi atau batas waktu
    Active --> Disabled: suspend, token baru ditolak
    Disabled --> Active: dipulihkan
    Active --> Revoked
    Disabled --> Revoked
    Revoked --> [*]
```

## 10. Analisis Konsistensi: Model Data

Perubahan yang diusulkan pada ERD §10:

| No | Perubahan | Alasan |
|---|---|---|
| 1 | Ganti `developers` menjadi `users` dengan atribut jenis pengguna; role portal di tabel `user_roles` bertarget domain atau aplikasi. | Approver, auditor, dan admin bukan developer. Role Data Owner harus terikat ke domain tertentu. |
| 2 | Tambah `access_grants.access_request_id` (FK, NOT NULL). | KPI keterlacakan 100% grant (§2.3). |
| 3 | Hapus `access_grants.approved_by`; approval dibaca dari `approval_steps` (satu baris per Data Owner per domain). `approval_steps.approver_id` menjadi FK ke `users`. | Approval lintas domain memerlukan banyak penyetuju (§8.3). |
| 4 | Tambah `api_resources` dan `api_fields` (nama field, tipe, klasifikasi, deskripsi). `field_entitlements.allowed_fields` divalidasi terhadap `api_fields`. | Field entitlement harus mengacu ke katalog field resmi, bukan teks bebas. |
| 5 | Tambah `endpoint_scopes` (endpoint ↔ scope, N:N). | Gateway dan Data Service perlu tahu scope yang melindungi setiap endpoint. |
| 6 | Tambah `grant_data_constraints` (grant_id, resource, attribute, operator, values). | Otorisasi tingkat baris (EV-K3). |
| 7 | Tambah `data_classifications` (Publik, Internal, Terbatas, Rahasia) dan rujukan dari `api_products` serta `api_fields`. | Klasifikasi menjadi data, bukan teks bebas. |
| 8 | Tambah `policy_versions` (versi kebijakan dan entitlement yang berlaku saat approval). | Keputusan mencatat versi policy (§8.3). |
| 9 | Tambah `outbox_events` dan `provisioning_jobs` (idempotency key, langkah, status, percobaan). | Konsistensi provisioning (EV-T3). |
| 10 | Tambah `notifications` dan `approval_delegations`. | SLA, eskalasi, dan delegasi approval (EV-S4). |
| 11 | `audit_events` ditambah `prev_hash` dan `hash`; role aplikasi hanya diberi hak INSERT. | Audit tahan ubah (EV-S3). |
| 12 | `usage_aggregates` di PostgreSQL menjadi satu-satunya penyimpanan agregat sampai ADR-004 memutuskan ClickHouse. | Menghindari dua sumber angka yang berbeda. |

## 11. Analisis Konsistensi: Matriks Permission

| Masalah di §7.2 | Usulan |
|---|---|
| Kolom "System Integrator" dan "Executive Viewer" ada di §7.1 tetapi tidak ada di matriks §7.2. | Tambahkan kedua kolom. |
| Sel `Limited`, `Status`, `Request`, `Ops***` tidak didefinisikan. | Pakai C/R/U/D/A dan catatan kaki yang menjelaskan batasan. |
| Super Admin bertanda `-` pada Approve, tetapi berhak "incident control" yang dapat mencabut grant. | Pisahkan "approve" dan "suspend/revoke darurat" menjadi dua baris. |
| Data Owner bertanda `Domain R` pada Quota tanpa hak mengusulkan batas. | Data Owner dapat menetapkan batas maksimum kuota untuk domainnya. |

## 12. Daftar Revisi PRD v1.1

| Bab | Revisi | Temuan terkait |
|---|---|---|
| Kontrol Dokumen | Ubah versi ke 0.9 (draf). Tambah riwayat revisi, tabel pengesahan, glosarium. | EV-R1 |
| 1 Ringkasan | Tambah pernyataan masalah dengan data baseline. Ganti "Kong Gateway" dengan "API Gateway open source (ditetapkan melalui ADR-001)". | EV-T7, EV-K2 |
| 2.3 KPI | Tambah KPI adopsi dan manfaat beserta baseline. | EV-T7 |
| 3 Ruang lingkup | Tambah definisi MVP per rilis. Tegaskan akses atas nama pengguna di luar cakupan R1–R2. | EV-K4, EV-T5 |
| 5 Kebutuhan fungsional | Prioritas ulang per rilis. Tambah FR untuk data-scope constraint, SLA dan delegasi approval, rekonsiliasi provisioning, dan developer experience. | EV-K3, EV-K4, EV-S4, EV-S5, EV-T3 |
| 6 Kebutuhan nonfungsional | Tambah SLO revocation ≤60 detik, SLA approval, target performa portal. | EV-T4, EV-S4 |
| 7 Role dan permission | Tambah otorisasi tingkat baris. Perbaiki matriks §7.2. | EV-K3, EV-R5 |
| 7.4 Data Owner | Ganti TBD dengan tenggat dan instrumen penetapan (SK). | EV-K5 |
| 8.2 Status | Pisahkan tiga state machine. | EV-T1 |
| 9 Arsitektur | Pisahkan Data Service dari Portal. Tambah ADR gateway. Sederhanakan stack fase awal. | EV-K1, EV-K2, EV-T6 |
| 9.5 Integrasi | Tambah template Integration Discovery dan data contract. | EV-T8 |
| 10 Model data | Terapkan 12 perubahan di Bagian 10 laporan ini. | EV-T2, EV-S3 |
| 11 Spesifikasi API | Cursor pagination, identifier pseudonim, header rate limit, format error tunggal. | EV-S1, EV-S2, EV-R3, EV-R4 |
| 12 Keamanan | Tambah mekanisme dan SLO revocation, audit tahan ubah. | EV-T4, EV-S3 |
| 13 Analytics | Kompleksitas bertahap dan ambang adopsi ClickHouse. | EV-T6 |
| 14 Deployment | Tambah model operasi dan dukungan. | EV-S10 |
| 15 Pengujian | Matriks keterlacakan, AC Given/When/Then, uji negatif tingkat baris. | EV-S6, EV-K3 |
| 16 Roadmap | Ganti dengan release plan vertikal, estimasi effort, tim, dan biaya. | EV-K4, EV-S9 |
| 17 Risiko & TBD | Setiap TBD diberi tenggat dan gerbang. Tambah risiko tata kelola. | EV-K5, EV-S11 |

## 13. Pertanyaan Terbuka untuk Stakeholder

Pertanyaan berikut perlu dijawab di rapat validasi. Jawabannya mengubah rancangan atau prioritas.

1. Sistem sumber apa yang dipakai untuk akademik, kepegawaian, publikasi, keuangan, dan penelitian? Apakah sudah ada API, atau hanya database?
2. Berapa jumlah aplikasi yang saat ini terhubung langsung ke database sistem sumber? Siapa pemiliknya?
3. Siapa pejabat yang berwenang menetapkan Data Owner, dan apakah penetapan melalui SK Direktur dapat terbit dalam 6 minggu pertama?
4. Apakah Polman sudah punya skema klasifikasi data atau kebijakan pelindungan data pribadi? Siapa pejabat pelindungan data pribadinya?
5. Aplikasi pilot mana yang akan memakai API pertama kali, dan siapa pemilik aplikasinya?
6. Apakah ada kebutuhan aplikasi yang menampilkan data milik pengguna yang login (misalnya mahasiswa melihat datanya sendiri) dalam 12 bulan ke depan?
7. Apakah ada server on-premise yang siap dipakai, atau perlu pengadaan? Apakah pemakaian cloud diizinkan untuk komponen non-sensitif?
8. Apakah akses dari luar jaringan kampus diperlukan pada tahun pertama?
9. Berapa jam dukungan yang diharapkan: jam kerja saja, atau 24×7 untuk API tertentu?
10. Apakah pengembangan akan sepenuhnya oleh tim internal, atau sebagian oleh pihak ketiga?

## 14. Kesimpulan

PRD & SDD v1.0 menyediakan fondasi konsep yang benar dan layak dilanjutkan. Kelemahannya ada pada keputusan yang belum diambil (gateway, otorisasi tingkat baris, tata kelola) dan pada rencana eksekusi yang belum realistis untuk tim berukuran menengah. Dengan menutup temuan kritis dan tinggi dalam PRD v1.1 serta mengikuti Rencana Pengembangan pendamping, proyek dapat memasuki pelaksanaan dengan risiko yang terkendali.
