# SDD — POLMAN API HUB

| | |
| --- | --- |
| **Versi** | 0.9.5 (draf; menjadi 1.0 setelah tinjauan teknis Gate 0) |
| **Tanggal** | 15 Desember 2026 |
| **Status** | Draf untuk tinjauan teknis |
| **Penyusun** | Tim teknis POLMAN API HUB |
| **Peninjau teknis** | Tech Lead / Solution Architect; Security Reviewer `[TBD]` |
| **PRD rujukan** | PRD & SDD POLMAN API HUB v1.0 (7 Des 2026); Laporan Evaluasi PRD v1.0; Rencana Pengembangan v1.0 |
| **Pemilik dokumen** | Tech Lead / Solution Architect |
| **Tinjauan berikutnya** | Setiap gate (Gate 0, R0, R1, R2) dan setiap kali ADR ditambah atau diubah |

**Riwayat revisi**

| Versi | Tanggal | Perubahan |
| --- | --- | --- |
| 0.9.5 | 15 Des 2026 | ADR-015 strategi integrasi sistem sumber (Diusulkan): deskriptor deklaratif per resource dengan strategi S1–S5, diputuskan lewat pilot (`docs/poc/ADR-015-rencana-pilot.md`) sebelum adapter Employee R1 (§3.2, §5.6); kuesioner Integration Discovery (`docs/integrasi/kuesioner-integration-discovery.md`). |
| 0.9.4 | 8 Des 2026 | Perbaikan temuan T-1 PoC ADR-001: paket bersama `packages/jwks` (ADR-010) untuk Data Service dan Management API; set kunci basi diperbarui di latar dan tetap dipakai bila pengambilan gagal, dengan jeda 30 detik juga setelah gagal (§5.1, §7.4, §9.4); label `outcome` `success`/`failure` `apihub_jwks_refresh_total` (§11.1); ambang alert `JwksRefreshFailed` (§11.5); cakupan `packages/jwks` (§12.4). |
| 0.9.3 | 8 Des 2026 | Hasil PoC ADR-001 (`docs/poc/ADR-001-hasil-poc.md`): status ADR-001 di §3, header `WWW-Authenticate` tetap dan urutan `limit-req` setelah autentikasi (§5.4), JWKS *stale-if-error* di Data Service (§5.1), mode kegagalan restart gateway dan kunci bocor (§9.5), risiko RT-13 (§14.2). |
| 0.9.2 | 8 Des 2026 | Penyesuaian dari implementasi control plane R0: `step_type` `bootstrap` (§6), pemisahan tugas pada *resume* (§8.2), body >64 KB dijawab 400 `INVALID_BODY` (§8.3), pesan invalidasi berisi `client_id` polos (ADR-003), cakupan health dan event outbox tak dikenal (§15.3). |
| 0.9.1 | 8 Des 2026 | Penyesuaian dari implementasi R0: kode `CLIENT_DISABLED` (§7.3), urutan API-01 mengikuti kunci urut sumber, kursor AES-256-GCM terikat client (ADR-007, §7.3, §15.3), tumpukan ESM + Vitest + oxlint + pnpm 10 (§15.3), prom-client sementara (§15.3). |
| 0.9 | 8 Des 2026 | SDD pertama yang berdiri sendiri. Menggantikan bagian teknis PRD & SDD v1.0 (§9–§14) dan menerapkan temuan EV-K1–K3, EV-T1–T6, EV-S1–S3, serta EV-R3–R5. Rancangan rinci untuk R0–R1; R2–R3 garis besar. |

**Hubungan dengan dokumen lain.** PRD v1.0 tetap menjadi rujukan kebutuhan sampai PRD v1.1 terbit (Rencana §15, minggu ke-4). Jadwal, tim, dan biaya ada di Rencana Pengembangan. Keputusan yang perlu uraian panjang disimpan sebagai berkas di `docs/adr/`. Bila dokumen ini bertentangan dengan PRD v1.0 §9–§14, dokumen ini yang berlaku.

---

## 1. Pendahuluan

### 1.1 Tujuan dokumen

Dokumen ini menetapkan cara POLMAN API HUB dibangun: komponen, batas tanggung jawab, skema data, kontrak antarmuka, kontrol keamanan, dan cara sistem berperilaku saat ketergantungannya gagal. Pembaca sasaran adalah tim inti (Tech Lead, backend, frontend, DevOps, QA) dan Security Reviewer. Setelah membaca, tim harus dapat memecah epic EP-02 sampai EP-10 menjadi tiket tanpa menebak keputusan arsitektur, dan Security Reviewer harus dapat menilai titik penegakan otorisasi tanpa membaca kode.

### 1.2 Ruang lingkup rancangan

| Tingkat | Cakupan |
| --- | --- |
| Dirancang rinci (R0–R1) | Gateway, Data Service, Management API, Worker, Keycloak, distribusi kebijakan dan revocation, batas baris dan field, adapter Publication dan Employee (profil dosen terbatas), approval multi-owner, provisioning otomatis, audit tahan ubah, metrik dan log, runner dan CI. |
| Dirancang garis besar (R2–R3) | Sandbox data sintetis, kuota per aplikasi/endpoint, access review, SLA dan delegasi approval, domain Academic, Finance, Research, rollup analytics, HA Redis, tracing terdistribusi. |
| Di luar rancangan | Sistem sumber itu sendiri; write API (A-06); akses atas nama pengguna (ADR-006, R3); akses mitra eksternal (PRD TBD-10); data warehouse institusi. |

### 1.3 Kebutuhan sumber

Hanya kebutuhan yang membentuk arsitektur yang dicantumkan. Daftar lengkap dan pemetaannya ada di matriks §15.1.

| ID | Kebutuhan | Konsekuensi terhadap rancangan |
| --- | --- | --- |
| FR-009, FR-019 | Validasi scope, grant aktif, dan field entitlement; response hanya memuat field yang diizinkan | Penegakan akhir di Data Service per request, bukan hanya di gateway. Field divalidasi terhadap katalog resmi `api_fields`. |
| FR-023 (usulan v1.1) | Batas baris per grant, diterapkan server-side | Tabel `grant_data_constraints` dan penegakan dua lapis (ADR-013). |
| FR-007, FR-024 | Credential terbit otomatis setelah approval final; rekonsiliasi provisioning | Transactional outbox, job idempoten, rekonsiliasi berkala (§5.3). |
| FR-008, NFR-13 | Suspend dan revoke; revocation efektif ≤60 detik | Token 5 menit tidak cukup. Snapshot kebijakan di Redis dengan invalidasi (ADR-003). |
| FR-010 | Rate limit dan kuota per aplikasi | Penghitung per client di Data Service; gateway hanya membatasi per IP (ADR-001). |
| FR-013 | Audit seluruh tindakan admin, approval, credential | Audit append-only dengan rantai hash; role database aplikasi hanya INSERT dan SELECT (§8.5). |
| FR-018 | Adapter per domain, konsumen tanpa akses database langsung | Port adapter dengan mode langsung dan mode replika (ADR-014). |
| FR-027 (usulan v1.1) | Cursor pagination, batas ekstraksi | Kursor opak, `page_size` maksimum per endpoint, tanpa total record (ADR-007). |
| NFR-01 | Availability ≥99,5% setelah GA | Jalur data tidak bergantung pada control plane saat runtime (ADR-002); dua replika per layanan. |
| NFR-02 | Overhead gateway + Data Service p95 ≤100 ms (GA) | Tidak ada query database di jalur data; JWKS dan kebijakan di-cache dalam memori. |
| NFR-05 | Minimisasi data, pembatasan tujuan (UU PDP) | Field allowlist, identifier pseudonim (ADR-008), log tanpa payload. |
| NFR-12 | Containerized dan dapat direproduksi | Docker Compose per environment; realm, rute gateway, dashboard, dan alert disimpan sebagai kode. |

### 1.4 Definisi dan singkatan

| Istilah | Arti dalam dokumen ini |
| --- | --- |
| API product | Kelompok endpoint satu domain yang dikelola bersama, misalnya `publication-records`. |
| Resource | Jenis entitas yang dikembalikan endpoint, misalnya `publications`. Punya daftar field resmi dan atribut batas. |
| Scope | Kapabilitas OAuth, format `<domain>.<resource>.<aksi>`, misalnya `publication.records.read`. |
| Grant | Hak akses hasil approval untuk satu aplikasi, satu environment, satu API product: scope, field, batas baris, masa berlaku. |
| Field entitlement | Daftar field resource yang boleh dikembalikan kepada grant. |
| Batas baris | *Data-scope constraint*. Syarat pada atribut record, misalnya `organization_id in [TRIN]`, yang membatasi record yang boleh dilihat grant. |
| Snapshot kebijakan | `ClientPolicy`: kumpulan grant aktif satu OAuth client yang dikompilasi dari PostgreSQL dan disimpan di Redis untuk dibaca Data Service. |
| Control plane | Portal, Management API, Worker: mengelola katalog, aplikasi, approval, credential, kebijakan. |
| Data plane | Gateway dan Data Service: melayani request data dari aplikasi konsumen. |
| Adapter | Modul di Data Service yang menerjemahkan kueri kanonik ke sistem sumber dan menormalisasi hasilnya. |
| Data contract | Kesepakatan per resource antara Data Owner dan tim: field, tipe, definisi, klasifikasi, atribut batas, kesegaran (Rencana Lampiran B). |
| Data Owner | Pejabat yang ditetapkan SK untuk menyetujui akses satu domain data. |
| System Owner | Pengelola teknis sistem sumber. |
| App Owner | Penanggung jawab aplikasi konsumen. |
| Outbox | Tabel event yang ditulis dalam transaksi yang sama dengan perubahan data, lalu diterbitkan proses terpisah. |
| BFF | *Backend for Frontend*: server portal yang memegang sesi dan token, sehingga browser tidak memegang access token. |
| JWKS | Kumpulan kunci publik penanda tangan token yang diterbitkan Keycloak. |
| Problem Details | Format galat JSON standar RFC 9457 (`application/problem+json`). |
| Break-glass | Tindakan darurat oleh admin dengan alasan tertulis, notifikasi, dan tinjauan pasca kejadian. |
| Generation | Nomor urut monoton snapshot kebijakan per client; mencegah snapshot lama menimpa yang baru. |

### 1.5 Kendala yang mengikat

1. **Open source tanpa lisensi berbayar** (Rencana A-02). Fitur yang hanya ada di edisi komersial tidak boleh menjadi syarat arsitektur.
2. **Tim inti lima orang** (A-01). Komponen baru ditambah hanya bila ada bukti kebutuhan (EV-T6).
3. **On-premise di zona institusi.** Cloud hanya untuk komponen non-sensitif dengan persetujuan (PRD §14.1).
4. **Read-only** sampai R2 (A-06). Server-to-server *client credentials* saja sampai R3 (ADR-006).
5. **Standar stack organisasi:** NestJS + Prisma + PostgreSQL; Next.js untuk frontend (pola yang sama dengan sim-pbl).
6. **UU No. 27/2022 tentang Pelindungan Data Pribadi:** minimisasi, pembatasan tujuan, keamanan pemrosesan.
7. **Akses ke sistem sumber belum tersedia** (A-03). R0 berjalan dengan data sintetis dari Mock Source.
8. **Jadwal:** R0 minggu ke-11 (19 Maret 2027), R1 minggu ke-21 (28 Mei 2027).

---

## 2. Ikhtisar Sistem dan Konteks

*Gambar 1 — Diagram konteks (C1)*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','secondaryColor':'#E6F4F1','tertiaryColor':'#F7F7F5','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
flowchart TB
    subgraph manusia["Pengguna portal"]
        DEV["Developer & App Owner<br/><i>mendaftarkan aplikasi,<br/>mengajukan akses</i>"]
        DOW["Data Owner<br/><i>menyetujui akses domain</i>"]
        ADM["Admin & Operator<br/><i>katalog, insiden, operasi</i>"]
        AUD["Auditor & Executive Viewer<br/><i>audit, laporan agregat</i>"]
    end
    APP["Aplikasi konsumen<br/><i>dashboard prodi, aplikasi unit</i>"]
    HUB["<b>POLMAN API HUB</b><br/><i>gateway, Data Service, portal,<br/>approval, provisioning, audit</i>"]
    subgraph luar["Sistem eksternal"]
        SRC["Sistem sumber<br/><i>publikasi, kepegawaian, akademik,<br/>keuangan, penelitian</i>"]
        IDP["Identitas institusi<br/><i>Google, Microsoft, atau LDAP - TBD</i>"]
        SMTP["Server surel institusi"]
    end
    DEV & DOW & ADM & AUD -->|"portal - HTTPS"| HUB
    APP -->|"token + API data<br/>HTTPS, OAuth 2.0"| HUB
    HUB -->|"baca data<br/>REST, view, atau harvest"| SRC
    HUB -->|"broker login<br/>OIDC, SAML, atau LDAP"| IDP
    HUB -->|"notifikasi - SMTP"| SMTP
    classDef sys fill:#1F4E79,color:#FFFFFF,stroke:#0F2742
    classDef ext fill:#F2F4F7,color:#1F2933,stroke:#9AA5B1
    class HUB sys
    class APP,SRC,IDP,SMTP ext
```

| Pihak | Jenis | Interaksi | Protokol | Pemilik |
| --- | --- | --- | --- | --- |
| Developer, App Owner | Aktor | Mendaftarkan aplikasi, mengajukan akses, mengambil credential, melihat usage | HTTPS via browser | Prodi/unit masing-masing |
| Data Owner | Aktor | Menilai dan memutus permohonan domainnya | HTTPS via browser | Ditetapkan SK (Rencana §9) |
| Admin, Operator | Aktor | Katalog, pemeriksaan kelengkapan, kontrol insiden, operasi | HTTPS via browser; CLI darurat | Unit TI |
| Auditor, Executive Viewer | Aktor | Membaca audit, laporan agregat | HTTPS via browser | Unit TI / pimpinan |
| Aplikasi konsumen | Sistem | Meminta token, memanggil API data | HTTPS, OAuth 2.0 client credentials | App Owner |
| Sistem sumber | Sistem eksternal | Menyediakan data domain | REST, view baca, atau harvest (per Integration Discovery) | System Owner per domain `[TBD-01]` |
| Identitas institusi | Sistem eksternal | Identitas pegawai untuk login portal, di-broker oleh Keycloak | OIDC/SAML/LDAP `[TBD]` | Unit TI |
| Server surel | Sistem eksternal | Notifikasi approval dan credential | SMTP | Unit TI |

**Batas tanggung jawab.** API HUB memiliki dan menjadi sumber kebenaran untuk: katalog API, data contract yang disetujui, aplikasi konsumen, permohonan, keputusan approval, grant, metadata credential, kebijakan terkompilasi, audit, dan agregat usage. Data bisnis hanya dipinjam: Data Service meneruskan dan memfilter data dari sistem sumber tanpa menyimpannya. Pengecualian satu-satunya adalah replika mode sinkron (ADR-014) untuk sumber tanpa antarmuka yang layak; replika itu milik data plane, dicatat `data_as_of`-nya, dan retensinya mengikuti data contract. Secret OAuth client disimpan Keycloak; API HUB hanya menyimpan sidik jari (*fingerprint*) secret.

---

## 3. Keputusan Arsitektur dan Trade-off

### 3.1 Gaya arsitektur

**Monolit modular yang dipecah menjadi beberapa deployable menurut bidang (*plane*), dalam satu monorepo.** Data Service melayani data plane. Management API dan Worker melayani control plane. Portal Next.js menjadi antarmuka manusia. Keempatnya berbagi pustaka (kontrak, evaluator kebijakan, logger) tetapi dirilis dan diskalakan terpisah.

Layanan mikro per domain ditolak: tim lima orang, 25–50 aplikasi, dan 10–50 RPS rata-rata tidak membenarkan biaya operasi sistem terdistribusi penuh. Satu proses tunggal (PRD v1.0) juga ditolak karena membuat API data ikut mati saat portal bermasalah (EV-K1). Pemisahan minimal ini adalah pola paling sederhana yang memenuhi NFR-01.

**Ambang peninjauan ulang.** Satu adapter domain dipisah menjadi layanan sendiri bila (a) domain itu harus berada di zona jaringan berbeda, misalnya Finance di zona terbatas, (b) bebannya melebihi 50% kapasitas Data Service, atau (c) siklus rilisnya bentrok dengan domain lain.

### 3.2 Daftar keputusan

| ADR | Keputusan | Status | Tenggat | Uraian |
| --- | --- | --- | --- | --- |
| ADR-001 | Apache APISIX mode standalone sebagai gateway tipis | Diusulkan; PoC lulus 8 Des 2026, menunggu Gate 0 | Minggu ke-6 | §3.3, `docs/adr/ADR-001-api-gateway.md`, `docs/poc/ADR-001-hasil-poc.md` |
| ADR-002 | Data Service, Management API, Worker, Portal sebagai deployable terpisah | Diusulkan | Minggu ke-6 | §3.3, `docs/adr/ADR-002-pemisahan-deployable.md` |
| ADR-003 | Distribusi kebijakan dan revocation lewat snapshot Redis + invalidasi | Diusulkan | Minggu ke-6 | §3.3, `docs/adr/ADR-003-revocation.md` |
| ADR-004 | Agregat usage di PostgreSQL terpartisi; ClickHouse setelah ambang | Diusulkan | Ditinjau tiap gate | §3.4 |
| ADR-005 | Secret management | `[TBD]` bersama keamanan institusi | Minggu ke-10 | §3.5 |
| ADR-006 | Akses atas nama pengguna di luar R1–R2 | Diusulkan | Minggu ke-40 | §3.5 |
| ADR-007 | Kursor untuk resource >10.000 record, offset hanya untuk resource kecil | Diusulkan | Minggu ke-10 | §3.5 |
| ADR-008 | Identifier publik pseudonim per domain | Diusulkan; dipakai sejak Employee R1 | Minggu ke-20 | §3.5 |
| ADR-009 | Docker Compose multi-node untuk R1–R2 | Diusulkan | Minggu ke-12 | §3.5 |
| ADR-010 | Monorepo pnpm dengan batas impor yang ditegakkan lint | Diputuskan 7 Des 2026 | – | §3.4 |
| ADR-011 | Keycloak instance sendiri dengan dua realm | Instance sendiri diputuskan 7 Des 2026; dua realm diusulkan | Minggu ke-6 | §3.3 |
| ADR-012 | Portal Next.js sebagai BFF | Diputuskan 7 Des 2026 | – | §3.4 |
| ADR-013 | Penegakan batas baris dan field dua lapis | Diusulkan | Minggu ke-10 | §3.3 |
| ADR-014 | Port adapter dengan mode langsung dan mode replika | Diusulkan | Minggu ke-10 | §3.4 |
| ADR-015 | Strategi integrasi sumber: deskriptor deklaratif per resource (HTTP, SQL ke view, SQL ke tabel, replika) dengan adapter tulisan tangan sebagai jalan keluar | Diusulkan; pilot berjalan sejak 15 Des 2026 | Sebelum adapter Employee R1 | §5.6, `docs/adr/ADR-015-strategi-integrasi-sumber.md`, `docs/poc/ADR-015-rencana-pilot.md` |

### 3.3 Keputusan berkonsekuensi terbesar

#### ADR-001 — Apache APISIX mode standalone sebagai gateway tipis

**Konteks.** PRD v1.0 memilih Kong tanpa menetapkan edisi. Validasi token OIDC berbasis JWKS di Kong hanya tersedia di edisi Enterprise (EV-K2), padahal proyek wajib open source. Rotasi kunci penanda tangan Keycloak tidak boleh memutus API.

**Keputusan.** Apache APISIX 3.x open source dalam mode standalone berbasis berkas (`config_provider: yaml`): tanpa etcd, tanpa Admin API. Per rute data dipasang plugin `openid-connect` (`bearer_only`, `use_jwks`, `claim_validator.audience`, `required_scopes`), batas laju per IP, `request-id`, dan `prometheus`. Berkas rute dihasilkan dari katalog dan disimpan di repositori. Gateway sengaja dibuat **tipis**: grant, kuota per client, batas baris, dan field ditegakkan Data Service, bukan gateway.

**Alternatif yang ditolak.**

| Alternatif | Kelebihan | Alasan ditolak |
| --- | --- | --- |
| Kong open source + plugin `jwt` | Ekosistem luas | Kunci publik didaftarkan statis per consumer; rotasi JWKS memerlukan sinkronisasi buatan sendiri dan berisiko memutus API. |
| Kong Enterprise | Plugin OIDC lengkap | Biaya lisensi, bertentangan dengan A-02. |
| Tanpa gateway khusus (Nginx/Traefik + Data Service) | Komponen paling sedikit | Tidak ada validasi token dan batas laju di tepi; seluruh beban penolakan jatuh ke Data Service. Tetap menjadi opsi cadangan bila PoC gagal. |

**Konsekuensi.** Positif: tanpa lisensi; kunci baru Keycloak diambil otomatis lewat JWKS; gateway dapat diganti tanpa mengubah logika otorisasi; tidak ada etcd untuk dirawat. Negatif: token divalidasi dua kali (gateway dan Data Service); perubahan rute harus lewat pipeline; request yang melebihi kuota per client tetap sampai ke Data Service; plugin `openid-connect` memerlukan client Keycloak sendiri untuk gateway.

**Ambang peninjauan ulang.** PoC gagal pada salah satu kriteria (rotasi JWKS tanpa putus, validasi audience, scope per rute, overhead gateway p95 ≤20 ms pada 250 RPS): pakai opsi cadangan. Bila satu client nakal mampu mengirim >1.000 RPS, evaluasi batas laju berbasis klaim token di gateway.

#### ADR-002 — Deployable terpisah dalam satu monorepo

**Konteks.** EV-K1: PRD v1.0 meneruskan setiap request data ke aplikasi NestJS yang juga menjalankan portal dan approval. Deploy atau bug portal dapat menghentikan seluruh API data.

**Keputusan.** Empat deployable: **Data Service** (data plane), **Management API** (control plane, REST untuk portal), **Worker** (outbox, provisioning, rekonsiliasi, usage), dan **Portal** (Next.js, R1). Data Service **tidak memiliki koneksi** ke PostgreSQL control plane; ia hanya membaca snapshot kebijakan di Redis (ADR-003).

| Alternatif | Kelebihan | Alasan ditolak |
| --- | --- | --- |
| Satu proses modular (PRD v1.0) | Paling sederhana | Data plane ikut mati bersama control plane; skala dan rilis terikat. |
| Layanan mikro per domain | Isolasi maksimum | Beban operasi tidak sepadan untuk tim lima orang. |

**Konsekuensi.** Positif: deploy, bug, atau lonjakan beban portal tidak menghentikan API data; skala Data Service independen. Negatif: kebijakan harus didistribusikan sehingga konsistensinya eventual (≤60 detik); empat image untuk dibangun dan dipantau; batas impor antarpaket harus dijaga (ADR-010).

**Ambang peninjauan ulang.** Sama dengan §3.1.

#### ADR-003 — Snapshot kebijakan di Redis dengan invalidasi

**Konteks.** NFR-13 menuntut revocation efektif ≤60 detik, sedangkan access token berlaku 5 menit. ADR-002 melarang Data Service membaca PostgreSQL per request.

**Keputusan.** PostgreSQL adalah sumber kebenaran. Setiap perubahan grant atau credential memicu kompilasi `ClientPolicy` per client yang disimpan di Redis dengan `generation` monoton dan diterbitkan lewat dua jalur:

1. **Jalur cepat.** Management API menulis snapshot dan menerbitkan pesan invalidasi segera setelah transaksi commit.
2. **Jalur terjamin.** Event outbox diproses Worker, yang menulis ulang snapshot secara idempoten. Penulisan bersyarat (Lua) menolak snapshot dengan `generation` lebih kecil.

Data Service menyimpan snapshot di cache memori (L1) selama 10 detik (maksimum 30 detik) dan menghapusnya saat menerima pesan invalidasi. Aturan saat penyimpanan kebijakan bermasalah:

| Kondisi | Perilaku Data Service |
| --- | --- |
| Redis tidak terjangkau | Pakai L1 selama umurnya ≤30 detik, lalu 503 `POLICY_UNAVAILABLE` (*fail closed*). |
| Snapshot client tidak ada, `policy:meta` segar | 403 `NO_ACTIVE_GRANT`. |
| `policy:meta` tidak ada atau lebih tua dari 15 menit | 503 `POLICY_UNAVAILABLE`. |

`policy:meta` adalah *heartbeat* yang ditulis setiap 60 detik oleh proses control plane yang sehat (Management API atau Worker) setelah memverifikasi koneksi PostgreSQL. Artinya Data Service tetap melayani hingga 15 menit saat PostgreSQL atau seluruh control plane mati, lalu menolak secara aman (Rencana §2.2). Untuk insiden saat control plane mati, tersedia daftar tolak darurat (`policy:denylist`) yang ditulis lewat CLI break-glass langsung ke Redis.

| Alternatif | Kelebihan | Alasan ditolak |
| --- | --- | --- |
| Hanya token berumur pendek | Tanpa komponen tambahan | 5 menit melampaui SLO 60 detik. |
| Introspection ke Keycloak per request | Status selalu segar | Keycloak menjadi dependensi kritis jalur data; latency dan beban naik. |
| Data Service membaca PostgreSQL per request | Konsisten kuat | Melanggar ADR-002. |
| Grant lengkap di dalam JWT | Tanpa lookup | Revocation tetap menunggu token kedaluwarsa; token membengkak. |

**Konsekuensi.** Positif: revocation tipikal ≤5 detik dan terburuk ≤30 detik selama Redis sehat; data plane tetap berjalan saat control plane mati. Negatif: Redis menjadi dependensi kritis data plane, padahal R0–R1 baru satu node (UT-01); dua jalur tulis harus idempoten; bila jalur cepat gagal dan Worker mati bersamaan, revocation tertunda (dimitigasi alert umur outbox >60 detik dan daftar tolak darurat).

**Ambang peninjauan ulang.** Lebih dari 5.000 client atau snapshot lebih besar dari 256 KB: pecah snapshot per grant.

#### ADR-011 — Keycloak instance sendiri dengan dua realm

**Konteks.** Keycloak dipakai untuk dua populasi berbeda: manusia yang login ke portal dan aplikasi konsumen yang meminta token. Worker membutuhkan service account yang dapat membuat OAuth client. Keputusan 7 Desember 2026: API HUB memakai instance Keycloak sendiri.

**Keputusan.** Satu instance Keycloak dengan dua realm:

- `apihub-portal` untuk manusia: login portal, broker ke identitas institusi `[TBD]`, audience `api-hub-management`.
- `apihub-clients` untuk aplikasi konsumen: client credentials, audience `api-hub-data`.

Worker memakai service account `apihub-provisioner` di realm `apihub-clients` dengan hak minimum untuk mengelola client. Konfigurasi realm disimpan sebagai kode di repositori.

| Alternatif | Kelebihan | Alasan ditolak |
| --- | --- | --- |
| Satu realm untuk semua | Konfigurasi lebih sedikit | Service account provisioning dapat mengubah client portal; token portal berisiko diterima data plane bila audience salah konfigurasi. |
| Realm di SSO institusi | Tanpa server tambahan | Hak admin harus dinegosiasikan dengan pengelola SSO; ditolak 7 Des 2026. |

**Konsekuensi.** Positif: issuer berbeda sehingga token portal otomatis ditolak Data Service; dampak bocornya kredensial provisioner terbatas pada realm konsumen. Negatif: dua realm harus dirawat; tim bertanggung jawab atas HA, backup, dan patch Keycloak.

**Ambang peninjauan ulang.** Bila institusi menyediakan SSO terpusat yang dikelola, realm portal cukup mem-broker ke sana tanpa perubahan aplikasi.

#### ADR-013 — Penegakan batas baris dan field dua lapis

**Konteks.** EV-K3: tanpa batas baris, aplikasi yang sah untuk `academic.students.read` dapat menarik seluruh mahasiswa. Ini risiko kebocoran terbesar sistem (RK-03).

**Keputusan.**

1. **Lapis kueri.** Filter efektif adalah irisan filter yang diminta client dengan batas grant. Adapter menerjemahkan filter efektif ke kueri sumber. Parameter client tidak dapat melonggarkan batas. Irisan kosong menghasilkan 200 dengan data kosong tanpa memanggil sumber. `GET` satu record di luar batas menghasilkan 404, bukan 403, agar keberadaan record tidak bocor.
2. **Lapis verifikasi.** Constraint Guard memeriksa ulang setiap record kanonik sebelum dikirim. Atribut batas wajib ada di model kanonik walaupun tidak dikembalikan ke client. Record yang melanggar dibuang, dicatat sebagai event keamanan, dan menaikkan metrik yang memicu alert.
3. **Proyeksi field.** Field Projector hanya meloloskan field yang di-entitle (dan, bila ada, yang diminta lewat `fields`). Field yang tidak terdaftar di katalog tidak pernah lolos, termasuk field baru dari sumber.

Operator batas yang didukung: `eq`, `in`, `gte`, `lte`. Atribut batas per resource ditetapkan di data contract.

| Alternatif | Kelebihan | Alasan ditolak |
| --- | --- | --- |
| Filter hanya di adapter | Efisien | Satu bug pemetaan langsung menjadi kebocoran. |
| Filter setelah data diambil saja | Sederhana | Boros, membocorkan jumlah lewat pagination, memudahkan ekstraksi. |
| Row-level security PostgreSQL | Kuat | Sumber data bukan milik API HUB. |

**Konsekuensi.** Positif: pertahanan berlapis, setiap pelanggaran terdeteksi. Negatif: atribut batas harus tersedia di data sumber; satu halaman bisa berisi kurang dari `page_size` bila guard membuang record (seharusnya tidak pernah terjadi).

### 3.4 Keputusan pendukung

**ADR-004 — Agregat usage di PostgreSQL.** Metrik operasional di Prometheus. Data Service mengagregasi usage per 10 detik (per aplikasi, endpoint, kelas status) lalu mengirimnya ke Redis Stream; Worker menyimpannya ke tabel per menit di skema `usage` yang dipartisi per bulan, dengan rollup per jam dan per hari. Log akses per request disimpan di Loki, tidak di PostgreSQL. Dengan cara ini volume tetap di bawah ±300 ribu baris per hari. Ditolak: ClickHouse sejak awal (beban operasi, EV-T6) dan TimescaleDB (ekstensi tambahan; dievaluasi bersama ClickHouse di ambang). Konsekuensi: persentil latency dari histogram ember bersifat aproksimasi. Ambang: event >±5 juta per hari atau kueri dashboard >3 detik.

**ADR-010 — Monorepo pnpm.** `apps/` berisi deployable, `packages/` berisi pustaka bersama. `packages/policy` (skema snapshot, kompilator, evaluator murni) dipakai Management API, Worker, dan Data Service. `packages/jwks` (sumber kunci JWKS dengan cache dan *stale-if-error*, §5.1) dipakai Data Service dan Management API. `packages/db` (Prisma) hanya boleh diimpor Management API dan Worker; aturan ini ditegakkan lint dan dicek di CI. Ditolak: mode monorepo Nest CLI (satu `package.json`, tidak cocok untuk Next.js) dan polyrepo (versi pustaka bersama sulit dijaga). Nx atau Turborepo baru dipertimbangkan bila build CI melebihi 10 menit.

**ADR-012 — Portal Next.js sebagai BFF.** Next.js (App Router) login ke realm `apihub-portal` dengan Authorization Code + PKCE sebagai confidential client. Token disimpan di sisi server; browser hanya memegang cookie sesi `HttpOnly`, `Secure`, `SameSite=Lax`. Management API stateless dan hanya menerima Bearer dari BFF. Guard otorisasi dipasang di level layout, bukan per halaman. Ditolak: SPA React + Vite dengan NestJS sebagai BFF (Management API menjadi stateful dan butuh CSRF) dan SPA yang memegang token di browser.

**ADR-014 — Port adapter dua mode.** Semua adapter memenuhi satu antarmuka (§5.6). *Mode langsung* memanggil API atau view sumber per request. *Mode replika* menarik data terjadwal ke basis data *source cache* milik data plane, dan Data Service membaca replika dengan `data_as_of` = sinkron terakhir yang berhasil. Mode dipilih per resource setelah Integration Discovery. Sumber publikasi belum diketahui (7 Des 2026), jadi R0 memakai mode langsung ke Mock Source. Ditolak: hanya mode langsung (gagal untuk sumber tanpa API atau filter) dan hanya mode replika (menyalin data bisnis tanpa perlu). Konsekuensi: replika menambah data bisnis yang disimpan, sehingga perlu klasifikasi, retensi, dan DPIA.

### 3.5 Keputusan dari Rencana yang dipertahankan

| ADR | Keputusan dalam SDD | Alternatif yang ditolak atau ditunda | Catatan |
| --- | --- | --- | --- |
| ADR-005 | Sementara: secret di berkas environment server (izin 600) dan Docker secrets; secret OAuth client hanya di Keycloak. | Menyimpan secret client di PostgreSQL API HUB: ditolak (PRD §12.3). Vault/OpenBao: belum dipilih, menunggu keamanan institusi. | Produk vault ditetapkan bersama keamanan institusi (UT-05). |
| ADR-006 | R1–R2 hanya server-to-server. Aplikasi yang menampilkan data milik pengguna login harus menunggu rancangan R3. | Client credentials untuk data milik pengguna: ditolak karena aplikasi memegang akses ke data semua orang (EV-T5). Authorization Code + PKCE dan *token exchange*: ditunda ke R3. | Ditegaskan di API Terms of Use. |
| ADR-007 | Kursor opak untuk semua resource data plane pada R0–R1 (semua kandidat berpotensi >10.000 record). Offset hanya untuk daftar kecil di Management API. | Offset untuk semua resource: lambat pada data besar dan memudahkan ekstraksi (EV-S1). Ekspor penuh tanpa pagination: bertentangan dengan minimisasi data. | Kursor memuat versi format dan kunci urut terakhir, dienkripsi AES-256-GCM dengan kunci turunan HKDF dari `CURSOR_HMAC_KEY` dan diikat ke client serta operasi; batas grant diterapkan ulang di setiap halaman. |
| ADR-008 | Identifier publik = awalan domain + HMAC-SHA256 kunci domain atas identifier alami, dipotong 20 karakter base32. NIP/NIDN hanya sebagai field berentitlement khusus. | Identifier alami sebagai kunci publik: mudah dikorelasikan lintas sistem (EV-S2). UUID acak per record: butuh tabel pemetaan yang harus disimpan dan direplikasi untuk setiap sumber. | Kunci HMAC tidak dapat dirotasi tanpa mengubah semua identifier; diperlakukan sebagai secret jangka panjang. |
| ADR-009 | Docker Compose; produksi dua node per layanan stateless. Kubernetes dievaluasi setelah GA. | Kubernetes sejak awal: beban operasi tidak sepadan untuk tim lima orang (EV-T6). Satu node tanpa replika: tidak memenuhi NFR-01. | §10.1. |

### 3.6 Tumpukan teknologi

Versi acuan per 7 Desember 2026. Versi persis dikunci di lockfile saat scaffold.

| Lapisan | Pilihan | Alasan | Alternatif yang ditolak |
| --- | --- | --- | --- |
| Runtime | Node.js 24 LTS di image (dev lokal ≥22) | Dukungan LTS sampai April 2028 | Node 22, berakhir April 2027 sebelum R1 |
| Bahasa | TypeScript versi yang dibundel `@nestjs/cli` 12 (~6.0) | Kompatibel dengan dekorator NestJS | – |
| Backend | NestJS 12, adapter Express | Standar organisasi; DI dan modul | Fastify: dipertimbangkan bila uji beban gagal |
| ORM | Prisma ORM 7.10.x | Standar organisasi; versi stabil | Prisma 8 (masih RC per Des 2026), Drizzle, TypeORM |
| Basis data | PostgreSQL 17 | Partisi deklaratif, JSONB, matang | MySQL |
| Cache dan antrean ringan | Valkey 8 (kompatibel protokol Redis, lisensi BSD) | Pub/sub, Stream, Lua dalam satu komponen | RabbitMQ: berlebihan untuk kebutuhan sekarang |
| Identity | Keycloak 26.x | OIDC, client credentials, rotasi secret client (berstatus *supported* sejak 26.8) | Authentik, Ory |
| Gateway | Apache APISIX 3.x (≥3.16) | ADR-001 | Kong |
| Portal | Next.js 16 (App Router) | ADR-012 | React + Vite |
| Validasi token | `jose` 6 | Verifikasi JWT; set kunci dari `packages/jwks` (`createLocalJWKSet` + cache sendiri) | `jsonwebtoken` (tanpa dukungan JWKS bawaan) |
| Validasi input | `zod` 4 | Skema dapat dibagi antara portal dan API | `class-validator` |
| Log dan metrik | `pino` 10 + `nestjs-pino`; `prom-client` 15 | JSON terstruktur dengan redaksi | Winston |
| Resiliensi | `opossum` 10 (circuit breaker) | Matang, sederhana | Implementasi sendiri |
| Observability | Prometheus, Alertmanager, Loki, Grafana Alloy, Grafana | Open source, satu tampilan | ELK: lebih berat |
| CI | GitHub Actions | Repositori di GitHub; template baku organisasi | – |
| Uji beban | k6 | Skrip JavaScript, metrik p95 bawaan | JMeter |

Dalam dokumen ini, "Redis" berarti peran komponen *cache* dan penyimpanan kebijakan; implementasinya Valkey.

---

## 4. Arsitektur Tingkat Tinggi

*Gambar 2 — Diagram kontainer (C2)*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','secondaryColor':'#E6F4F1','tertiaryColor':'#F7F7F5','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
flowchart LR
    APP["Aplikasi konsumen"]
    USR["Pengguna portal"]
    SRC["Sistem sumber"]
    subgraph hub["POLMAN API HUB"]
        subgraph dmz["DMZ"]
            GW["<b>KOM-01 Gateway</b><br/>Apache APISIX<br/><i>TLS, JWT kasar, scope rute,<br/>batas per IP, request ID</i>"]
        end
        subgraph dp["Data plane"]
            DS["<b>KOM-02 Data Service</b><br/>NestJS<br/><i>token, grant, kuota,<br/>batas baris dan field, adapter</i>"]
            SC[("<b>KOM-10 Source cache</b><br/>PostgreSQL<br/><i>replika mode sinkron, opsional</i>")]
        end
        subgraph cp["Control plane"]
            PRT["<b>KOM-05 Portal</b><br/>Next.js BFF"]
            MG["<b>KOM-03 Management API</b><br/>NestJS"]
            WK["<b>KOM-04 Worker</b><br/>NestJS"]
        end
        subgraph shared["Layanan bersama"]
            KC["<b>KOM-06 Keycloak</b><br/><i>realm portal dan realm client</i>"]
            PG[("<b>KOM-07 PostgreSQL</b><br/><i>metadata, grant, audit, usage</i>")]
            RD[("<b>KOM-08 Redis</b><br/><i>snapshot kebijakan, kuota,<br/>stream usage</i>")]
        end
        OBS["<b>KOM-09 Observability</b><br/>Prometheus, Loki, Grafana"]
    end
    APP -->|"1 - client credentials"| KC
    APP -->|"2 - GET /api/v1 + Bearer"| GW
    GW -->|"3 - teruskan"| DS
    DS -->|"4 - kebijakan, kuota, usage"| RD
    DS -->|"5 - kueri dengan batas"| SRC
    DS -.->|"mode replika"| SC
    USR -->|HTTPS| GW
    GW --> PRT
    PRT -->|"OIDC + PKCE"| KC
    PRT -->|"REST + Bearer"| MG
    MG -->|"data + outbox, satu transaksi"| PG
    MG -->|"jalur cepat snapshot"| RD
    WK -->|"outbox, job"| PG
    WK -->|"client dan scope"| KC
    WK -->|"snapshot, stream usage"| RD
    DS & MG & WK -.->|"metrik dan log"| OBS
    classDef box fill:#2C6FAC,color:#FFFFFF,stroke:#1F4E79
    classDef store fill:#2E7D6B,color:#FFFFFF,stroke:#1D5246
    classDef ext fill:#F2F4F7,color:#1F2933,stroke:#9AA5B1
    class GW,DS,PRT,MG,WK,KC,OBS box
    class SC,PG,RD store
    class APP,USR,SRC ext
```

| ID | Kontainer | Teknologi | Tanggung jawab | Menyimpan data? | Rilis |
| --- | --- | --- | --- | --- | --- |
| KOM-01 | Gateway | Apache APISIX | Terminasi TLS, validasi JWT kasar, scope per rute, batas laju per IP, request ID, routing ke Data Service, Portal, dan Keycloak | Tidak | R0 |
| KOM-02 | Data Service | NestJS | Validasi token dan grant, kuota per client, batas baris dan field, adapter domain, Problem Details, usage | Tidak (L1 cache) | R0 |
| KOM-03 | Management API | NestJS | Katalog, aplikasi, permohonan, approval, grant, credential, audit, kompilasi kebijakan jalur cepat | Tidak | R0 (minimal), R1 |
| KOM-04 | Worker | NestJS (aplikasi standalone) | Outbox, provisioning Keycloak, penerbitan snapshot, rekonsiliasi, kedaluwarsa grant, ingest usage, notifikasi, verifikasi audit | Tidak | R0 (minimal), R1 |
| KOM-05 | Portal | Next.js | UI developer, Data Owner, dan admin; sesi login (BFF) | Sesi terenkripsi | R1 |
| KOM-06 | Keycloak | Keycloak | Login portal, penerbitan token client credentials, JWKS | Ya (basis data sendiri) | R0 |
| KOM-07 | PostgreSQL | PostgreSQL | Sumber kebenaran control plane; skema `public` (Prisma) dan `usage` (SQL) | Ya | R0 |
| KOM-08 | Redis | Valkey | Snapshot kebijakan, invalidasi, kuota, stream usage dan event keamanan, sesi portal (R1) | Ya (dapat dibangun ulang dari PostgreSQL, kecuali sesi portal) | R0 |
| KOM-09 | Observability | Prometheus, Alertmanager, Loki, Grafana Alloy, Grafana | Metrik, log, alert, dashboard | Ya | R0 |
| KOM-10 | Source cache | PostgreSQL (basis data terpisah) | Replika resource mode sinkron | Ya | Bila dibutuhkan |
| KOM-11 | Mock Source | NestJS | Sumber sintetis Publication dan Employee untuk dev, demo, CI | Data sintetis | R0, **tidak pernah di produksi** |

**Aliran data utama.** Aplikasi konsumen meminta token ke realm `apihub-clients` (1), lalu memanggil `GET /api/v1/publications` dengan token itu (2). Gateway memverifikasi tanda tangan token lewat JWKS, audience, dan scope rute, menerapkan batas laju per IP, memberi `X-Request-ID`, lalu meneruskan ke salah satu replika Data Service (3). Data Service memverifikasi ulang token, mengambil snapshot kebijakan client dari L1 atau Redis, menaikkan penghitung kuota, dan memeriksa grant (4). Bila diizinkan, adapter mengirim kueri dengan filter efektif ke sumber (5). Hasilnya dicek ulang terhadap batas baris, dipangkas ke field yang di-entitle, lalu dikirim dalam amplop standar. Agregat usage dikirim asinkron. Sepanjang jalur ini tidak ada panggilan ke Management API maupun PostgreSQL.

**Prinsip perancangan.**

1. **Jalur data tidak memanggil control plane secara sinkron.** Tidak ada query PostgreSQL atau panggilan Management API selama melayani request data.
2. **Tolak secara default di setiap lapis.** Gateway menyaring kasar; Data Service adalah penentu akhir.
3. **Perubahan status control plane ditulis bersama event outbox dalam satu transaksi.** Setiap efek samping (Keycloak, Redis, surel) idempoten.
4. **Rahasia tidak pernah disimpan plaintext di API HUB, log, atau repositori.** Secret tampil sekali.
5. **Konfigurasi sebagai kode.** Realm Keycloak, rute gateway, dashboard, alert, dan OpenAPI ada di repositori dan melewati review.
6. **Kontrak dulu.** OpenAPI per API product menjadi sumber kebenaran rute, scope, parameter, dan bentuk respons.

---

## 5. Rancangan Komponen

### 5.1 KOM-02 — Data Service

**Tanggung jawab.** Memutuskan setiap request data plane: siapa client-nya, apakah grant-nya mengizinkan, record mana yang boleh dilihat, dan field apa yang boleh dikirim. Komponen ini paling berisiko, sehingga diuraikan sampai tingkat C3.

*Gambar 3 — Komponen Data Service (C3)*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','secondaryColor':'#E6F4F1','tertiaryColor':'#F7F7F5','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
flowchart TB
    GW["KOM-01 Gateway"]
    subgraph ds["KOM-02 Data Service"]
        RC["Request Context<br/><i>X-Request-ID, traceparent</i>"]
        TV["Token Verifier<br/><i>JWKS, iss, aud, exp, typ</i>"]
        PR["Policy Resolver<br/><i>L1 + snapshot Redis,<br/>aturan basi, daftar tolak</i>"]
        QT["Quota<br/><i>per menit dan per hari</i>"]
        AC["Access Decision<br/><i>scope, grant, environment,<br/>masa berlaku</i>"]
        QG["Query Guard<br/><i>allowlist parameter, kursor,<br/>irisan batas baris</i>"]
        subgraph adp["Adapter domain"]
            AP["Publication"]
            AE["Employee"]
        end
        CG["Constraint Guard<br/><i>cek ulang tiap record</i>"]
        FP["Field Projector<br/><i>allowlist field</i>"]
        EN["Envelope dan<br/>Problem Details"]
        UR["Usage Recorder<br/><i>agregat 10 detik</i>"]
    end
    RD[("Redis")]
    KC["JWKS Keycloak"]
    SRC["Sistem sumber"]
    GW --> RC --> TV --> PR --> QT --> AC --> QG --> adp
    adp --> CG --> FP --> EN
    EN -.-> UR
    TV -.->|"kunci di-cache"| KC
    PR -.-> RD
    QT -.-> RD
    UR -.->|"XADD"| RD
    AP & AE -->|"timeout, circuit breaker"| SRC
```

| Modul | Tanggung jawab | Bergantung pada |
| --- | --- | --- |
| request-context | Menerima `X-Request-ID` bila 8–128 karakter `[A-Za-z0-9._-]`, selain itu membuat UUIDv7; meneruskan `traceparent`; mencatat waktu mulai | – |
| auth | Verifikasi JWT: algoritma dalam allowlist (`RS256`, `PS256`, `ES256`), `iss` persis realm `apihub-clients`, `aud` memuat `api-hub-data`, `exp`/`nbf` dengan toleransi 30 detik, klaim `typ` = `Bearer`, `azp` wajib ada, umur token (`exp - iat`) ≤900 detik | JWKS (di-cache, `packages/jwks`) |
| policy | Resolusi `ClientPolicy` dari L1, lalu Redis; aturan basi dan *fail closed* (ADR-003); daftar tolak darurat disegarkan tiap 5 detik dan saat invalidasi | Redis, `packages/policy` |
| quota | Jendela tetap per menit dan per hari per client; header `RateLimit-*`; 429 + `Retry-After` | Redis |
| access | Mencocokkan metadata endpoint (produk, resource, scope wajib) dengan scope token dan grant aktif; mengecek environment dan `valid_until` | `packages/policy` |
| query | Validasi parameter dengan skema per endpoint; parameter tak dikenal ditolak; dekode kursor; menghitung filter efektif = irisan filter client dan batas grant | `packages/contracts` |
| adapters | Menerjemahkan filter efektif ke kueri sumber, menormalisasi ke model kanonik, menerapkan resiliensi (§5.6) | Sistem sumber atau source cache |
| guard | Constraint Guard dan Field Projector (ADR-013) | `packages/policy` |
| http | Amplop respons, filter Problem Details, header keamanan | – |
| usage | Mengagregasi per 10 detik lalu `XADD` ke `apihub:usage:v1`; antrean memori dibatasi 10.000 entri, kelebihan dibuang dan dihitung. Event keamanan (pelanggaran batas baris, lonjakan penolakan) dikirim satu per satu ke `apihub:security:v1`. | Redis |
| health | `/api/health` (siap bila Redis terjangkau dan JWKS termuat; dipakai runner, healthcheck container, dan gateway), `/metrics` hanya di port internal | – |

**Ketergantungan keluar.**

| Bergantung pada | Untuk | Perilaku bila tidak tersedia |
| --- | --- | --- |
| Redis | Snapshot kebijakan, kuota, usage | Kebijakan dari L1 ≤30 detik lalu 503 `POLICY_UNAVAILABLE`. Kuota: bila penghitung gagal, request ditolak 503 (konsisten dengan *fail closed*). Usage: dibuang dengan metrik. |
| JWKS Keycloak | Kunci verifikasi token | Kunci ter-cache tetap dipakai. Set yang berumur ≥10 menit diperbarui di latar tanpa menahan request; bila pembaruan gagal, set kunci terakhir yang berhasil tetap dipakai sampai pengambilan berikutnya berhasil (*stale-if-error*). Pengambilan yang dipicu request paling cepat 30 detik sekali, termasuk setelah gagal, dan pengambilan bersamaan digabung. Setiap hasil dihitung di `apihub_jwks_refresh_total{outcome}`. `kid` tak dikenal memicu pengambilan ulang; bila kuncinya tetap tidak ada atau pengambilan gagal, 401 `INVALID_TOKEN`. Tanpa set kunci sama sekali (start saat Keycloak mati), token ditolak 401. Perilaku yang sama dipakai Management API (`packages/jwks`), dengan 503 bila belum ada set kunci. |
| Sistem sumber | Data | Timeout 3 detik menjadi 504 `UPSTREAM_TIMEOUT`; circuit terbuka menjadi 503 `UPSTREAM_UNAVAILABLE` dengan `Retry-After: 30`. |
| Source cache | Data mode replika | 503 `UPSTREAM_UNAVAILABLE`; `data_as_of` tidak pernah dipalsukan. |

**Aturan domain penting.**

- Endpoint data tanpa metadata produk, resource, dan scope membuat aplikasi gagal start (*fail fast*), sehingga tidak ada rute yang lupa dilindungi.
- Field yang tidak terdaftar di katalog tidak pernah keluar, walaupun ada di entitlement atau dikirim sumber.
- `page_size` dibatasi maksimum per endpoint (bawaan 100).
- Semua respons data memakai `Cache-Control: no-store`.
- Log tidak memuat nilai parameter kueri, isi respons, maupun token.

### 5.2 KOM-03 — Management API

| Modul | R0 | R1 | Tanggung jawab |
| --- | --- | --- | --- |
| identity | ✓ | ✓ | Validasi token realm `apihub-portal` (audience `api-hub-management`), sinkron pengguna (sub, email terverifikasi), resolusi peran dari `user_roles` dan `app_memberships` |
| organizations | seed | ✓ | Unit, jurusan, prodi |
| catalog | seed | ✓ | Domain, produk, versi, endpoint, scope, resource, field, klasifikasi, atribut batas, persetujuan data contract |
| applications | admin | ✓ | Aplikasi, anggota, environment |
| access-requests | – | ✓ | State machine permohonan, revisi, pembatalan |
| approvals | – | ✓ | Langkah per domain, keputusan, versi kebijakan |
| grants | admin | ✓ | Grant, suspend, resume, revoke; grant bootstrap R0 |
| credentials | manual | ✓ | Metadata client, *reveal* sekali, rotasi |
| policy-publisher | ✓ | ✓ | Kompilasi `ClientPolicy`, jalur cepat ke Redis, heartbeat |
| audit | ✓ | ✓ | Menulis audit dalam transaksi yang sama; kueri audit sesuai peran |
| usage | – | ✓ | Kueri agregat untuk dashboard aplikasi |
| notifications | – | ✓ | Menjadwalkan surel lewat outbox |

**Aturan domain penting.**

- Transisi status hanya lewat satu service per agregat (`AccessRequestService`, `GrantService`, `CredentialService`) dengan tabel transisi eksplisit (§5.7). Transisi ilegal menghasilkan 409.
- Permohonan, grant, dan client memakai *optimistic locking* (`version`). Konflik menghasilkan 409.
- Pemohon dan anggota aplikasi pemohon tidak boleh memutus langkah approval permohonan itu.
- Perubahan scope, field, batas baris, atau environment produksi pada grant aktif dilakukan lewat permohonan baru bertipe `change` (re-approval). Grant lama dicabut otomatis saat grant pengganti aktif.
- Grant hanya lahir dari permohonan berstatus `approved` (`access_request_id` NOT NULL). Pada R0, admin membuat permohonan bertipe `bootstrap` yang langsung disetujui dengan alasan tertulis, sehingga keterlacakan tetap 100%.
- Setiap tindakan admin, approval, dan credential menulis audit di transaksi yang sama dengan perubahan datanya.

### 5.3 KOM-04 — Worker

Worker dapat berjalan lebih dari satu replika. Outbox diambil dengan `FOR UPDATE SKIP LOCKED`. Job terjadwal memakai *advisory lock* PostgreSQL per job sehingga hanya satu replika yang menjalankannya.

| Job | Pemicu | Idempotensi | Bila gagal |
| --- | --- | --- | --- |
| outbox-relay | Polling tiap 1 detik | Event diproses berdasarkan `id`; handler idempoten | Backoff eksponensial dengan jitter; setelah 8 percobaan menjadi *dead* + alert |
| provision-client | `grant.created`, `credential.provision_requested` | Kunci `provision:{grant_id}:{langkah}` | 5 percobaan dalam ±4 menit, lalu grant `provisioning_failed` + alert |
| sync-client-scopes | Setiap `grant.*` | Berbasis kondisi akhir: scope client = gabungan scope grant aktif | Diulang |
| publish-policy | Setiap `grant.*`, `credential.*`; sinkron penuh bila `policy:meta` hilang (§9.5) | `generation` monoton | Diulang |
| policy-heartbeat | Tiap 60 detik (juga di Management API) | – | Metrik umur heartbeat |
| reconcile | Tiap 5 menit | Memaksa kondisi Keycloak dan Redis sama dengan PostgreSQL | Metrik `apihub_reconcile_drift_detected_total` + alert |
| expire-grants | Tiap 1 menit | Update bersyarat status | – |
| usage-ingest | Consumer group stream | `batch_id` unik | Entri tertunda diklaim ulang setelah 60 detik |
| usage-partitions | Harian | Membuat partisi 3 bulan ke depan | Alert bila partisi bulan depan belum ada |
| notify-email | `notification.*` | `notification_id` | 5 percobaan dalam 1 jam, lalu `failed` |
| finish-rotation | Tiap 15 menit | Status client | – |
| audit-verify | Harian | – | Alert kritis bila rantai hash putus |
| audit-export | Harian | Rentang `id` per hari; berkas yang sudah ada tidak ditimpa | Diulang; alert bila dua hari berturut-turut gagal |
| security-ingest | Consumer group stream `apihub:security:v1` | `event_id` unik | Entri tertunda diklaim ulang setelah 60 detik |
| outbox-purge | Harian | – | Event terbit >30 hari dihapus |

### 5.4 KOM-01 — Konfigurasi gateway

| Rute | Tujuan | Plugin |
| --- | --- | --- |
| Setiap endpoint data `/api/v1/...` (satu rute per endpoint katalog) | Data Service (dua replika) | `request-id` (header `X-Request-ID`, ikut di respons), `openid-connect` (`bearer_only: true`, `use_jwks: true`, discovery realm `apihub-clients`, `client_id: api-hub-data`, `claim_validator.audience.required` dan `match_with_client_id`, `required_scopes` = scope endpoint), `limit-req` per IP, `prometheus` |
| `GET /api/health` di hostname data | Data Service | `request-id`, `limit-req` per IP; tanpa token; respons hanya `status` |
| `/realms/apihub-clients/protocol/openid-connect/token`, `/certs`, discovery | Keycloak | `limit-req` per IP lebih ketat, `request-id` |
| `/` dan aset portal di hostname portal (R1) | Portal | `request-id`, `limit-req` per IP |
| `/realms/apihub-portal/...` untuk login browser (R1) | Keycloak | `request-id`, `limit-req` per IP |
| Konsol admin Keycloak, port manajemen Keycloak, `/metrics` semua layanan | – | Tidak dirutekan; hanya jaringan manajemen |

Berkas `infra/apisix/apisix.yaml` dibangkitkan skrip dari katalog (endpoint dan scope) dan diakhiri penanda `#END` yang diwajibkan mode standalone. CI memastikan berkas itu sama dengan hasil pembangkitan ulang; perbedaan berarti *drift* dan memblokir merge. Secret client gateway disuntikkan lewat variabel environment, tidak ditulis di berkas.

Penolakan yang dihasilkan gateway (401, 403, 429) wajib memakai format Problem Details yang sama dengan Data Service, termasuk `code` dan `request_id`. Kemampuan ini menjadi kriteria PoC ADR-001; bila tidak terpenuhi, gateway hanya memeriksa tanda tangan dan audience, dan penolakan lain dilimpahkan ke Data Service. Header `WWW-Authenticate` penolakan gateway bernilai tetap: `Bearer realm="apihub-clients"`, ditambah `error="invalid_token"` bila kredensial Bearer dikirim atau `error="insufficient_scope"` untuk 403. `error_description` dari `openid-connect` tidak diteruskan karena memuat teks pustaka dan `kid` kiriman klien (PoC ADR-001, temuan T-4).

`limit-req` per IP berjalan di fase `access`, setelah `openid-connect` di fase `rewrite`. Request dengan token tidak sah ditolak sebelum dihitung, sehingga batas laju gateway hanya membatasi request bertoken sah. Token dengan `kid` tak dikenal juga memaksa gateway mengambil ulang JWKS untuk setiap request (RT-13).

Data plane dan portal memakai hostname berbeda `[TBD-04]`. APISIX merutekan berdasarkan `host`, cookie sesi portal tidak pernah terkirim ke hostname data, dan kebijakan WAF dapat dibedakan per hostname.

### 5.5 KOM-06 — Konfigurasi Keycloak

| Realm | Objek | Ketentuan |
| --- | --- | --- |
| `apihub-clients` | Token | Umur access token 300 detik; tanpa refresh token untuk client credentials |
| | Client `api-hub-data` | Confidential, tanpa alur login; dipakai gateway dan sebagai target audience |
| | Client scope per API scope | Nama = kode scope (`publication.records.read`, ...); ditautkan sebagai *default scope* ke client konsumen setelah grant aktif, sehingga token selalu memuat scope yang disetujui dan tidak lebih |
| | Client scope `api-hub-data-audience` | Audience mapper: Included Client Audience = `api-hub-data` |
| | Client konsumen | Satu per aplikasi per environment; `serviceAccountsEnabled`, tanpa standard flow, direct grant, maupun implicit; `fullScopeAllowed: false`; scope bawaan yang tidak perlu (`profile`, `email`, `roles`, `web-origins`) dilepas |
| | Kebijakan rotasi secret | *Client policy* `secret-rotation`: dua secret aktif bersamaan selama masa transisi; masa berlaku secret lama 48 jam `[ASUMSI]` |
| | Service account `apihub-provisioner` | Hak minimum untuk melihat dan mengelola client di realm ini, ditambah scope akses Admin REST API yang diwajibkan versi Keycloak terpasang |
| `apihub-portal` | Client `apihub-portal-bff` | Confidential, Authorization Code + PKCE S256, redirect URI persis |
| | Client `apihub-admin-cli` | Public, hanya *Device Authorization Grant*; untuk operasi admin R0 dan operasi darurat; audience `api-hub-management` |
| | Client `api-hub-management` | Target audience untuk Management API |
| | Broker identitas | Ke identitas institusi `[TBD]`; sementara akun lokal Keycloak |
| | Keamanan login | Deteksi brute force aktif; MFA (OTP atau WebAuthn) wajib untuk tindakan berisiko lewat *step-up* (§8.1) |

Konfigurasi realm untuk dev dan demo dimuat dari berkas impor di `infra/keycloak/`. Berkas impor dev, demo, dan CI juga memuat client `apihub-e2e` (client credentials) untuk uji otomatis; client ini tidak pernah ada di berkas realm staging maupun produksi. Untuk staging dan produksi, perubahan realm diterapkan lewat alat *config-as-code* yang dipilih di R1 (UT-04), bukan klik di konsol.

### 5.6 Adapter

**Antarmuka.** Setiap adapter menyediakan:

- `list(kueriEfektif)` mengembalikan satu halaman record kanonik dan kursor berikutnya. `kueriEfektif` berisi filter yang sudah diiris dengan batas grant, kursor, `page_size`, `request_id`, dan tenggat waktu.
- `get(id, batas)` mengembalikan satu record kanonik atau kosong.
- `health()` untuk pemeriksaan kesiapan.
- Deskriptor: resource, mode (langsung atau replika), filter yang didukung, pemetaan atribut batas ke kueri sumber, dan kesegaran.

**Parameter resiliensi bawaan** (dapat diatur per adapter):

| Parameter | Nilai | Alasan |
| --- | --- | --- |
| Timeout per panggilan | 3 detik | Di bawah timeout rute gateway (8 detik) |
| Anggaran total per request | 5 detik | Sisa waktu untuk retry dan serialisasi |
| Retry | 1 kali, hanya galat jaringan, 502, 503, 504; jitter 100–300 ms; hanya bila sisa anggaran >1 detik | Menghindari badai retry |
| Circuit breaker | Terbuka bila ≥50% gagal dari ≥20 panggilan dalam jendela 10 detik; setengah terbuka setelah 30 detik | Melindungi sumber dan Data Service |
| Bulkhead | Maksimum 20 panggilan serentak per adapter; tanpa antrean | Satu sumber lambat tidak menghabiskan koneksi adapter lain |
| Validasi keluaran | Skema kanonik per resource; record tidak valid dibuang dan dihitung; >10% halaman tidak valid menjadi 502 | Data rusak dari sumber tidak diteruskan |

**Adapter per rilis.**

| Adapter | Rilis | Mode | Catatan |
| --- | --- | --- | --- |
| Publication | R0 | Langsung ke Mock Source | Sumber asli `[TBD-01]`; mode final ditetapkan setelah Integration Discovery |
| Employee (profil dosen terbatas) | R1 | `[TBD]` | `lecturer_id` pseudonim (ADR-008). NIP/NIDN hanya sebagai field RESTRICTED berentitlement khusus. |
| Academic | R2 | `[TBD]` | Setelah DPIA |

**Strategi integrasi (ADR-015, Diusulkan).** Adapter R1 ke atas diusulkan dibangun dari deskriptor deklaratif per resource yang dibaca mesin generik di Data Service: HTTP (S2), SQL ke view integrasi (S3), SQL langsung ke tabel (S4), atau replika (S5). Adapter tulisan tangan (S1, seperti Publication R0) tetap tersedia sebagai jalan keluar. Kontrak resource, guard, proyeksi field, kueri berparameter, akses hanya-baca, dan audit tetap di kode; deskriptor hanya memetakan sumber ke kontrak. Strategi bawaan per kondisi sumber ditetapkan dari hasil pilot sebelum adapter Employee dibangun; kolom Mode di tabel di atas diisi dari hasil itu dan dari kuesioner Integration Discovery.

**Mock Source (KOM-11).** Layanan kecil yang menyajikan data sintetis Publication dan Employee dengan generator berbenih tetap (hasil sama di setiap run). Dipakai di dev, demo, dan CI. Tidak pernah dibangun ke image produksi.

### 5.7 State machine

Rancangan mengikuti Laporan Evaluasi §9 (EV-T1). Status disimpan sebagai `VARCHAR` dengan `CHECK`. Setiap transisi dijalankan satu service, menulis audit, dan bila berdampak ke luar menulis event outbox dalam transaksi yang sama.

*Gambar 4 — AccessRequest*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
stateDiagram-v2
    [*] --> Draft
    Draft --> Submitted: kirim
    Draft --> Cancelled: batal
    Submitted --> UnderReview: admin cek kelengkapan
    UnderReview --> NeedsRevision: diminta revisi
    NeedsRevision --> Submitted: kirim ulang, putaran baru
    NeedsRevision --> Cancelled: batal
    UnderReview --> Approved: semua Data Owner setuju
    UnderReview --> Rejected: salah satu menolak
    Approved --> [*]
    Rejected --> [*]
    Cancelled --> [*]
```

Aturan: satu langkah `data_owner` dibuat per domain yang tersentuh permohonan, ditambah satu langkah `completeness` oleh admin. Kirim ulang membuka putaran (`review_round`) baru dan menandai langkah lama `superseded`. `Rejected` bersifat final; pengajuan ulang membuat permohonan baru dengan `previous_request_id`.

*Gambar 5 — AccessGrant*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
stateDiagram-v2
    [*] --> PendingProvisioning
    PendingProvisioning --> Active: provisioning sukses
    PendingProvisioning --> ProvisioningFailed: gagal setelah batas retry
    ProvisioningFailed --> PendingProvisioning: retry manual operator
    Active --> Suspended: insiden atau pelanggaran
    Suspended --> Active: dipulihkan dengan alasan
    Active --> Expired: valid_until lewat
    Active --> Revoked: dicabut atau diganti
    Suspended --> Revoked: dicabut
    Expired --> [*]
    Revoked --> [*]
```

Aturan: hanya satu grant `active` per (environment aplikasi, API product). Perpanjangan adalah permohonan bertipe `renewal` yang merujuk grant lama, bukan status grant.

*Gambar 6 — Credential (OAuth client per aplikasi per environment)*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
stateDiagram-v2
    [*] --> Active: diterbitkan
    Active --> Rotating: rotasi dimulai, dua secret berlaku
    Rotating --> Active: secret lama kedaluwarsa
    Active --> Disabled: suspend, token baru ditolak
    Disabled --> Active: dipulihkan
    Active --> Revoked
    Disabled --> Revoked
    Revoked --> [*]
```

Aturan *reveal*: secret client baru ditampilkan sekali lewat aksi `reveal`. Aksi itu meminta Keycloak membangkitkan ulang secret lalu mengembalikannya langsung ke App Owner; API HUB hanya menyimpan sidik jari dan waktu *reveal*. Setelah itu, mendapatkan secret baru hanya mungkin lewat rotasi.

### 5.8 Alur kritis

*Gambar 7 — Request data (jalur normal)*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
sequenceDiagram
    autonumber
    participant APP as Aplikasi konsumen
    participant KC as Keycloak apihub-clients
    participant GW as Gateway
    participant DS as Data Service
    participant RD as Redis
    participant SRC as Sistem sumber
    APP->>KC: minta token (client credentials)
    KC-->>APP: access token 300 detik
    APP->>GW: GET /api/v1/publications dengan Bearer
    GW->>GW: verifikasi JWKS, audience, scope rute, batas laju IP
    GW->>DS: teruskan dengan X-Request-ID
    DS->>DS: verifikasi ulang token
    DS->>RD: ambil ClientPolicy bila L1 kosong
    RD-->>DS: snapshot dan generation
    DS->>RD: naikkan penghitung kuota menit dan hari
    DS->>DS: cek grant, environment, masa berlaku, hitung filter efektif
    DS->>SRC: kueri dengan filter efektif, timeout 3 detik
    SRC-->>DS: record
    DS->>DS: Constraint Guard dan Field Projector
    DS-->>GW: 200 amplop data
    GW-->>APP: 200 dengan X-Request-ID dan RateLimit
    DS-)RD: XADD agregat usage tiap 10 detik
```

Titik tolak di sepanjang alur: gateway menolak token atau scope yang salah (langkah 4), Data Service menolak token, client, grant, environment, atau kuota (langkah 6–10), dan Constraint Guard membuang record di luar batas (langkah 13). Tidak ada langkah yang memanggil PostgreSQL atau Management API.

*Gambar 8 — Provisioning setelah approval final*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
sequenceDiagram
    autonumber
    actor DO as Data Owner terakhir
    participant PRT as Portal BFF
    participant MG as Management API
    participant PG as PostgreSQL
    participant WK as Worker
    participant KC as Keycloak apihub-clients
    participant RD as Redis
    DO->>PRT: setujui permohonan
    PRT->>MG: POST keputusan approval
    MG->>PG: satu transaksi: keputusan, permohonan Approved, grant PendingProvisioning, audit, outbox grant.created
    MG-->>PRT: 200
    WK->>PG: ambil event outbox (SKIP LOCKED)
    WK->>KC: pastikan client aplikasi-environment ada (idempoten)
    WK->>KC: tautkan client scope sesuai grant aktif
    WK->>PG: satu transaksi: grant Active, audit, outbox grant.status_changed dan notifikasi
    WK->>RD: tulis ClientPolicy generation baru dan publish invalidasi
    Note over WK,KC: Gagal: backoff, 5 percobaan dalam sekitar 4 menit, lalu ProvisioningFailed dan alert
```

*Gambar 9 — Revocation*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
sequenceDiagram
    autonumber
    actor ADM as Admin atau Data Owner
    participant MG as Management API
    participant PG as PostgreSQL
    participant RD as Redis
    participant DS as Data Service (setiap replika)
    participant WK as Worker
    participant APP as Aplikasi konsumen
    ADM->>MG: cabut grant dengan alasan
    MG->>PG: satu transaksi: grant Revoked, audit, outbox grant.status_changed
    MG->>RD: jalur cepat: tulis ClientPolicy generation naik
    MG->>RD: PUBLISH invalidasi client_id
    RD-)DS: pesan invalidasi
    DS->>DS: hapus entri L1 client itu
    MG-->>ADM: 200
    WK->>PG: proses outbox (jalur terjamin)
    WK->>RD: tulis ulang bersyarat, generation tidak boleh mundur
    APP->>DS: request berikutnya lewat gateway, token lama masih berlaku
    DS->>RD: ambil snapshot baru
    DS-->>APP: 403 NO_ACTIVE_GRANT
    Note over DS,APP: Bila pesan invalidasi hilang, L1 kedaluwarsa paling lama 10 detik (maksimum 30)
```

---

## 6. Rancangan Data

### 6.1 Diagram skema

Skema fisik `public` dikelola Prisma. Seluruh PK `uuid` dibangkitkan aplikasi sebagai UUIDv7. Kolom `created_at` dan `updated_at` (`timestamptz`) ada di setiap tabel dan tidak digambar agar diagram terbaca.

*Gambar 10 — Organisasi, pengguna, aplikasi, credential*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
erDiagram
    ORGANIZATIONS ||--o{ ORGANIZATIONS : "induk dari"
    ORGANIZATIONS ||--o{ USERS : "menaungi"
    ORGANIZATIONS ||--o{ APPLICATIONS : "memiliki"
    USERS ||--o{ USER_ROLES : "memegang"
    USERS ||--o{ APP_MEMBERSHIPS : "menjadi anggota"
    APPLICATIONS ||--o{ APP_MEMBERSHIPS : "beranggota"
    APPLICATIONS ||--o{ APP_ENVIRONMENTS : "punya"
    APP_ENVIRONMENTS ||--o{ OAUTH_CLIENTS : "punya riwayat client"

    ORGANIZATIONS {
        uuid id PK
        varchar_32 code UK "TRIN, TMS, ..."
        varchar_160 name
        varchar_24 org_type "institution, department, study_program, unit"
        uuid parent_id FK
        varchar_16 status
    }
    USERS {
        uuid id PK
        varchar_64 keycloak_sub UK "terisi saat login pertama"
        varchar_255 email UK
        varchar_160 display_name
        uuid organization_id FK
        varchar_16 status
        timestamptz last_login_at
    }
    USER_ROLES {
        uuid id PK
        uuid user_id FK
        varchar_32 role "platform_admin, data_owner, ..."
        varchar_16 scope_type "global atau domain"
        uuid scope_id "domain bila scope_type domain"
        varchar_120 decree_ref "nomor SK Data Owner"
        timestamptz valid_from
        timestamptz valid_until
    }
    APPLICATIONS {
        uuid id PK
        uuid organization_id FK
        varchar_100 slug UK
        varchar_160 name
        text purpose
        uuid owner_user_id FK
        varchar_16 status
        int version
    }
    APP_MEMBERSHIPS {
        uuid application_id PK, FK
        uuid user_id PK, FK
        varchar_16 app_role "owner atau developer"
        varchar_16 status
    }
    APP_ENVIRONMENTS {
        uuid id PK
        uuid application_id FK "UK bersama environment"
        varchar_16 environment "sandbox atau production"
        varchar_16 status
    }
    OAUTH_CLIENTS {
        uuid id PK
        uuid app_environment_id FK
        varchar_120 keycloak_client_id UK
        varchar_64 keycloak_internal_id
        varchar_16 status
        varchar_16 secret_fingerprint
        timestamptz secret_revealed_at
        int version
    }
```

*Gambar 11 — Katalog dan data contract*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
erDiagram
    DATA_CLASSIFICATIONS ||--o{ API_PRODUCTS : "mengklasifikasi"
    DATA_CLASSIFICATIONS ||--o{ API_FIELDS : "mengklasifikasi"
    API_DOMAINS ||--o{ API_PRODUCTS : "mencakup"
    API_PRODUCTS ||--o{ API_VERSIONS : "berversi"
    API_PRODUCTS ||--o{ API_SCOPES : "dilindungi"
    API_PRODUCTS ||--o{ API_RESOURCES : "menyajikan"
    API_RESOURCES ||--o{ API_FIELDS : "punya field"
    API_RESOURCES ||--o{ CONSTRAINT_ATTRIBUTES : "dapat dibatasi"
    API_VERSIONS ||--o{ API_ENDPOINTS : "memuat"
    API_RESOURCES ||--o{ API_ENDPOINTS : "dikembalikan"
    API_ENDPOINTS ||--o{ ENDPOINT_SCOPES : "butuh"
    API_SCOPES ||--o{ ENDPOINT_SCOPES : "memenuhi"

    DATA_CLASSIFICATIONS {
        varchar_16 code PK "PUBLIC, INTERNAL, RESTRICTED, CONFIDENTIAL"
        varchar_60 name "Publik, Internal, Terbatas, Rahasia"
        smallint rank
    }
    API_DOMAINS {
        uuid id PK
        varchar_32 code UK "academic, employee, publication, ..."
        varchar_120 name
    }
    API_PRODUCTS {
        uuid id PK
        uuid domain_id FK
        varchar_64 code UK
        varchar_160 name
        varchar_16 classification_code FK
        varchar_16 lifecycle_status "draft, published, deprecated, retired"
    }
    API_VERSIONS {
        uuid id PK
        uuid product_id FK "UK bersama version"
        varchar_8 version
        varchar_255 openapi_path
        varchar_16 status
        timestamptz sunset_at
    }
    API_RESOURCES {
        uuid id PK
        uuid product_id FK
        varchar_64 code UK
        varchar_32 contract_version
        uuid contract_approved_by FK
        timestamptz contract_approved_at
    }
    API_FIELDS {
        uuid id PK
        uuid resource_id FK "UK bersama name"
        varchar_64 name
        varchar_24 data_type
        varchar_16 classification_code FK
        bool is_personal_data
        bool is_identifier
    }
    CONSTRAINT_ATTRIBUTES {
        uuid id PK
        uuid resource_id FK "UK bersama attribute"
        varchar_64 attribute
        varchar_24 data_type
        text_array operators "eq, in, gte, lte"
    }
    API_ENDPOINTS {
        uuid id PK
        uuid version_id FK
        uuid resource_id FK
        varchar_8 method
        varchar_255 path_template
        varchar_64 operation_id
        smallint max_page_size
    }
    API_SCOPES {
        uuid id PK
        uuid product_id FK
        varchar_96 code UK
        varchar_16 risk_level
    }
    ENDPOINT_SCOPES {
        uuid endpoint_id PK, FK
        uuid scope_id PK, FK
    }
```

*Gambar 12 — Permohonan, approval, grant*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
erDiagram
    ACCESS_REQUESTS ||--|{ REQUEST_ITEMS : "berisi"
    ACCESS_REQUESTS |o--o{ ACCESS_REQUESTS : "menggantikan"
    REQUEST_ITEMS ||--o{ REQUEST_ITEM_SCOPES : "meminta scope"
    REQUEST_ITEMS ||--o{ REQUEST_ITEM_FIELDS : "meminta field"
    REQUEST_ITEMS ||--o{ REQUEST_ITEM_CONSTRAINTS : "mengusulkan batas"
    ACCESS_REQUESTS ||--|{ APPROVAL_STEPS : "diputus lewat"
    POLICY_VERSIONS ||--o{ APPROVAL_STEPS : "berlaku saat"
    ACCESS_REQUESTS ||--o{ ACCESS_GRANTS : "menghasilkan"
    POLICY_VERSIONS ||--o{ ACCESS_GRANTS : "berlaku saat"
    ACCESS_GRANTS ||--|{ GRANT_SCOPES : "memberi scope"
    ACCESS_GRANTS ||--|{ GRANT_FIELD_ENTITLEMENTS : "memberi field"
    ACCESS_GRANTS ||--o{ GRANT_DATA_CONSTRAINTS : "dibatasi"

    ACCESS_REQUESTS {
        uuid id PK
        uuid application_id FK
        uuid app_environment_id FK
        varchar_16 request_type "new, change, renewal, bootstrap"
        uuid previous_request_id FK
        uuid renews_grant_id FK
        varchar_24 status
        text purpose
        text local_retention
        int expected_rpm
        timestamptz requested_until
        uuid submitted_by FK
        timestamptz submitted_at
        smallint review_round
        int version
    }
    REQUEST_ITEMS {
        uuid id PK
        uuid request_id FK "UK bersama product_id"
        uuid product_id FK
    }
    REQUEST_ITEM_SCOPES {
        uuid item_id PK, FK
        uuid scope_id PK, FK
    }
    REQUEST_ITEM_FIELDS {
        uuid item_id PK, FK
        uuid field_id PK, FK
    }
    REQUEST_ITEM_CONSTRAINTS {
        uuid id PK
        uuid item_id FK
        uuid attribute_id FK
        varchar_8 operator
        jsonb operand
    }
    APPROVAL_STEPS {
        uuid id PK
        uuid request_id FK
        smallint review_round
        varchar_16 step_type "completeness, data_owner, atau bootstrap"
        uuid domain_id FK "kosong untuk completeness"
        varchar_24 decision "pending, approved, rejected, revision_requested, superseded"
        uuid decided_by FK
        uuid policy_version_id FK
        text comment
        timestamptz decided_at
    }
    POLICY_VERSIONS {
        uuid id PK
        varchar_32 code UK
        varchar_255 document_ref
        timestamptz effective_at
    }
    ACCESS_GRANTS {
        uuid id PK
        uuid access_request_id FK "NOT NULL"
        uuid application_id FK
        uuid app_environment_id FK
        uuid product_id FK
        varchar_24 status
        timestamptz valid_from
        timestamptz valid_until
        uuid policy_version_id FK
        int version
    }
    GRANT_SCOPES {
        uuid grant_id PK, FK
        uuid scope_id PK, FK
    }
    GRANT_FIELD_ENTITLEMENTS {
        uuid grant_id PK, FK
        uuid field_id PK, FK
    }
    GRANT_DATA_CONSTRAINTS {
        uuid id PK
        uuid grant_id FK
        uuid attribute_id FK
        varchar_8 operator
        jsonb operand
    }
```

Tabel operasional `outbox_events`, `provisioning_jobs`, `notifications`, `audit_events`, dan skema `usage` tidak berelasi FK ke tabel lain agar penulisan cepat dan tidak terhambat penguncian; rujukannya disimpan sebagai kolom biasa.

### 6.2 Definisi tabel penting

**TBL-22 `access_grants`**

| Kolom | Tipe | Batasan | Keterangan |
| --- | --- | --- | --- |
| id | UUID | PK | UUIDv7 |
| access_request_id | UUID | NOT NULL, FK | Keterlacakan 100% (EV-T2) |
| application_id, app_environment_id, product_id | UUID | NOT NULL, FK | |
| status | VARCHAR(24) | NOT NULL, CHECK | `pending_provisioning`, `active`, `provisioning_failed`, `suspended`, `expired`, `revoked` |
| valid_from, valid_until | TIMESTAMPTZ | NOT NULL, CHECK `valid_until > valid_from` | Masa grant maksimum 12 bulan `[ASUMSI]` |
| policy_version_id | UUID | NOT NULL, FK | Versi kebijakan saat approval |
| status_reason | VARCHAR(500) | Wajib untuk `suspended`, `revoked` | |
| status_changed_by, status_changed_at | UUID, TIMESTAMPTZ | | |
| version | INT | NOT NULL, bawaan 0 | Optimistic lock |

Indeks unik parsial: (`app_environment_id`, `product_id`) bila `status = 'active'`.

**TBL-25 `grant_data_constraints`**

| Kolom | Tipe | Batasan | Keterangan |
| --- | --- | --- | --- |
| id | UUID | PK | |
| grant_id | UUID | NOT NULL, FK | |
| attribute_id | UUID | NOT NULL, FK `constraint_attributes` | Atribut harus milik resource dari produk grant (dicek aplikasi) |
| operator | VARCHAR(8) | NOT NULL, CHECK | `eq`, `in`, `gte`, `lte`; harus termasuk operator yang diizinkan atribut |
| operand | JSONB | NOT NULL | Skalar, atau larik ≤100 nilai untuk `in` |

Beberapa batas pada resource yang sama digabung dengan AND. Untuk atribut berbentuk larik pada record (misalnya `organization_ids`), `in` berarti cocok bila beririsan.

**TBL-27 `oauth_clients`**

| Kolom | Tipe | Batasan | Keterangan |
| --- | --- | --- | --- |
| id | UUID | PK | |
| app_environment_id | UUID | NOT NULL, FK | Unik parsial bila `status <> 'revoked'` |
| keycloak_client_id | VARCHAR(120) | NOT NULL, UNIQUE | Format `<slug-aplikasi>-<environment>`; sama dengan klaim `azp` |
| keycloak_internal_id | VARCHAR(64) | | ID internal Keycloak untuk Admin REST API |
| status | VARCHAR(16) | NOT NULL, CHECK | `active`, `rotating`, `disabled`, `revoked` |
| secret_fingerprint | VARCHAR(16) | | 8 byte pertama SHA-256 secret, heksadesimal; **tidak pernah** secret itu sendiri |
| secret_revealed_at, rotation_ends_at | TIMESTAMPTZ | | |
| version | INT | NOT NULL | |
| policy_generation | BIGINT | NOT NULL, bawaan 0 | Dinaikkan dalam transaksi yang sama dengan setiap perubahan yang memengaruhi snapshot client; menjadi `generation` `ClientPolicy` (ADR-003) |

**TBL-28 `outbox_events`**

| Kolom | Tipe | Batasan | Keterangan |
| --- | --- | --- | --- |
| id | BIGINT | PK, identity | Urutan terbit |
| aggregate_type, aggregate_id | VARCHAR(32), UUID | NOT NULL | |
| event_type | VARCHAR(64) | NOT NULL | Lihat §7.5 |
| payload | JSONB | NOT NULL | Tanpa secret dan data pribadi |
| occurred_at | TIMESTAMPTZ | NOT NULL | |
| published_at, dead_at | TIMESTAMPTZ | | |
| attempts | SMALLINT | NOT NULL | |
| next_attempt_at | TIMESTAMPTZ | NOT NULL | |
| last_error | VARCHAR(1000) | | |

**TBL-29 `provisioning_jobs`**

| Kolom | Tipe | Batasan | Keterangan |
| --- | --- | --- | --- |
| id | UUID | PK | |
| idempotency_key | VARCHAR(160) | NOT NULL, UNIQUE | Misalnya `provision:{grant_id}:ensure-client` |
| job_type, step | VARCHAR(48) | NOT NULL | |
| grant_id, oauth_client_id | UUID | | Rujukan tanpa FK |
| status | VARCHAR(16) | NOT NULL, CHECK | `pending`, `running`, `succeeded`, `failed`, `dead` |
| attempts | SMALLINT | NOT NULL | |
| next_attempt_at | TIMESTAMPTZ | | |
| last_error | VARCHAR(1000) | | |

**TBL-31 `audit_events`**

| Kolom | Tipe | Batasan | Keterangan |
| --- | --- | --- | --- |
| id | BIGINT | PK, identity | |
| occurred_at | TIMESTAMPTZ | NOT NULL | |
| actor_type | VARCHAR(16) | NOT NULL, CHECK | `user`, `system`, `client` |
| actor_id | VARCHAR(64) | NOT NULL | ID pengguna, nama job, atau `client_id` |
| action | VARCHAR(64) | NOT NULL | Misalnya `grant.revoked` |
| target_type, target_id | VARCHAR(32), VARCHAR(64) | | |
| outcome | VARCHAR(16) | NOT NULL, CHECK | `success`, `denied`, `failure` |
| reason | VARCHAR(500) | | Wajib untuk break-glass |
| request_id | VARCHAR(128) | | Korelasi ke log |
| source_ip | INET | | Tindakan portal |
| metadata | JSONB | ≤8 KB | Tanpa secret dan payload pribadi |
| prev_hash, hash | BYTEA | NOT NULL; `hash` UNIQUE | Rantai hash |

*Trigger* `BEFORE INSERT` mengambil *advisory lock*, membaca hash baris terakhir, lalu menghitung `hash = SHA-256(prev_hash ‖ representasi kanonik baris)`. Role aplikasi tidak memiliki hak UPDATE, DELETE, maupun TRUNCATE pada tabel ini.

**TBL-32 `usage.usage_minute`** (dibuat dengan SQL migrasi kustom, di luar model Prisma)

| Kolom | Tipe | Batasan | Keterangan |
| --- | --- | --- | --- |
| bucket_start | TIMESTAMPTZ | PK bagian 1, kunci partisi | Dibulatkan ke menit |
| application_id | UUID | PK bagian 2 | |
| environment | VARCHAR(16) | PK bagian 3 | |
| endpoint_key | VARCHAR(96) | PK bagian 4 | Misalnya `GET /api/v1/publications` |
| status_code | SMALLINT | PK bagian 5 | |
| request_count | INT | NOT NULL | |
| bytes_out | BIGINT | NOT NULL | |
| latency_sum_ms, upstream_latency_sum_ms | BIGINT | NOT NULL | |
| latency_buckets | INT[] | NOT NULL | Ember tetap 5, 10, 25, 50, 100, 250, 500, 1.000, 2.500, 5.000 ms, +∞ |

Partisi `RANGE (bucket_start)` per bulan. Tabel `usage.ingested_batches (batch_id PK, ingested_at)` mencegah hitungan ganda saat batch diproses ulang. Rollup `usage_hour` dan `usage_day` memakai kolom yang sama.

### 6.3 Indeks dan alasannya

| Indeks | Kolom | Melayani kueri |
| --- | --- | --- |
| idx_requests_status | `access_requests (status, submitted_at)` | Antrean pemeriksaan kelengkapan admin |
| idx_steps_pending | `approval_steps (domain_id)` parsial `decision = 'pending'` | Antrean Data Owner per domain |
| idx_grants_app | `access_grants (application_id, status)` | Daftar grant aplikasi; kompilasi snapshot |
| idx_grants_expiry | `access_grants (valid_until)` parsial `status = 'active'` | Job kedaluwarsa |
| uq_grants_active | `access_grants (app_environment_id, product_id)` parsial `status = 'active'` | Integritas: satu grant aktif per produk |
| uq_clients_live | `oauth_clients (app_environment_id)` parsial `status <> 'revoked'` | Integritas: satu client hidup per environment |
| idx_outbox_due | `outbox_events (next_attempt_at)` parsial `published_at IS NULL AND dead_at IS NULL` | Relay outbox |
| idx_jobs_due | `provisioning_jobs (status, next_attempt_at)` | Runner job |
| idx_audit_time, idx_audit_target, idx_audit_actor | `audit_events (occurred_at)`, `(target_type, target_id, occurred_at)`, `(actor_id, occurred_at)` | Penelusuran auditor |
| idx_members_user | `app_memberships (user_id)` | "Aplikasi saya" dan cek kepemilikan |
| idx_roles_user, idx_roles_scope | `user_roles (user_id)`, `(role, scope_id)` | Resolusi peran; daftar Data Owner domain |
| idx_usage_app | `usage.usage_minute (application_id, bucket_start)` | Dashboard per aplikasi |

### 6.4 Ketentuan lintas tabel

- **Identitas baris.** UUIDv7 untuk tabel bisnis (urut waktu, ramah indeks). `BIGINT` identity untuk tabel tambah-saja bervolume tinggi (outbox, audit).
- **Waktu.** Semua `TIMESTAMPTZ` disimpan UTC; portal menampilkan WIB (Asia/Jakarta).
- **Penghapusan.** Tidak ada DELETE fisik untuk permohonan, approval, grant, client, dan audit; pakai status. Pengecualian: outbox terbit >30 hari dan `usage.ingested_batches` >7 hari.
- **Enum.** `VARCHAR` + `CHECK`, bukan tipe enum PostgreSQL, agar penambahan nilai tidak memerlukan migrasi berisiko.
- **JSONB** hanya untuk `operand` batas, `metadata` audit, dan `payload` outbox; isinya divalidasi skema di aplikasi.
- **Kepemilikan skema.** Skema `public` dikelola Prisma. Objek yang tidak dapat diungkapkan skema Prisma (trigger audit, tabel terpartisi skema `usage`, hak role) ditulis sebagai SQL kustom di migrasi Prisma dan diakses dengan SQL berparameter. Kompatibilitasnya diverifikasi di spike F1 (RT-05).

| Role basis data | Dipakai oleh | Hak |
| --- | --- | --- |
| `apihub_owner` | Langkah migrasi di pipeline deploy | Pemilik skema, DDL |
| `apihub_mgmt` | Management API | SELECT, INSERT, UPDATE tabel control plane; INSERT dan SELECT `audit_events`; SELECT `usage` |
| `apihub_worker` | Worker | Seperti `apihub_mgmt`, ditambah INSERT/UPDATE `usage`, DELETE outbox lama |
| `apihub_report` | Grafana | SELECT pada tampilan agregat tanpa data pribadi |
| – | Data Service | Tidak punya akses ke basis data control plane |

### 6.5 Struktur data Redis

| Kunci | Tipe | TTL | Penulis | Pembaca |
| --- | --- | --- | --- | --- |
| `apihub:policy:v1:client:{client_id}` | String JSON `ClientPolicy` (§7.5) | Tanpa TTL | Management API (jalur cepat), Worker | Data Service |
| `apihub:policy:v1:meta` | Hash: `generation`, `refreshed_at`, `writer` | Tanpa TTL | Management API, Worker (heartbeat 60 detik) | Data Service |
| `apihub:policy:v1:denylist` | Set `client_id` | Tanpa TTL | CLI break-glass | Data Service |
| `apihub:policy:v1:invalidate` | Kanal pub/sub | – | Management API, Worker | Data Service |
| `apihub:rl:{client_id}:m:{menit_epoch}` | Penghitung | 120 detik | Data Service | Data Service |
| `apihub:rl:{client_id}:d:{yyyymmdd}` | Penghitung | 48 jam | Data Service | Data Service |
| `apihub:usage:v1` | Stream, panjang maksimum ±100.000 | – | Data Service | Worker (consumer group `usage-ingest`) |
| `apihub:security:v1` | Stream, panjang maksimum ±10.000 | – | Data Service | Worker (consumer group `security-ingest`) |
| `apihub:portal:v1:session:{session_id}` | String terenkripsi (token BFF) | Umur sesi, maksimum 8 jam | Portal | Portal |

Akses dibatasi ACL per pengguna Redis: `ds` hanya boleh membaca kunci kebijakan, berlangganan kanal invalidasi, menulis kunci kuota, dan `XADD` ke stream; `cp` (Management API dan Worker) boleh menulis kunci kebijakan dan membaca stream; `portal` hanya boleh mengakses kunci `apihub:portal:*`; `breakglass` hanya boleh mengubah daftar tolak darurat dan menerbitkan invalidasi. Seluruh isi Redis dapat dibangun ulang dari PostgreSQL, kecuali sesi portal yang cukup diganti login ulang, sehingga Redis tidak di-backup. Valkey tetap memakai AOF (`appendfsync everysec`) agar restart tidak mengosongkan snapshot kebijakan.

### 6.6 Volume dan pertumbuhan

| Data | Tahun pertama | Strategi |
| --- | --- | --- |
| Organisasi, pengguna, aplikasi | <5.000 baris | – |
| Permohonan, langkah approval, grant | <5.000 baris | – |
| `audit_events` | ±100.000 baris | Partisi bila >10 juta baris |
| `outbox_events` | ±200.000 baris | Purge >30 hari setelah terbit |
| `usage.usage_minute` | ≤300.000 baris per hari | Partisi bulanan, retensi 90 hari |
| `usage_hour`, `usage_day` | ≤10.000 dan ≤500 baris per hari | Retensi 13 dan 24 bulan |

### 6.7 Retensi dan arsip

| Data | Retensi usulan | Status |
| --- | --- | --- |
| Audit | Daring minimal 2 tahun, lalu arsip terenkripsi | `[TBD]` kebijakan retensi (Rencana §9, minggu ke-30) |
| Usage per menit / jam / hari | 90 hari / 13 bulan / 24 bulan | Usulan (PRD §13.4) |
| Log Loki | 30 hari | Usulan |
| Metrik Prometheus | 30 hari | Usulan |
| Outbox | 30 hari setelah terbit | Keputusan teknis |
| Replika source cache | Tidak lebih lama dari yang disetujui di data contract | `[TBD]` per resource |

---

## 7. Rancangan Antarmuka dan Integrasi

### 7.1 Ketentuan umum API

| Aspek | Ketentuan |
| --- | --- |
| Gaya | REST/JSON UTF-8; data plane hanya `GET` |
| Versi | Path `/api/v1`; perubahan yang merusak menjadi `/api/v2`; deprecation memakai header `Deprecation` dan `Sunset` |
| Penamaan | Path jamak kebab-case; field snake_case; scope `<domain>.<resource>.<aksi>` |
| Autentikasi | Data plane: Bearer dari realm `apihub-clients`, audience `api-hub-data`. Management API: Bearer dari BFF, realm `apihub-portal`, audience `api-hub-management` |
| Galat | RFC 9457 `application/problem+json` dengan anggota tambahan `code` dan `request_id` (EV-R4); `detail` berbahasa Indonesia |
| Korelasi | `X-Request-ID` di setiap respons; `traceparent` diteruskan bila ada |
| Pagination | Kursor opak `cursor` + `page_size` (bawaan 20, maksimum per endpoint, umumnya 100); `meta.next_cursor` bernilai `null` di halaman terakhir; tanpa total record |
| Seleksi field | `fields=a,b` harus subset entitlement |
| Waktu | ISO 8601 UTC berakhiran `Z` |
| Kesegaran | `meta.data_as_of` di setiap respons daftar |
| Rate limit | `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`; 429 disertai `Retry-After` (EV-R3) |
| Cache | Respons data `Cache-Control: no-store`; `ETag` untuk katalog publik (R2) |
| Parameter | Allowlist ketat per endpoint; parameter tak dikenal ditolak 400 |
| Idempotensi | `POST` Management API yang membuat objek menerima header `Idempotency-Key` |

### 7.2 Daftar kontrak

**Data plane**

| ID | Operasi | Metode dan jalur | Wewenang | Rilis |
| --- | --- | --- | --- | --- |
| API-01 | Daftar publikasi | `GET /api/v1/publications` | `publication.records.read` + grant aktif | R0 |
| API-02 | Detail publikasi | `GET /api/v1/publications/{publication_id}` | Sama | R1 |
| API-03 | Metrik publikasi agregat | `GET /api/v1/publications/metrics` | `publication.metrics.read` | R1 (S) |
| API-04 | Daftar profil dosen | `GET /api/v1/employee/lecturers` | `employee.lecturer-profile.read` | R1 |
| API-05 | Detail profil dosen | `GET /api/v1/employee/lecturers/{lecturer_id}` | Sama | R1 |

**Management API** (prefiks `/management/v1`, hanya dapat dijangkau dari Portal dan jaringan manajemen)

| ID | Operasi | Metode dan jalur | Wewenang | Rilis |
| --- | --- | --- | --- | --- |
| API-20 | Profil saya | `GET /me` | Login | R1 |
| API-21 | Katalog | `GET /catalog`, `GET /catalog/{code}` | Login | R1 |
| API-22 | Aplikasi | `POST /applications`, `GET /applications`, `GET`/`PATCH /applications/{id}` | Developer; detail dan ubah hanya anggota (cek kepemilikan) | R1 |
| API-23 | Anggota aplikasi | `POST`/`DELETE /applications/{id}/members` | App Owner aplikasi itu | R1 |
| API-24 | Permohonan | `POST /applications/{id}/access-requests`; `GET`/`PATCH /access-requests/{id}`; `POST .../submit`, `.../cancel` | Anggota aplikasi | R1 |
| API-25 | Keputusan | `POST /access-requests/{id}/decisions` | Admin (kelengkapan); Data Owner domain terkait | R1 |
| API-26 | Grant | `GET /applications/{id}/grants`; `POST /grants/{id}/suspend`, `.../resume`, `.../revoke` | Anggota (baca); Admin, Operator, Data Owner domain (aksi) | R0 (aksi admin), R1 |
| API-27 | Credential | `GET /applications/{id}/credentials`; `POST .../reveal`, `.../rotate` | App Owner + *step-up* | R1 |
| API-28 | Usage | `GET /applications/{id}/usage` | Anggota | R1 |
| API-29 | Audit | `GET /audit-events` | Auditor, Admin; App Owner untuk aplikasinya | R1 |
| API-30 | Grant bootstrap | `POST /admin/bootstrap-grants` | `platform_admin` | R0 |

**Operasional.** `GET /api/health` di setiap layanan: 200 `{"status":"ok"}` bila dependensi wajib siap, 503 bila tidak, tanpa rincian. Dipakai runner, healthcheck container, health check upstream gateway, dan pengukuran TTFB. Di hostname data, rute ini diteruskan gateway ke Data Service tanpa token. `GET /metrics` hanya tersedia di port internal dan tidak dirutekan gateway.

### 7.3 Rincian API-01 — `GET /api/v1/publications`

Field dan klasifikasi di bawah adalah **draf data contract** yang harus disetujui Data Owner Publication sebelum R1.

**Parameter kueri**

| Parameter | Tipe | Batas | Keterangan |
| --- | --- | --- | --- |
| `organization_id` | Daftar kode dipisah koma | ≤20 kode, pola `^[A-Z0-9_-]{2,32}$` | Diiris dengan batas grant |
| `year_from`, `year_to` | Bilangan bulat | 1950–2100; `year_from` ≤ `year_to` | |
| `type` | Enum | `journal_article`, `conference_paper`, `book`, `book_chapter`, `patent`, `other` | |
| `updated_since` | Waktu ISO 8601 | Tidak di masa depan | Sinkronisasi inkremental konsumen |
| `fields` | Daftar nama field | ≤30 nama | Subset entitlement; selain itu 403 `FIELD_NOT_ENTITLED` |
| `cursor` | String | ≤512 karakter | Dari `meta.next_cursor` |
| `page_size` | Bilangan bulat | 1–100, bawaan 20 | |

Urutan hasil stabil berdasarkan kunci urut sistem sumber: pada mode langsung sumber tidak mengenal pseudonim yang dihitung Data Service, sehingga urutan `publication_id` tidak dapat dijamin. Kursor berisi versi format dan kunci urut terakhir, dienkripsi terautentikasi (AES-256-GCM) dan diikat ke client serta operasi, sehingga kursor yang diubah atau dipakai client lain ditolak 400 `INVALID_CURSOR` dan identifier alami sumber tidak terbaca konsumen (ADR-008). Batas grant diterapkan ulang di setiap halaman.

**Field resource `publications`**

| Field | Tipe | Klasifikasi usulan | Keterangan |
| --- | --- | --- | --- |
| `publication_id` | string | Publik | Pseudonim stabil berawalan `pub_` |
| `title` | string | Publik | |
| `publication_type` | enum | Publik | |
| `publication_year` | integer | Publik | Atribut batas (`gte`, `lte`) |
| `venue_name` | string | Publik | |
| `doi`, `url` | string, boleh null | Publik | |
| `indexing` | string[] | Publik | Misalnya `SINTA-2`, `Scopus-Q3` |
| `authors` | object[] | Internal | `display_name`, `lecturer_id` (pseudonim; null untuk penulis luar), `is_internal` |
| `organization_ids` | string[] | Internal | Atribut batas (`in`, cocok bila beririsan) |
| `updated_at` | datetime | Internal | |

**Contoh respons 200**

```json
{
  "data": [
    {
      "publication_id": "pub_k3m9q2x7v4b8n1c5d6f0",
      "title": "Optimasi Parameter Pemesinan CNC untuk Komponen Aluminium",
      "publication_type": "journal_article",
      "publication_year": 2026,
      "organization_ids": ["TRIN"],
      "updated_at": "2026-11-30T08:15:00Z"
    }
  ],
  "meta": {
    "page_size": 20,
    "next_cursor": "eyJ2IjoxLCJrIjoicHViX2szbTlxMng3djRiOG4xYzVkNmYwIn0.q7Wm2xR9tLc4",
    "data_as_of": "2026-12-07T03:00:00Z"
  },
  "request_id": "0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d0e"
}
```

**Contoh respons galat**

```json
{
  "type": "https://api.polman-bandung.ac.id/problems/insufficient-scope",
  "title": "Insufficient scope",
  "status": 403,
  "detail": "Token tidak memuat scope publication.records.read.",
  "code": "INSUFFICIENT_SCOPE",
  "request_id": "0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d0e"
}
```

Hostname pada `type` mengikuti keputusan DNS `[TBD-04]` dan diatur lewat konfigurasi.

**Katalog kode galat data plane**

| Status | `code` | Makna | Perilaku konsumen |
| --- | --- | --- | --- |
| 400 | `INVALID_PARAMETER`, `UNKNOWN_PARAMETER`, `INVALID_CURSOR` | Parameter salah, tidak dikenal, atau kursor rusak | Perbaiki request |
| 401 | `INVALID_TOKEN` | Token tidak ada, rusak, kedaluwarsa, issuer atau audience salah | Minta token baru; periksa konfigurasi |
| 403 | `INSUFFICIENT_SCOPE` | Scope token tidak mencukupi | Ajukan akses lewat portal |
| 403 | `NO_ACTIVE_GRANT`, `GRANT_INACTIVE` | Tidak ada grant, atau grant ditangguhkan, dicabut, kedaluwarsa | Hubungi App Owner atau ajukan perpanjangan |
| 403 | `ENVIRONMENT_MISMATCH` | Client sandbox memanggil produksi, atau sebaliknya | Pakai credential environment yang benar |
| 403 | `CLIENT_DISABLED` | Credential aplikasi dinonaktifkan, dicabut, atau masuk daftar tolak darurat | Hubungi App Owner atau admin platform |
| 403 | `FIELD_NOT_ENTITLED` | `fields` meminta field di luar entitlement | Ubah `fields` atau ajukan perubahan grant |
| 404 | `NOT_FOUND` | Record tidak ada atau di luar batas grant | – |
| 429 | `RATE_LIMITED`, `QUOTA_EXCEEDED` | Batas per menit atau kuota harian terlampaui | Hormati `Retry-After`; backoff eksponensial |
| 500 | `INTERNAL_ERROR` | Galat tak terduga | Retry terbatas; laporkan `request_id` |
| 502 | `UPSTREAM_ERROR` | Sumber mengembalikan data rusak atau galat | Retry terbatas |
| 503 | `UPSTREAM_UNAVAILABLE`, `POLICY_UNAVAILABLE` | Circuit sumber terbuka, atau kebijakan tidak dapat dipastikan | Hormati `Retry-After` |
| 504 | `UPSTREAM_TIMEOUT` | Sumber melewati batas waktu | Kurangi beban; jangan retry agresif |

### 7.4 Integrasi eksternal

| Sistem | Pola | Frekuensi | Penanganan kegagalan | Batas percobaan |
| --- | --- | --- | --- | --- |
| Keycloak Admin REST (realm `apihub-clients`) | Sinkron dari Worker | Per event dan rekonsiliasi 5 menit | Backoff; grant `provisioning_failed` + alert | 5 kali dalam ±4 menit |
| JWKS Keycloak | Tarik dan cache | Saat start, saat `kid` tak dikenal, dan di latar saat set berumur ≥10 menit | Set kunci terakhir tetap dipakai (*stale-if-error*) | Paling cepat 30 detik sekali, juga setelah gagal |
| Sistem sumber, mode langsung | Sinkron per request | Per request | Timeout, circuit breaker, 503/504 | 1 kali |
| Sistem sumber, mode replika | Tarik terjadwal | Sesuai data contract, misalnya tiap jam | Data lama tetap dilayani dengan `data_as_of` jujur; alert bila melewati SLA kesegaran | 5 kali, eksponensial |
| SMTP institusi | Asinkron lewat outbox | Per event | Diulang; notifikasi di portal tetap tampil | 5 kali dalam 1 jam |
| Identitas institusi | Broker oleh Keycloak | Per login | Login portal gagal; data plane tidak terdampak | – |

### 7.5 Peristiwa, pesan, dan kontrak snapshot

Outbox dikirim *at-least-once*; seluruh handler Worker wajib idempoten.

| ID | Peristiwa | Produsen | Konsumen | Jaminan |
| --- | --- | --- | --- | --- |
| EVT-01 | `access_request.submitted` | Management API | Worker (notifikasi admin dan Data Owner) | At-least-once |
| EVT-02 | `access_request.decided` | Management API | Worker (notifikasi pemohon) | At-least-once |
| EVT-03 | `grant.created` | Management API | Worker (provisioning) | At-least-once |
| EVT-04 | `grant.status_changed` | Management API, Worker | Worker (scope Keycloak, snapshot) | At-least-once |
| EVT-05 | `credential.rotation_requested`, `credential.status_changed` | Management API | Worker | At-least-once |
| EVT-06 | `policy.invalidate` (berisi `client_id`) | Management API, Worker | Semua replika Data Service | At-most-once (pub/sub); kehilangan pesan ditutup TTL L1 |
| EVT-07 | `usage.batch` (berisi `batch_id`) | Data Service | Worker | At-least-once (stream + ACK); duplikat ditolak `batch_id` |
| EVT-08 | `security.event` (berisi `event_id`, `client_id`, jenis, `request_id`) | Data Service | Worker (ke `audit_events` dengan aktor `client`) | At-least-once (stream + ACK); duplikat ditolak lewat `event_id` di tabel dedupe yang sama dengan batch usage |

**Kontrak `ClientPolicy` versi 1** (dibangun `packages/policy`, dibaca Data Service):

| Field | Tipe | Keterangan |
| --- | --- | --- |
| `schema_version` | integer | `1` |
| `client_id` | string | Sama dengan klaim `azp` |
| `application_id` | UUID | |
| `environment` | `sandbox` atau `production` | Harus sama dengan environment Data Service |
| `client_status` | `active`, `rotating`, `disabled`, `revoked` | Selain `active` dan `rotating`: 403 |
| `generation` | integer 64-bit | Monoton per client |
| `compiled_at` | datetime | |
| `limits` | `{ per_minute, per_day }` | Bawaan R1: 120 per menit, 50.000 per hari `[ASUMSI]` |
| `grants[]` | larik | Grant `active` dan `suspended` (yang ditangguhkan menghasilkan `GRANT_INACTIVE`) |
| `grants[].grant_id`, `product`, `status`, `valid_from`, `valid_until`, `scopes[]`, `policy_version` | | |
| `grants[].resources` | peta `kode_resource` → `{ fields[], constraints[] }` | `constraints[]` = `{ attribute, op, value }` |

---

## 8. Rancangan Keamanan

Kontrol keamanan dirancang sebagai bagian dari komponen, bukan lapisan tambahan. Bagian ini merangkum di mana setiap kontrol ditegakkan dan apa yang terjadi bila satu lapis salah konfigurasi.

### 8.1 Autentikasi

| Pihak | Mekanisme | Ketentuan |
| --- | --- | --- |
| Aplikasi konsumen | OAuth 2.0 *client credentials* ke realm `apihub-clients` | Satu client per aplikasi per environment. Secret dibangkitkan Keycloak. Access token JWT bertanda tangan asimetris, umur 300 detik, tanpa refresh token. |
| Pengguna portal | OIDC Authorization Code + PKCE S256 lewat BFF ke realm `apihub-portal` | Cookie sesi `HttpOnly`, `Secure`, `SameSite=Lax`; idle 30 menit, absolut 8 jam `[ASUMSI]`. Token tidak pernah sampai ke browser. Logout menghapus sesi BFF dan sesi Keycloak (*RP-initiated logout*). |
| Admin R0 dan operator | *Device Authorization Grant* lewat client `apihub-admin-cli` | Token beraudience `api-hub-management`, umur 300 detik. |
| Management API | Menerima Bearer dari BFF atau CLI admin | Tanda tangan diverifikasi lewat JWKS realm `apihub-portal`; `iss` persis, `aud` memuat `api-hub-management`, `exp`, `typ`. Token realm `apihub-clients` ditolak karena issuer berbeda. |
| Worker ke Keycloak | Client credentials, service account `apihub-provisioner` | Hanya mengelola client di realm `apihub-clients`; token memuat scope dan audience yang diwajibkan Admin REST API versi terpasang. |
| Management API ke Keycloak | Client credentials, service account `apihub-credential-issuer` | Hanya untuk *reveal* dan rotasi secret (§5.7). Dipisah dari provisioner agar audit dan pencabutannya terpisah, walaupun cakupan haknya sama. |
| Antarlayanan internal | Jaringan Docker terisolasi; TLS untuk lalu lintas lintas node; kredensial PostgreSQL dan Redis per layanan | Tidak ada endpoint internal tanpa autentikasi yang dapat dijangkau dari luar zona aplikasi. |

**Validasi token data plane** dilakukan dua kali dengan aturan yang sama, di gateway dan di Data Service (§5.1). Data Service menambahkan pemeriksaan yang tidak dapat dilakukan gateway: klaim `azp` harus sama dengan `client_id` snapshot, status client harus `active` atau `rotating`, umur token (`exp - iat`) ≤900 detik, dan algoritma harus termasuk allowlist sehingga `none` dan algoritma simetris ditolak.

**MFA dan *step-up*.** Peran `platform_admin`, `operator`, `data_owner`, dan `auditor` wajib MFA (OTP atau WebAuthn) sejak login lewat alur bersyarat Keycloak berdasarkan peran. Tindakan berisiko menuntut autentikasi ulang dengan MFA bila `auth_time` lebih tua dari 10 menit: *reveal* dan rotasi credential, suspend dan revoke grant, serta perubahan peran. BFF meminta *step-up* lewat parameter `acr_values` dan `max_age`. Management API memeriksa klaim `acr` dan `auth_time` pada endpoint tersebut dan mengembalikan 401 dengan `code` `STEP_UP_REQUIRED` bila belum terpenuhi.

**Perlindungan login.** Deteksi *brute force* Keycloak aktif: akun dikunci sementara setelah 5 kegagalan, dengan jeda yang bertambah `[ASUMSI]`. Endpoint token realm `apihub-clients` dibatasi per IP di gateway. Kegagalan autentikasi client tercatat sebagai event Keycloak dan dipantau (§11.5).

### 8.2 Otorisasi

**Titik penegakan.**

| Lapis | Yang ditegakkan | Bila lapis ini salah konfigurasi |
| --- | --- | --- |
| Gateway | Tanda tangan, `iss`, `exp`, audience, scope per rute, batas laju per IP | Data Service tetap menolak; selisih jumlah penolakan gateway dan Data Service dipantau |
| Data Service | Seluruh pemeriksaan token diulang, status client, grant aktif, environment, masa berlaku, kuota, batas baris, field | Penentu akhir data plane; dilindungi uji negatif wajib di CI (§12.2) |
| Keycloak | Token hanya memuat scope grant aktif (default scope per client, `fullScopeAllowed: false`) | Data Service tetap memeriksa grant di snapshot |
| BFF Portal | Guard di level layout per peran; menu yang tidak berwenang disembunyikan | Hanya kenyamanan; Management API tetap menolak |
| Management API | Peran dan kepemilikan di setiap endpoint, pemisahan tugas, *step-up* | Penentu akhir control plane |
| PostgreSQL | Hak minimum per role layanan; audit tanpa UPDATE dan DELETE | – |
| Redis | ACL per pengguna (§6.5) | – |

**Aturan Management API.**

1. **Tolak secara default.** Endpoint tanpa deklarasi kebijakan otorisasi membuat aplikasi gagal start, sama seperti metadata endpoint data (§5.1).
2. **Kepemilikan ditegakkan di lapisan data.** Repository aplikasi, permohonan, grant, credential, dan usage selalu menerima konteks pengguna dan memfilter berdasarkan keanggotaan. Objek milik aplikasi lain menghasilkan 404, bukan 403, agar keberadaannya tidak bocor.
3. **Peran tidak pernah diterima dari client.** Peran dibaca dari `user_roles` dan `app_memberships`, bukan dari token atau body request.
4. **Pemisahan tugas.** Pemohon dan anggota aplikasi pemohon tidak dapat memutus langkah approval permohonan itu, walaupun memegang peran `data_owner` atau `platform_admin`. Anggota aplikasi juga tidak dapat memulihkan (*resume*) grant aplikasinya sendiri; menangguhkan dan mencabut tetap boleh karena hanya mengurangi hak. Pengguna tidak dapat mengubah perannya sendiri.
5. **Data Owner terikat domain.** Keputusan hanya pada langkah dengan `domain_id` yang sesuai `user_roles.scope_id` yang masih berlaku.

**Matriks wewenang.** Notasi EV-R5: C buat, R baca, U ubah (termasuk *resume*), D nonaktifkan (suspend, revoke, disable), A putuskan. "Milik" berarti aplikasi tempat pengguna menjadi anggota.

| Objek | Developer | App Owner | Data Owner | Operator | Admin | Auditor | Executive Viewer |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Katalog dan data contract | R | R | R; A data contract domainnya | R | C, R, U | R | R |
| Aplikasi | C; R milik | R, U, D milik | R yang mengajukan ke domainnya | R | R, U, D | R | – |
| Anggota aplikasi | R milik | C, R, D milik | – | R | C, R, D | R | – |
| Permohonan akses | C; R, U milik selama `draft` atau `needs_revision` | C, R, U milik | R domainnya | R | R | R | – |
| Langkah approval | R milik | R milik | A domainnya | – | A kelengkapan | R | – |
| Grant | R milik | R milik | R, U, D domainnya | R; U dan D hanya suspend/resume | R, U, D | R | – |
| Credential | R metadata milik | R, U (*reveal*, rotasi) milik | – | D (disable) | D | R metadata | – |
| Usage | R milik | R milik | R agregat domainnya | R | R | R | R agregat |
| Audit | – | R milik | R domainnya | R | R | R | – |
| Peran pengguna | – | – | – | – | C, R, U, D | R | – |

### 8.3 Perlindungan data

| Aspek | Rancangan |
| --- | --- |
| Saat transit | TLS 1.2 ke atas (utama 1.3) di hostname publik, diterminasi di LB institusi atau APISIX `[TBD-04]`. Lalu lintas lintas node (gateway ke aplikasi, aplikasi ke PostgreSQL dan Redis) memakai TLS dengan CA internal `[TBD]`; koneksi PostgreSQL `sslmode=verify-full`. Di dalam satu node: jaringan Docker internal. HSTS di hostname publik. |
| Saat disimpan | Volume PostgreSQL, Redis, dan Loki di disk terenkripsi tingkat VM `[TBD]`. Backup PostgreSQL dienkripsi pgBackRest sebelum meninggalkan host. |
| Secret | Lihat inventaris di bawah. Tidak ada secret di image, repositori, atau log; pemindaian secret di CI memblokir merge. |
| Minimisasi | Field allowlist per grant (ADR-013). Field Terbatas membutuhkan entitlement khusus dan alasan pada permohonan. Field Rahasia tidak dibuka lewat API pada R0–R2. |
| Pseudonim | Identifier publik per domain (ADR-008). Kunci HMAC per domain adalah secret jangka panjang dengan salinan tersegel offline. |
| Log | Redaksi `Authorization`, `Cookie`, `Set-Cookie`, nilai parameter kueri, dan body. Log akses hanya mencatat metadata (§11.2). |
| Retensi | §6.7; ditetapkan final lewat kebijakan retensi (TBD-08). |

**Inventaris secret.**

| Secret | Disimpan di | Pemakai | Rotasi |
| --- | --- | --- | --- |
| Secret OAuth client konsumen | Keycloak saja; API HUB hanya menyimpan sidik jari | Aplikasi konsumen | Atas permintaan App Owner; wajib saat dugaan kebocoran |
| Secret client `api-hub-data` | Docker secret atau env server | APISIX | 12 bulan `[ASUMSI]` |
| Secret `apihub-provisioner` dan `apihub-credential-issuer` | Docker secret atau env server | Worker, Management API | 6 bulan `[ASUMSI]` |
| Password role PostgreSQL per layanan | Docker secret atau env server | Management API, Worker, Grafana, Keycloak | 12 bulan |
| Password pengguna ACL Redis | Docker secret atau env server | Data Service, Management API, Worker, Portal, CLI break-glass | 12 bulan |
| Kunci HMAC pseudonim per domain | Docker secret + salinan tersegel | Data Service | Tidak dirotasi; kebocoran berarti versi API baru (RT-11) |
| Kunci HMAC kursor | Docker secret | Data Service | 12 bulan; dua kunci berlaku 24 jam saat transisi |
| Kunci enkripsi sesi portal | Docker secret | Portal | 12 bulan; rotasi memaksa login ulang |
| Kredensial SMTP | Docker secret atau env server | Worker | Mengikuti Unit TI |
| `ADMIN_EMAIL`/`ADMIN_PASSWORD` dan admin bootstrap Keycloak | `.env` server | Seed esensial | Diganti setelah login pertama |
| Kunci enkripsi repositori backup | Pemegang kunci di luar operator harian | pgBackRest | Saat pemegang berganti |

Mekanisme penyimpanan final mengikuti ADR-005 (UT-05).

### 8.4 Keamanan aplikasi dan platform

| Kontrol | Rancangan |
| --- | --- |
| Validasi input | Skema `zod` per endpoint di `packages/contracts`. Parameter tak dikenal ditolak. Setiap string punya panjang maksimum yang sama dengan kolom basis data, misalnya `purpose` ≤2.000 karakter dan nama ≤160. Body Management API ≤64 KB; body lebih besar dijawab 400 `INVALID_BODY` karena katalog galat belum punya kode 413. URL data plane ≤4 KB di gateway. |
| Injeksi | Prisma dan SQL berparameter. Adapter membangun kueri sumber dari filter terstruktur, tidak dari string client. |
| SSRF | Adapter hanya memanggil *base URL* dari konfigurasi yang di-review; tidak ada URL dari input pengguna. |
| Header | Data plane: `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, HSTS; tanpa CORS karena hanya server ke server. Portal: CSP ketat dengan nonce, `frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` minimum, HSTS. |
| CSRF | Cookie `SameSite=Lax`; BFF menolak request yang mengubah data bila header `Origin` tidak sama dengan hostname portal. |
| Batas laju control plane | Management API 300 request per menit per pengguna; *reveal* dan rotasi 5 kali per jam per aplikasi `[ASUMSI]`. |
| Kontainer | Image Node 24 *slim*, pengguna non-root, sistem berkas root *read-only*, `no-new-privileges`, *capability* dilepas, batas memori dan CPU per layanan. |
| Rantai pasok | Lockfile wajib (`pnpm install --frozen-lockfile`); paket baru melewati review dan daftar blokir paket organisasi; Dependabot untuk pembaruan; pemindaian dependensi dan image di CI; SBOM per image. |
| Akses administratif | Konsol admin Keycloak, Grafana, Prometheus, dan port basis data hanya dari jaringan manajemen; akses server lewat SSH berkunci. |

### 8.5 Audit

Audit menjawab siapa melakukan apa, kapan, terhadap apa, dan dengan hasil apa, untuk setiap tindakan yang mengubah hak akses (FR-013, EV-S3).

| Kategori | Contoh `action` | Penulis |
| --- | --- | --- |
| Identitas dan peran | `user.role_granted`, `user.role_revoked` | Management API |
| Aplikasi | `application.created`, `application.member_added` | Management API |
| Permohonan dan approval | `access_request.submitted`, `approval.decided` | Management API |
| Grant | `grant.created`, `grant.activated`, `grant.suspended`, `grant.revoked`, `grant.expired` | Management API, Worker |
| Credential | `credential.provisioned`, `credential.revealed`, `credential.rotated`, `credential.disabled` | Management API, Worker |
| Katalog | `catalog.product_published`, `data_contract.approved` | Management API |
| Keamanan data plane | `security.constraint_violation`, `security.denied_burst` | Data Service lewat stream, ditulis Worker |
| Break-glass | `breakglass.deny_added`, `breakglass.deny_removed` | CLI (jurnal lokal), ditulis Worker |
| Sistem | `provisioning.failed`, `reconcile.drift_corrected`, `audit.chain_verified` | Worker |

Ketentuan:

- Audit ditulis dalam transaksi yang sama dengan perubahan data. Bila audit gagal ditulis, perubahan dibatalkan.
- Rantai hash (TBL-31) diverifikasi harian. Ekspor harian (NDJSON per hari beserta hash baris terakhirnya) dikirim ke penyimpanan terpisah yang tidak dapat diubah role aplikasi, sehingga penghapusan ekor rantai terdeteksi.
- Ekspor audit dari portal tercatat sebagai `audit.exported`.
- Batas yang diterima: superuser PostgreSQL tetap dapat menulis ulang seluruh rantai. Kontrolnya adalah deteksi (perbandingan dengan ekspor harian) dan pembatasan akses superuser, bukan pencegahan.
- Login portal, kegagalan login, dan permintaan token tercatat sebagai event Keycloak (retensi 30 hari) dan dikirim ke Loki.

### 8.6 Model ancaman ringkas

STRIDE untuk aset utama: data domain, hak akses, credential, dan jejak audit. Model ancaman lengkap disusun di F0 (Rencana §4.2) dan ditinjau setiap gate.

| ID | Ancaman | STRIDE | Kontrol utama | Sisa risiko |
| --- | --- | --- | --- | --- |
| AN-01 | Credential konsumen dicuri dan dipakai pihak lain | Spoofing | Token 300 detik, revocation ≤60 detik, rotasi, alert pola trafik per client | Penyalahgunaan sampai terdeteksi (RK-09) |
| AN-02 | Token portal dipakai di data plane, atau sebaliknya | Spoofing, Elevation | Realm, issuer, dan audience terpisah (NT-06) | Rendah |
| AN-03 | Client melonggarkan batas baris lewat parameter atau kursor | Information disclosure | Irisan filter, guard per record, kursor ber-HMAC (NT-03) | Bug pemetaan adapter; terdeteksi guard |
| AN-04 | Field baru dari sumber ikut terkirim | Information disclosure | Field Projector berbasis katalog (NT-04) | Rendah |
| AN-05 | Ekstraksi massal oleh client sah | Information disclosure | `page_size` maksimum, kuota harian, alert lonjakan; kuota record per grant (R2) | Dalam batas kuota |
| AN-06 | IDOR di Management API | Elevation | Filter kepemilikan di repository, 404 untuk objek milik aplikasi lain (NT-05) | Rendah |
| AN-07 | Snapshot kebijakan dipalsukan di Redis | Tampering | Redis tidak terekspos; ACL `ds` hanya membaca kunci kebijakan; password per layanan | Kompromi host Redis |
| AN-08 | Jejak audit diubah | Tampering, Repudiation | Append-only, rantai hash, ekspor harian | Superuser basis data (§8.5) |
| AN-09 | Credential provisioner bocor | Elevation | Hak minimum di realm `apihub-clients` saja, rotasi, alert perubahan client oleh selain provisioner | Dapat membuat client sampai terdeteksi |
| AN-10 | Banjir request ke data plane | Denial of service | Batas per IP di gateway, kuota per client, bulkhead per adapter | Serangan terdistribusi; butuh WAF `[TBD-04]` |
| AN-11 | Data Owner menyangkal keputusan | Repudiation | Audit dengan versi kebijakan, `auth_time`, IP sumber, MFA | Rendah |

### 8.7 Respons insiden dan break-glass

| Tahap (PRD §12.6) | Mekanisme |
| --- | --- |
| Deteksi | Alert §11.5: pelanggaran batas baris, lonjakan 401/403 per client, anomali volume, perubahan client Keycloak oleh selain provisioner |
| Penahanan | Suspend grant atau disable credential dari portal (efektif ≤60 detik). Bila control plane mati: daftar tolak darurat lewat CLI break-glass. Blokir IP atau rute lewat perubahan konfigurasi gateway darurat. Rotasi secret. |
| Investigasi | Telusur `request_id` di log gateway dan Data Service, audit, usage per client, event Keycloak |
| Pemulihan | Cabut entri daftar tolak, terbitkan credential baru, jalankan ulang uji negatif terkait |
| Pembelajaran | Tinjauan pasca insiden; notifikasi sesuai prosedur insiden data pribadi (Rencana §9) |

**CLI break-glass** (`apihub-breakglass`, dikemas di image Worker) memakai pengguna Redis `breakglass` yang hanya boleh mengubah `apihub:policy:v1:denylist` dan menerbitkan invalidasi. Setiap perintah wajib menyertakan alasan, menulis jurnal lokal yang kemudian dimasukkan Worker ke audit, dan mengirim notifikasi ke kanal operasi. Daftar tolak berlaku terlepas dari isi snapshot. Setiap pemakaian ditinjau dalam 2 hari kerja.

---

## 9. Rancangan Kinerja dan Keandalan

### 9.1 Target dan mekanisme

| Target | Angka | Mekanisme | Cara verifikasi |
| --- | --- | --- | --- |
| Overhead gateway + Data Service (NFR-02) | p95 ≤150 ms (R1), ≤100 ms (R2) pada 250 RPS | Tanpa basis data di jalur data; JWKS dan kebijakan di memori; kuota dalam satu *pipeline* Redis; usage diagregasi asinkron | LT-01; metrik `apisix_http_latency{type="apisix"}` ditambah durasi Data Service dikurangi durasi sumber |
| Overhead gateway saja (PoC ADR-001) | p95 ≤20 ms pada 250 RPS | Plugin minimum per rute; JWKS ter-cache | LT-02 |
| Availability data plane (NFR-01) | ≥99% (R1), ≥99,5% bulanan (R2) | Dua replika gateway dan Data Service; tidak bergantung pada control plane saat runtime | SLO §11.6 |
| Revocation (NFR-13) | ≤60 detik; tipikal ≤5 detik | Jalur cepat, invalidasi, L1 10 detik (ADR-003) | E2E-02; histogram `apihub_policy_propagation_seconds` |
| Provisioning (KPI) | ≤5 menit sejak approval final | Outbox relay tiap 1 detik; job idempoten | E2E-03; `apihub_provisioning_duration_seconds` |
| Kelengkapan usage | ≥99,9% request tercatat | Stream + ACK + dedupe batch | Perbandingan harian hitungan gateway dengan `usage_minute` |
| Waktu respons Management API | p95 ≤300 ms baca, ≤800 ms tulis `[ASUMSI]` | Indeks §6.3; tanpa panggilan sinkron ke Keycloak kecuali *reveal* dan rotasi | Metrik HTTP Management API |

### 9.2 Anggaran latency jalur data

Anggaran p95 per langkah pada 250 RPS, di luar waktu sistem sumber. Angka ini target uji beban, bukan hasil ukur.

| Langkah | Anggaran |
| --- | --- |
| Gateway: TLS, validasi JWT dengan kunci ter-cache, batas laju, routing | ≤20 ms |
| Jaringan gateway ke Data Service | ≤2 ms |
| Verifikasi ulang token | ≤2 ms |
| Resolusi kebijakan (L1; bila meleset, satu `GET` Redis) | ≤3 ms |
| Kuota (dua penghitung dalam satu *pipeline* Redis) | ≤3 ms |
| Keputusan akses, validasi parameter, filter efektif | ≤2 ms |
| Constraint Guard dan Field Projector untuk 100 record | ≤10 ms |
| Serialisasi dan amplop untuk 100 record | ≤10 ms |
| **Total overhead** | **≤52 ms**, cadangan ±48 ms terhadap target 100 ms |

### 9.3 Kapasitas dan skala

- **Beban acuan.** 10–50 RPS rata-rata, 100–250 RPS puncak, 25–50 aplikasi pada tahun pertama (PRD §6.1). Dengan batas bawaan 120 request per menit per client, 50 client yang semuanya mencapai batas menghasilkan ±100 RPS.
- **Skala horizontal.** Gateway, Data Service, Management API, Worker, dan Portal stateless sehingga dapat ditambah replika. Worker aman berjalan ganda berkat `SKIP LOCKED` dan *advisory lock*.
- **Redis.** Sekitar 3 operasi per request data (resolusi kebijakan saat L1 meleset, satu *pipeline* kuota, usage teragregasi), atau ±750 operasi per detik pada puncak: jauh di bawah kapasitas satu node.
- **PostgreSQL.** Hanya dipakai control plane dan Keycloak. Pool koneksi: 10 per replika Management API, 5 per replika Worker, 20 per node Keycloak; `max_connections` 100.
- **Ukuran awal** mengikuti Rencana §7.1 dan disahkan dari LT-01 di F4.
- **Ambang perancangan ulang:** >1.000 RPS berkelanjutan, >200 aplikasi aktif, snapshot >256 KB (ADR-003), atau ambang ADR-004 untuk usage.

### 9.4 Batas waktu

Batas waktu menurun dari luar ke dalam agar pemanggil luar tidak menunggu pekerjaan yang sudah ditinggalkan.

| Panggilan | Batas waktu |
| --- | --- |
| Client ke gateway (rute data) | Koneksi 2 detik; baca 8 detik |
| Anggaran total request di Data Service | 5 detik, tenggat dibawa ke adapter |
| Data Service ke sistem sumber | 3 detik per panggilan; 1 retry bila sisa anggaran >1 detik |
| Data Service ke Redis | Perintah 250 ms; koneksi 1 detik |
| Data Service ke JWKS | 2 detik; pengambilan dari request paling cepat 30 detik sekali, juga setelah gagal |
| Management API ke JWKS realm `apihub-portal` | 5 detik; aturan jeda sama dengan Data Service |
| BFF ke Management API | 10 detik |
| Management API ke PostgreSQL | `statement_timeout` 5 detik |
| Management API ke Keycloak (*reveal*, rotasi) | 5 detik |
| Worker ke PostgreSQL | `statement_timeout` 30 detik (job batch) |
| Worker ke Keycloak | 10 detik per panggilan |
| Worker ke SMTP | 10 detik |

### 9.5 Mode kegagalan

| Kegagalan | Perilaku | Deteksi | Pemulihan |
| --- | --- | --- | --- |
| Redis mati | Data Service melayani dari L1 ≤30 detik, lalu 503 `POLICY_UNAVAILABLE`. Kuota tidak dapat dihitung sehingga 503. Login portal terputus. | `RedisDown`, lonjakan 503 | Restart otomatis; AOF memulihkan isi |
| Isi Redis hilang (restart tanpa AOF, *flush*) | `policy:meta` hilang sehingga 503 sampai sinkron penuh selesai. Heartbeat **tidak** menulis meta sebelum sinkron penuh, agar client sah tidak terkena 403 `NO_ACTIVE_GRANT`. | `PolicyMetaMissing` | Worker menyinkronkan semua client dari PostgreSQL, baru kemudian menulis meta (RB-01) |
| PostgreSQL mati | Management API 503; Worker menunda job. Data Service tetap melayani dari snapshot sampai meta basi 15 menit. Karena Keycloak memakai klaster PostgreSQL yang sama, penerbitan token baru dapat gagal; dalam kondisi itu data plane efektif hanya bertahan ±5 menit (umur token), bukan 15 menit (RT-08). | `PostgresDown`, galat token Keycloak | Failover manual ke replika (RB-08, UT-07) |
| Keycloak mati | Token baru tidak terbit; token yang sudah terbit berlaku sampai kedaluwarsa. JWKS ter-cache di gateway (24 jam, `jwk_expires_in`) dan di Data Service serta Management API (*stale-if-error*, §5.1). Login portal gagal. Provisioning diulang kemudian. | `KeycloakDown` | Node kedua melayani; restart; rekonsiliasi setelah pulih |
| Worker mati | Jalur cepat tetap memperbarui kebijakan dan heartbeat tetap ditulis Management API. Provisioning, notifikasi, dan ingest usage tertunda; stream menumpuk sampai batas, lalu entri tertua terbuang dan dihitung. | `OutboxStale` (>60 detik), `WorkerDown` | Restart; outbox diproses ulang secara idempoten |
| Management API mati | Portal tidak dapat mengubah apa pun; data plane tidak terdampak; heartbeat tetap ditulis Worker | `ManagementApiDown` | Restart; replika kedua |
| Sistem sumber lambat atau mati | 504 `UPSTREAM_TIMEOUT` atau 503 `UPSTREAM_UNAVAILABLE` dengan `Retry-After`; adapter lain tidak terdampak (bulkhead) | `UpstreamCircuitOpen`, latency sumber | Otomatis saat circuit setengah terbuka berhasil |
| Sumber mengirim data rusak | Record tidak valid dibuang dan dihitung; >10% halaman menghasilkan 502 `UPSTREAM_ERROR` | `UpstreamInvalidRecords` | Koordinasi dengan System Owner (RK-12) |
| Satu replika Data Service mati | Health check aktif gateway mengeluarkan node; kapasitas tinggal setengah | `DataServiceReplicaDown` | Restart otomatis |
| Satu node gateway mati | LB institusi mengeluarkan node `[TBD-04]` | Probe eksternal | Restart; node kedua melayani |
| Node gateway baru di-restart saat beban penuh | Cache discovery dan JWKS kosong; request yang datang bersamaan sebelum cache terisi mengambil JWKS sendiri-sendiri. Latensi melonjak beberapa ratus milidetik sampai detik, sesekali token sah ditolak 401 (PoC ADR-001, temuan T-5). | Lonjakan 401 gateway dan request JWKS ke Keycloak | Restart bergilir: node dikeluarkan dari LB, dipanaskan dengan satu request bertoken sah, lalu dimasukkan kembali |
| Pesan invalidasi hilang | Snapshot lama dipakai paling lama sampai L1 kedaluwarsa (10 detik, maksimum 30) | Histogram propagasi | Otomatis |
| Rotasi kunci penanda tangan Keycloak | Kunci lama dan baru diterbitkan bersama di JWKS; `kid` baru memicu pengambilan ulang. Gateway tetap menerima kunci yang dipensiunkan sampai 24 jam (`jwk_expires_in`); Data Service menolaknya setelah cache-nya diperbarui (≤10 menit). | `JwksRefreshFailed` | RB-04: tambah kunci, tunggu ≥ umur cache, pensiunkan kunci lama. Kunci bocor: hapus kunci di Keycloak, lalu restart bergilir node gateway (muat ulang konfigurasi tidak mengosongkan cache). |
| Jam server menyimpang | Toleransi 30 detik pada `exp`/`nbf`; selisih lebih besar membuat token ditolak | `ClockSkew` (>2 detik) | NTP wajib di semua node |
| Disk observability penuh | Metrik dan log baru hilang; layanan data tidak terdampak | `DiskUsageHigh` (>80%) | Retensi, perluasan disk |

### 9.6 Backup dan pemulihan bencana

| Komponen | Strategi | Target sampai BIA (TBD-06) |
| --- | --- | --- |
| PostgreSQL (control plane dan Keycloak) | pgBackRest: *full* mingguan, *differential* harian, arsip WAL berkelanjutan (`archive_timeout` 60 detik) ke repositori terenkripsi di host terpisah; ditambah replika streaming | RPO ≤15 menit, RTO ≤4 jam `[ASUMSI]` |
| Konfigurasi (realm, rute gateway, dashboard, alert, Compose) | Repositori git; ekspor realm Keycloak terjadwal sebagai pembanding | Commit terakhir |
| Redis | Tidak di-backup; dibangun ulang lewat sinkron penuh | ≤10 menit setelah PostgreSQL pulih |
| Secret | Mengikuti ADR-005; salinan tersegel untuk kunci HMAC pseudonim | – |
| Ekspor audit harian | Penyimpanan terpisah; retensi mengikuti kebijakan | – |
| Loki dan Prometheus | Tidak di-backup; hilangnya riwayat operasional diterima | – |

Uji restore: sekali di staging sebelum R1 (restore PostgreSQL, impor realm, sinkron penuh Redis, lalu E2E-01), kemudian tiap kuartal mulai R2 (DR-01). Target ini lebih ketat dari baseline PRD (RPO ≤4 jam, RTO ≤8 jam).

---

## 10. Rancangan Penyebaran dan Infrastruktur

### 10.1 Topologi produksi

*Gambar 13 — Penyebaran produksi (R1–R2)*

```mermaid
%%{init: {'theme':'base', 'themeVariables': {'primaryColor':'#E8F0F8','primaryTextColor':'#0F2742','primaryBorderColor':'#1F4E79','lineColor':'#5B6B7A','secondaryColor':'#E6F4F1','tertiaryColor':'#F7F7F5','fontFamily':'Segoe UI, Arial, sans-serif'}}}%%
flowchart TB
    LB["Load balancer dan TLS institusi<br/><i>TBD-04</i>"]
    subgraph dmz["Zona DMZ"]
        G1["gw-1<br/><i>APISIX</i>"]
        G2["gw-2<br/><i>APISIX</i>"]
    end
    subgraph appz["Zona aplikasi"]
        A1["app-1<br/><i>Data Service, Management API,<br/>Worker, Portal</i>"]
        A2["app-2<br/><i>Data Service, Management API,<br/>Worker, Portal</i>"]
        K1["kc-1<br/><i>Keycloak</i>"]
        K2["kc-2<br/><i>Keycloak</i>"]
    end
    subgraph dataz["Zona data"]
        PG1[("pg-1<br/>PostgreSQL primary")]
        PG2[("pg-2<br/>PostgreSQL replika")]
        RD1[("redis-1<br/>Valkey")]
    end
    subgraph opsz["Zona observability dan manajemen"]
        OB["obs-1<br/><i>Prometheus, Alertmanager,<br/>Loki, Grafana</i>"]
    end
    BK[("Repositori backup<br/>terenkripsi, lokasi terpisah")]
    SRC["Sistem sumber<br/><i>zona integrasi</i>"]
    LB --> G1 & G2
    G1 & G2 --> A1 & A2
    G1 & G2 --> K1 & K2
    A1 & A2 --> RD1
    A1 & A2 -->|"hanya Management API dan Worker"| PG1
    K1 & K2 --> PG1
    PG1 -.->|"replikasi streaming"| PG2
    PG1 -.->|"backup dan WAL"| BK
    A1 & A2 -->|"adapter"| SRC
    OB -.->|"metrik dan log"| A1 & A2
    classDef box fill:#2C6FAC,color:#FFFFFF,stroke:#1F4E79
    classDef store fill:#2E7D6B,color:#FFFFFF,stroke:#1D5246
    classDef ext fill:#F2F4F7,color:#1F2933,stroke:#9AA5B1
    class G1,G2,A1,A2,K1,K2,OB box
    class PG1,PG2,RD1,BK store
    class LB,SRC ext
```

Setiap node menjalankan proyek Compose `apihub-prod` dengan profil sesuai perannya (`gateway`, `app`, `keycloak`, `data`, `obs`), dipilih lewat `COMPOSE_PROFILES` di `.env` node. Staging dan pilot sementara dapat menjalankan semua profil di satu node. Data Service berada di node `app` tetapi tidak memegang kredensial PostgreSQL.

| Node | Jumlah | Isi | Catatan |
| --- | --- | --- | --- |
| gw | 2 | APISIX | Di belakang LB institusi `[TBD-04]`; berkas konfigurasi identik |
| app | 2 | Data Service, Management API, Worker, Portal | Gateway menyeimbangkan dua replika Data Service dengan health check aktif |
| kc | 2 | Keycloak | Klaster dua node dengan cache terdistribusi bawaan Keycloak |
| pg | 2 | PostgreSQL primary dan replika streaming | Basis data `apihub` dan `keycloak` terpisah dengan role terpisah |
| redis | 1, ditambah replika dan Sentinel di R2 | Valkey dengan AOF | UT-01 |
| obs | 1 | Prometheus, Alertmanager, Loki, Grafana | Grafana Alloy berjalan di setiap node untuk mengirim log |
| Backup | – | Repositori pgBackRest dan ekspor audit | Host atau lokasi terpisah |

### 10.2 Environment

Dua jenis environment dibedakan: **environment infrastruktur** milik tim dan **environment produk** yang dipilih aplikasi konsumen.

| Environment infrastruktur | Tujuan | Data | Cara jalan |
| --- | --- | --- | --- |
| dev | Pengembangan lokal | Sintetis dari Mock Source | Infrastruktur di Compose, aplikasi di host dengan *watch* |
| demo | Showcase dan uji manual | Sintetis realistis dan akun contoh | Semua layanan di Compose dengan build produksi, `apihub-demo` |
| ci | Integrasi, E2E, uji negatif | Sintetis berbenih tetap | Compose di runner CI |
| staging | Pra-produksi, uji rilis, uji restore | Sintetis, atau tersamarkan yang disetujui | Server staging, `apihub-prod` dengan semua profil |
| production | Layanan resmi | Data sumber asli | Server produksi, `apihub-prod` per node |

| Environment produk | Arti | Rilis |
| --- | --- | --- |
| `production` | Client memanggil hostname data produksi dan mendapat data sumber asli | R1 |
| `sandbox` | Client memanggil hostname sandbox yang dilayani deployment Data Service kedua di platform produksi dengan adapter data sintetis (FR-015). Kebijakan, Keycloak, dan portal sama. | R2 |

Credential selalu terikat ke satu environment produk. Data Service menolak snapshot yang `environment`-nya berbeda dengan 403 `ENVIRONMENT_MISMATCH`.

### 10.3 Runner, Compose, dan port

- `run.sh` dan `run.bat` di root dengan subcommand baku: `up`, `down`, `restart`, `status`, `logs`, `reset`, `doctor`, `help`, `demo`, `demo-down`, `demo-reset`, `deploy`/`prod`, `prod-logs`, `prod-down`, `prod-restart`. Tanpa argumen: setup penuh lalu dev lokal dengan data demo.
- `COMPOSE_PROJECT_NAME` `apihub-demo` dan `apihub-prod` dengan volume, jaringan, nama container, dan port berbeda sehingga keduanya dapat berjalan di satu host tanpa bercampur.
- `restart: unless-stopped` di **semua** service Compose, termasuk PostgreSQL, Valkey, Keycloak, dan observability. CI memeriksa aturan ini.
- `deploy` menjalankan migrasi dan seed esensial lewat entrypoint, memperingatkan bila secret masih bernilai contoh dari `.env.example`, lalu menjalankan layanan secara *detached*.
- Seed demo (aplikasi, grant, akun contoh, data Mock Source) hanya dipanggil `demo`.
- Healthcheck setiap container memakai `/api/health`.

**Port host** (usulan; diperiksa `doctor` dan ditetapkan saat scaffold):

| Layanan | dev | demo | prod |
| --- | --- | --- | --- |
| Gateway (hostname data dan portal) | 18080 | 18180 | 18280, di belakang LB `[TBD-04]` |
| Keycloak (konsol admin, hanya `127.0.0.1`) | 18081 | 18181 | 18281 |
| Portal (R1; akses langsung untuk pengembangan) | 18082 | lewat gateway | lewat gateway |
| Management API | 18083 | tidak diekspos | tidak diekspos |
| Data Service | 18084 | tidak diekspos | tidak diekspos |
| Mock Source | 18085 | tidak diekspos | tidak ada |
| Grafana (hanya `127.0.0.1`) | 18090 | 18190 | 18290 |
| PostgreSQL | `127.0.0.1:15432` | tidak diekspos | tidak diekspos |
| Valkey | `127.0.0.1:16379` | tidak diekspos | tidak diekspos |

### 10.4 Pipeline CI/CD

| Tahap | Isi | Blokir merge |
| --- | --- | --- |
| Statis | Lint (termasuk batas impor ADR-010), typecheck, format | Ya |
| Unit | Unit test; cakupan `packages/policy` dan modul otorisasi (§12.4) | Ya |
| Kontrak | Lint OpenAPI, deteksi perubahan merusak terhadap versi terbit, `apisix.yaml` sama dengan hasil pembangkitan ulang | Ya |
| Keamanan | SAST, pemindaian dependensi, deteksi secret | Ya untuk *critical*/*high* |
| Integrasi dan negatif | Stack Compose `ci`: PostgreSQL, Valkey, Keycloak (impor realm), APISIX, Mock Source; suite E2E dan NT | Ya |
| Image | Build image per deployable, pemindaian image, SBOM, cek non-root, cek `restart: unless-stopped` | Ya untuk *critical* |
| Rilis | Tag semver; image ditandai digest dan didorong ke registry `[TBD]` | – |
| Deploy | Operator menjalankan `./run.sh deploy` di server dengan tag image tertentu setelah persetujuan perubahan; staging lebih dulu, produksi setelah uji asap staging lulus | – |

Deploy sengaja tidak otomatis dari CI ke server: server berada di jaringan institusi, dan setiap perubahan produksi membutuhkan persetujuan (PRD §14.4).

### 10.5 Konfigurasi dan secret

- Konfigurasi lewat variabel environment yang divalidasi skema saat start. Nilai tidak valid membuat layanan gagal start dengan pesan yang jelas.
- `.env.example` memuat semua kunci dengan nilai contoh yang jelas tidak aman. `.env` tidak pernah di-commit.
- Secret dibaca dari Docker secrets (berkas) bila ada, lalu dari variabel environment (UT-05).
- Konfigurasi per environment produk (hostname, environment Data Service, adapter aktif) adalah konfigurasi deploy, bukan kode.

### 10.6 Jaringan

| Dari | Ke | Port | Catatan |
| --- | --- | --- | --- |
| Internet atau kampus | LB institusi | 443 | Akses luar kampus `[TBD-04]` |
| LB | gw | port gateway | Hanya dari LB |
| gw | app (Data Service, Portal) | port internal | TLS lintas node |
| gw | kc | 8080 | Endpoint token, JWKS, login |
| app | redis | 6379 | TLS, ACL |
| app (Management API, Worker) | pg | 5432 | TLS `verify-full` |
| app (Management API, Worker) | kc | 8080 | Admin REST API |
| app (Data Service) | Sistem sumber | sesuai sumber | Allowlist per adapter |
| kc | pg | 5432 | Basis data `keycloak` |
| app (Worker) | SMTP institusi | 587 | STARTTLS |
| obs | semua node | port metrik, port manajemen Keycloak 9000 | Hanya jaringan manajemen |
| Jaringan manajemen | Konsol Keycloak, Grafana, SSH | – | VPN atau jaringan admin institusi |

Arah lain ditolak firewall. Data Service tidak memiliki rute ke PostgreSQL.

---

## 11. Observabilitas dan Operasi

### 11.1 Metrik

Layanan NestJS mengekspor metrik Prometheus berawalan `apihub_` di port internal. Label tidak pernah memuat data pribadi atau nilai parameter.

| Metrik | Jenis | Label utama | Untuk |
| --- | --- | --- | --- |
| `apihub_http_requests_total` | counter | `service`, `route`, `method`, `status`, `code` | Trafik, galat, SLO |
| `apihub_http_request_duration_seconds` | histogram | `service`, `route` | Latency |
| `apihub_upstream_request_duration_seconds` | histogram | `adapter`, `outcome` | Latency sumber; pengurang overhead |
| `apihub_upstream_circuit_state` | gauge | `adapter` | Circuit breaker |
| `apihub_policy_resolution_total` | counter | `source` (`l1`, `redis`), `outcome` | Efektivitas cache |
| `apihub_policy_meta_age_seconds` | gauge | – | Umur heartbeat |
| `apihub_policy_propagation_seconds` | histogram | – | Waktu dari `compiled_at` sampai snapshot dipakai |
| `apihub_authz_denied_total` | counter | `code`, `client_id` | Penolakan per client |
| `apihub_constraint_violation_total` | counter | `resource` | Harus selalu nol |
| `apihub_quota_rejected_total` | counter | `client_id`, `window` | Kuota |
| `apihub_usage_dropped_total` | counter | `reason` | Kelengkapan usage |
| `apihub_outbox_oldest_pending_seconds` | gauge | – | Kesehatan jalur terjamin |
| `apihub_outbox_dead_total` | counter | `event_type` | Event gagal permanen |
| `apihub_provisioning_duration_seconds` | histogram | `outcome` | KPI provisioning |
| `apihub_reconcile_drift_detected_total` | counter | `kind` | Drift Keycloak dan Redis |
| `apihub_audit_chain_verify_failures_total` | counter | – | Integritas audit |
| `apihub_jwks_refresh_total` | counter | `outcome` (`success`, `failure`; diekspor 0 sejak start) | Rotasi kunci, Keycloak tidak terjangkau |

Label `client_id` hanya dipakai pada metrik penolakan dan kuota; kardinalitasnya sama dengan jumlah client (beberapa ratus). Metrik lain berasal dari APISIX (`apisix_http_status`, `apisix_http_latency`, `apisix_bandwidth`), Keycloak (port manajemen), serta exporter node, PostgreSQL, dan Redis.

### 11.2 Log

- JSON terstruktur (`pino`) ke stdout, dikumpulkan Grafana Alloy ke Loki.
- Field wajib: `time`, `level`, `service`, `version`, `request_id`, `trace_id` bila ada, `msg`. Log akses data plane menambah `client_id`, `application_id`, `route`, `status`, `code`, `duration_ms`, `upstream_ms`, `bytes_out`, dan `policy_generation`.
- Redaksi dilakukan di logger, bukan di kolektor: header `Authorization`, `Cookie`, `Set-Cookie`, nilai parameter kueri, body request dan respons. Uji otomatis memastikan token sintetis tidak pernah muncul di log (bagian dari NT-04).
- Level bawaan `info`; `debug` hanya di dev.
- Retensi 30 hari (§6.7).

### 11.3 Tracing

R0–R1 memakai `X-Request-ID` dari gateway sampai log adapter, dan meneruskan `traceparent` ke sistem sumber bila ada. Tracing terdistribusi dengan OpenTelemetry ditunda ke R2 (UT-02) karena korelasi lewat `request_id` cukup untuk empat layanan.

### 11.4 Dashboard

| Dashboard | Isi | Pemirsa | Rilis |
| --- | --- | --- | --- |
| Operasi platform | RPS, latency dan overhead, 4xx/5xx per `code`, kesehatan sumber, circuit, umur kebijakan, outbox | Tim, operator | R0 |
| Keamanan | Penolakan per `code` dan client, pelanggaran batas, lonjakan 401/403, event break-glass | Tim, keamanan | R1 |
| Provisioning dan tata kelola | Waktu provisioning, kegagalan, drift, permohonan tertunda per domain, grant yang akan kedaluwarsa | Admin | R1 |
| Usage aplikasi | Trafik, endpoint, galat, latency, kuota per aplikasi; tampil di portal dari skema `usage` | App Owner | R1 |
| Eksekutif | Adopsi, aplikasi aktif, penggunaan per domain, availability; agregat tanpa data pribadi | Pimpinan | R2 |

### 11.5 Alert

| Alert | Kondisi | Tingkat |
| --- | --- | --- |
| `DataPlaneErrorBudgetBurn` | Laju pembakaran anggaran galat availability >14× dalam 1 jam atau >6× dalam 6 jam | P1 |
| `ConstraintViolation` | `apihub_constraint_violation_total` bertambah | P1, keamanan |
| `AuditChainBroken` | Verifikasi harian gagal | P1, keamanan |
| `RedisDown` | Redis tidak terjangkau selama 1 menit | P1 |
| `PolicyMetaStale` | Umur heartbeat >5 menit (P2) atau >10 menit (P1) | P1/P2 |
| `PolicyMetaMissing` | Kunci `policy:meta` tidak ada | P1 |
| `OutboxStale` | Event tertua belum terbit >60 detik (P2) atau >5 menit (P1) | P1/P2 |
| `ProvisioningFailed` | Ada grant `provisioning_failed` | P2 |
| `ReconcileDrift` | Drift terdeteksi | P2 |
| `UpstreamCircuitOpen` | Circuit adapter terbuka >2 menit | P2 |
| `JwksRefreshFailed` | Pengambilan JWKS gagal ≥3 kali dalam 10 menit pada satu layanan | P2 |
| `KeycloakAdminChangeOutsideWorker` | Event admin Keycloak di realm `apihub-clients` oleh selain provisioner atau credential issuer | P2, keamanan |
| `DeniedBurst` | 401/403 satu client >5× rata-rata 7 hari dalam 15 menit | P3, keamanan |
| `OverheadLatencyHigh` | p95 overhead melewati target selama 15 menit | P3 |
| `UsageDropped` | `apihub_usage_dropped_total` bertambah | P3 |
| `CertificateExpiry` | Sertifikat berakhir dalam <14 hari | P2 |
| `BackupFailed` | Backup atau arsip WAL gagal | P2 |
| `DiskUsageHigh` | Disk >80% | P3 |

P1 ditangani segera dalam jam dukungan dan dikirim lewat surel serta kanal chat tim `[TBD]`; P2 pada hari kerja yang sama; P3 ditinjau mingguan. Model on-call setelah GA mengikuti Rencana §14.

### 11.6 SLO

| SLI | Definisi | Target |
| --- | --- | --- |
| Availability data plane | Request yang tidak berakhir 5xx karena API HUB dibagi seluruh request. Galat karena sumber (`UPSTREAM_*`) dikecualikan; `POLICY_UNAVAILABLE` dihitung sebagai galat. | ≥99,5% bulanan (R2); ≥99% (R1) |
| Overhead latency | p95 overhead gateway + Data Service | ≤100 ms (R2); ≤150 ms (R1) |
| Revocation | p99 `apihub_policy_propagation_seconds` | ≤60 detik |
| Provisioning | p95 approval final sampai grant `active` | ≤5 menit |
| Kelengkapan usage | Hitungan `usage_minute` dibanding hitungan gateway per hari | ≥99,9% |

SLO ditinjau bulanan bersama laporan KPI (Rencana §12).

### 11.7 Runbook dan operasi

Runbook disimpan di `docs/runbook/` dan dirujuk dari setiap alert.

| ID | Runbook |
| --- | --- |
| RB-01 | Redis tidak tersedia atau isinya hilang; sinkron penuh |
| RB-02 | Kebijakan basi karena heartbeat berhenti |
| RB-03 | Pencabutan darurat lewat CLI break-glass |
| RB-04 | Rotasi kunci penanda tangan Keycloak |
| RB-05 | Provisioning gagal dan retry manual |
| RB-06 | Drift Keycloak atau gateway |
| RB-07 | Circuit adapter terbuka |
| RB-08 | Failover dan restore PostgreSQL |
| RB-09 | Rantai hash audit putus |
| RB-10 | Credential konsumen diduga bocor |
| RB-11 | Rilis dan rollback |

Sebelum GA: model dukungan tiga tingkat dan tinjauan SLO bulanan (EV-S10, Rencana §14).

---

## 12. Strategi Pengujian

### 12.1 Tingkat pengujian

| Tingkat | Cakupan | Lingkungan | Kapan |
| --- | --- | --- | --- |
| Unit | `packages/policy` (kompilator, evaluator, irisan batas), guard, projector, validasi parameter, kursor, state machine, idempotensi handler | Proses | Setiap commit |
| Integrasi | Data Service dengan Valkey dan Keycloak; Management API dengan PostgreSQL; Worker dengan Keycloak, PostgreSQL, dan Valkey; trigger audit; migrasi | Compose `ci` | Setiap PR |
| Kontrak | Lint OpenAPI, perubahan merusak, respons sesuai skema; adapter terhadap Mock Source dan rekaman respons sumber asli yang telah disamarkan | Proses, Compose | Setiap PR |
| E2E | Lewat gateway sungguhan dengan token Keycloak sungguhan | Compose `ci`, staging | Inti di setiap PR; lengkap sebelum rilis |
| Negatif keamanan | Suite NT (§12.2) | Compose `ci` | Setiap PR; memblokir merge |
| Resiliensi | Mematikan atau memperlambat dependensi (Toxiproxy, menghentikan container) | Compose `ci` terjadwal, staging | Mingguan dan sebelum rilis |
| Beban | k6 dengan profil 250 RPS | Staging berukuran produksi | Sebelum R1 (acuan), F4 (penerimaan) |
| Portal | Playwright untuk alur utama; pemeriksaan aksesibilitas otomatis axe-core dengan target WCAG 2.2 AA | Compose `ci` | Setiap PR (R1) |
| Keamanan eksternal | Uji penetrasi independen | Staging | Sebelum GA, lalu tahunan |
| DR | Restore dan sinkron penuh | Staging | Sekali sebelum R1, lalu tiap kuartal |

### 12.2 Katalog uji kunci

| ID | Skenario | Harapan | Rilis |
| --- | --- | --- | --- |
| E2E-01 | Client dengan grant aktif `publication.records.read` meminta token lalu memanggil `GET /api/v1/publications` lewat gateway | 200, amplop standar, `X-Request-ID`, header `RateLimit-*`, hanya field yang di-entitle | R0 |
| E2E-02 | Admin mencabut grant; client memanggil ulang dengan token lama yang masih berlaku | 403 dalam ≤60 detik; waktu diukur dan dilaporkan | R0 |
| E2E-03 | Daftar aplikasi, ajukan akses dua domain, dua Data Owner setuju, credential terbit, *reveal*, panggil API, usage tampil | Approved hanya setelah keduanya setuju; credential ≤5 menit; secret tampil sekali | R1 |
| E2E-04 | Rotasi secret selama client memanggil API terus-menerus | Tanpa galat; secret lama berhenti setelah masa transisi | R1 |
| NT-01 | Token kedaluwarsa, `nbf` di masa depan, issuer lain, audience lain, tanda tangan diubah, `alg` `none` atau `HS256`, tanpa `azp`, umur >900 detik | 401 `INVALID_TOKEN` di gateway **dan** di Data Service bila dipanggil langsung | R0 |
| NT-02 | Scope kurang; tanpa grant; grant suspended; client disabled | 403 dengan `code` sesuai katalog galat | R0 |
| NT-03 | Grant dengan batas `organization_ids in [TRIN]`: parameter `organization_id=TMS`, kombinasi parameter, kursor diubah, `GET` by id record TMS | 200 kosong; 400 `INVALID_CURSOR`; 404; tidak pernah ada record TMS | R1 |
| NT-04 | Untuk setiap resource: field respons ⊆ entitlement; `fields` di luar entitlement; sumber mengirim field baru; log tidak memuat token | Uji berbasis properti; 403 `FIELD_NOT_ENTITLED`; field baru tidak lolos | R0 (dasar), R1 (setiap resource) |
| NT-05 | Pengguna aplikasi A mengakses aplikasi, permohonan, grant, credential, atau usage milik aplikasi B | 404 | R1 |
| NT-06 | Token realm portal dipakai ke data plane; token data plane dipakai ke Management API | 401 | R0 |
| NT-07 | Parameter tak dikenal, `page_size` >100, `year_from` > `year_to`, string terlalu panjang | 400 dengan `code` sesuai | R0 |
| NT-08 | Credential sandbox memanggil hostname produksi | 403 `ENVIRONMENT_MISMATCH` | R2 |
| NT-09 | Pemohon atau anggota aplikasi memutus approval permohonannya sendiri | 403 | R1 |
| NT-10 | Melebihi batas per menit dan kuota harian | 429, `Retry-After`, `RateLimit-*` benar | R1 |
| RS-01 | Redis dihentikan saat beban berjalan | Melayani dari L1 ≤30 detik lalu 503 `POLICY_UNAVAILABLE`; pulih otomatis | R1 |
| RS-02 | PostgreSQL dan Management API dihentikan | Data plane tetap melayani; setelah 15 menit 503 | R1 |
| RS-03 | Sumber lambat lalu mati | 504, lalu 503 dengan `Retry-After`; adapter lain normal | R0 |
| RS-04 | Keycloak dihentikan | Token yang sudah terbit tetap diterima sampai kedaluwarsa | R1 |
| RS-05 | Rotasi kunci penanda tangan Keycloak saat beban berjalan | Tidak ada 401 karena kunci tak dikenal | R0 (PoC ADR-001) |
| RS-06 | Worker dimatikan di tengah provisioning lalu dinyalakan lagi | Tidak ada client ganda; grant akhirnya `active` | R1 |
| LT-01 | 250 RPS selama 15 menit | p95 overhead ≤150 ms (R1) atau ≤100 ms (R2); galat <0,1% | R1 (acuan), R2 |
| LT-02 | Gateway saja, 250 RPS | p95 overhead ≤20 ms | PoC ADR-001 |
| DR-01 | Restore PostgreSQL dan realm di lingkungan terpisah, sinkron penuh Redis, jalankan E2E-01 | Lulus dalam RTO | R1 (staging), R2 |

Matriks FR/NFR → kriteria penerimaan → uji → hasil terakhir dipelihara di `docs/traceability.md` (EV-S6) dan menjadi bukti setiap gate.

### 12.3 Data uji

- Mock Source membangkitkan data sintetis Publication dan Employee dengan benih tetap: sekitar 5.000 publikasi dari 12 unit dan 400 dosen, termasuk kasus tepi (penulis luar, publikasi lintas unit, field kosong).
- Rekaman respons sumber asli hanya dipakai setelah disamarkan dan disetujui Data Owner.
- Data produksi tidak pernah disalin ke dev, demo, CI, atau staging.

### 12.4 Kriteria lulus

- Seluruh suite NT dan E2E inti lulus untuk setiap merge.
- Cakupan baris ≥90% dan cabang ≥85% untuk `packages/policy`, `packages/jwks`, serta modul `auth`, `policy`, `access`, `query`, dan `guard` Data Service; ≥70% untuk modul lain `[ASUMSI]`.
- Setiap perubahan otorisasi disertai uji negatif baru (Rencana §8.2).
- Tidak ada temuan *critical*/*high* terbuka dari pemindaian saat rilis.

---

## 13. Rencana Migrasi dan Peluncuran

### 13.1 Migrasi skema basis data

API HUB adalah sistem baru, jadi tidak ada data lama yang dipindahkan. Yang dirancang adalah perubahan skema antarrilis dan perpindahan aplikasi konsumen dari akses basis data langsung.

- Migrasi Prisma diterapkan dengan `prisma migrate deploy` oleh role `apihub_owner` di entrypoint deploy, sebelum layanan versi baru menerima trafik.
- Pola *expand–contract*: kolom atau tabel baru ditambahkan lebih dulu dan tetap kompatibel dengan versi lama, kode baru dirilis, lalu objek lama dihapus di rilis berikutnya. Dengan pola ini rollback aplikasi tidak memerlukan rollback skema.
- Setiap migrasi disertai skrip *down* yang dibangkitkan `prisma migrate diff`, ditinjau, lalu diuji di CI (terapkan, *down*, terapkan ulang).
- Sebelum migrasi produksi: backup pgBackRest dan titik pemulihan bernama.
- Objek SQL kustom (trigger audit, skema `usage`, hak role) berada di migrasi Prisma yang sama sebagai SQL; kompatibilitasnya dibuktikan di spike F1 (RT-05).

### 13.2 Data awal

| Seed | Isi | Mode |
| --- | --- | --- |
| Esensial (idempoten) | Klasifikasi data 4 tingkat, domain, organisasi, katalog produk yang sudah disahkan, scope, versi kebijakan aktif, satu admin dari `ADMIN_EMAIL`/`ADMIN_PASSWORD` (pengguna Keycloak realm `apihub-portal` dan peran `platform_admin`) | Semua mode |
| Demo | Aplikasi contoh, anggota, permohonan di berbagai status, grant dengan batas baris, client Keycloak contoh, akun contoh per peran, data Mock Source | Hanya `demo` |

Quick-Login untuk akun contoh hanya tersedia di mode `demo` (R1): berbasis konfigurasi di basis data, token URL acak, dan tercatat di audit. Di produksi fitur ini nonaktif dan mengembalikan 404.

### 13.3 Perubahan kontrak antarkomponen

| Kontrak | Strategi perubahan |
| --- | --- |
| `ClientPolicy` | Versi ada di nama kunci (`apihub:policy:v1:`). Versi baru ditulis paralel ke `v2`; Data Service versi baru membaca `v2` dengan *fallback* ke `v1`; penulisan `v1` dihentikan satu rilis kemudian. |
| Event outbox | Field hanya ditambah; handler mengabaikan field tak dikenal; perubahan makna memakai tipe event baru. |
| Stream usage dan keamanan | Versi di nama stream (`:v1`). |
| API data | Perubahan yang tidak merusak tetap di `/api/v1`; perubahan merusak di `/api/v2` dengan masa *deprecation* ≥6 bulan dan header `Deprecation`/`Sunset`. |
| Realm Keycloak | Perubahan lewat berkas konfigurasi yang di-review, diterapkan di staging lebih dulu. |

### 13.4 Migrasi konsumen dari akses basis data langsung

Pola *strangler* per aplikasi:

1. Inventaris aplikasi yang membaca basis data sumber langsung (baseline KPI di F0).
2. Aplikasi mengajukan akses API untuk data yang sama.
3. Jalan paralel: aplikasi membaca dari API sambil membandingkan hasilnya dengan baca langsung selama ≥2 minggu (uji rekonsiliasi angka, RK-04).
4. System Owner mencabut akun basis data aplikasi itu.
5. KPI "koneksi DB langsung" diperbarui.

Pilot R1: "Dashboard Kinerja Dosen" memakai API di produksi selama 2 minggu berturut-turut tanpa koneksi basis data langsung (Rencana §3.3).

### 13.5 Peluncuran per rilis

| Rilis | Isi teknis | Lingkungan | Syarat masuk produksi |
| --- | --- | --- | --- |
| R0 | Realm `apihub-clients` lewat impor, client uji, rute APISIX `GET /api/v1/publications`, Data Service lengkap (token, kebijakan, kuota, guard, projector), adapter Publication ke Mock Source, Management API minimal (grant bootstrap API-30, suspend/revoke API-26, penerbit kebijakan), Worker minimal (outbox, publish-policy, heartbeat), CLI admin, observability dasar | dev, ci, staging | Tidak masuk produksi; Gate R0 di staging |
| R1 | Portal, katalog, permohonan dan approval multi-owner, provisioning otomatis, siklus credential, batas baris, adapter Employee, audit tahan ubah, dashboard usage, panduan mulai cepat | staging, produksi | Gate R1: kriteria R1, uji keamanan otorisasi, persetujuan Data Owner |
| R2 | Sandbox, kuota per aplikasi/endpoint, access review, SLA approval, domain Academic, HA Redis, tracing | produksi | Gate R2 |

Peluncuran R1 bertahap: produksi dengan katalog terbatas dan satu aplikasi pilot, hypercare 4 minggu, lalu dibuka untuk aplikasi lain bila tidak ada insiden *severity* 1 yang terbuka.

### 13.6 Rollback

| Komponen | Mekanisme | Waktu |
| --- | --- | --- |
| Image aplikasi | `./run.sh deploy` dengan tag image sebelumnya | ≤10 menit |
| Skema | Tidak diperlukan berkat *expand–contract*; bila terpaksa, skrip *down* yang sudah diuji, atau restore ke titik pemulihan | ≤30 menit, atau ≤RTO bila restore |
| Konfigurasi gateway | Revert commit `apisix.yaml`; APISIX memuat ulang berkas dalam ±1 detik | ≤5 menit |
| Realm Keycloak | Revert berkas konfigurasi lalu terapkan ulang | ≤30 menit |
| Kebijakan | Sinkron penuh dari PostgreSQL | ≤10 menit |

Pemicu rollback: galat 5xx >1% selama 10 menit setelah rilis, pelanggaran batas baris apa pun, atau uji asap produksi gagal.

---

## 14. Asumsi, Risiko Teknis, dan Utang Terencana

### 14.1 Asumsi

| ID | Asumsi | Dampak bila salah |
| --- | --- | --- |
| AS-01 | Trafik 10–50 RPS rata-rata dan 100–250 RPS puncak; 25–50 aplikasi pada tahun pertama | Ukuran node dan ADR-004 ditinjau ulang |
| AS-02 | Sistem sumber pilot dapat menyediakan atribut batas (unit organisasi) per record | Resource tidak dapat dibuka dengan batas baris (RT-03) |
| AS-03 | Institusi menyediakan LB atau terminator TLS, DNS, dan sertifikat (TBD-04) | Gateway memegang TLS sendiri; HA gateway membutuhkan VIP |
| AS-04 | Umur access token 300 detik diterima hasil *risk assessment* | Anggaran revocation dan beban token berubah |
| AS-05 | Masa grant maksimum 12 bulan; transisi rotasi secret 48 jam | Aturan validasi dan job kedaluwarsa berubah |
| AS-06 | Batas bawaan 120 request per menit dan 50.000 per hari per client | Kapasitas Redis dan kuota disesuaikan |
| AS-07 | Semua node tersinkron NTP dengan selisih <1 detik | Token sah tertolak |
| AS-08 | Server produksi tersedia minggu ke-16 (Rencana §4.3) | Pilot di staging yang dikeraskan (RK-06) |
| AS-09 | RPO ≤15 menit dan RTO ≤4 jam diterima sampai BIA | Topologi DR berubah (UT-07, UT-08) |
| AS-10 | Ambang cakupan uji §12.4 memadai | Ambang dinaikkan setelah R1 |

### 14.2 Risiko teknis

Skala probabilitas (P) dan dampak (D) 1–3, sama dengan Register Risiko Rencana §11.

| ID | Risiko | P | D | Skor | Mitigasi | Pemilik |
| --- | --- | --- | --- | --- | --- | --- |
| RT-01 | Redis satu node mati sehingga seluruh data plane 503 | 2 | 3 | 6 | AOF, restart otomatis, sinkron penuh otomatis, alert P1; HA di R2 (UT-01) | DevOps |
| RT-03 | Atribut batas tidak tersedia di data sumber, misalnya unit organisasi penulis publikasi | 2 | 3 | 6 | Ditetapkan di data contract sebelum adapter dibangun; pengayaan dari domain lain di mode replika; resource tidak dibuka tanpa atribut batas | Tech Lead |
| RT-04 | Perubahan Admin REST API atau model izin Keycloak antarversi memutus provisioning, contoh: kewajiban scope dan audience khusus Admin REST API pada rilis keamanan 26.x (CVE-2026-19688) | 2 | 2 | 4 | Pin versi minor; uji integrasi provisioning terhadap versi persis; upgrade lewat staging; rekonsiliasi | Tech Lead |
| RT-05 | Prisma tidak cocok dengan objek SQL kustom (partisi, trigger, hak role): *drift* palsu atau shadow database gagal | 2 | 2 | 4 | Spike F1; bila gagal, objek kustom dikelola langkah migrasi SQL terpisah yang berjalan sebelum Prisma | Backend |
| RT-06 | Aturan validasi token gateway dan Data Service berbeda | 2 | 2 | 4 | Rute dan scope dibangkitkan dari satu sumber (katalog); NT-01 dijalankan lewat gateway dan langsung | Backend |
| RT-07 | Sumber tidak mendukung urutan stabil untuk kursor | 2 | 2 | 4 | Mode replika untuk resource itu | Tech Lead |
| RT-09 | Latency sumber tinggi sehingga pengalaman konsumen buruk walaupun overhead memenuhi target | 2 | 2 | 4 | Diukur di Integration Discovery; mode replika; batas waktu | Tech Lead |
| RT-12 | Ekstraksi massal oleh client sah lewat pagination | 2 | 2 | 4 | `page_size` maksimum, kuota harian, alert; kuota record per grant di R2 | Tech Lead |
| RT-13 | Token palsu dengan `kid` acak memaksa gateway mengambil JWKS dari Keycloak sekali per request, dan `limit-req` per IP tidak membatasinya karena berjalan setelah autentikasi (PoC ADR-001, temuan T-2) | 2 | 2 | 4 | Batas laju per IP sebelum autentikasi (`limit_req` NGINX lewat `nginx_config` atau LB institusi, diuji sebelum R1); alert laju request JWKS ke Keycloak | DevOps |
| RT-02 | APISIX gagal salah satu kriteria PoC | 1 | 3 | 3 | Opsi cadangan ADR-001 | Tech Lead |
| RT-08 | Keycloak berbagi PostgreSQL: PostgreSQL mati menghentikan penerbitan token, sehingga data plane hanya bertahan ±5 menit | 1 | 3 | 3 | Failover ke replika (RB-08); evaluasi klaster terpisah untuk Keycloak sesuai BIA (UT-08) | DevOps |
| RT-11 | Kunci HMAC pseudonim bocor sehingga pseudonim dapat dikaitkan ulang ke identifier alami | 1 | 3 | 3 | Secret jangka panjang dengan akses terbatas; kebocoran berarti versi API baru | Keamanan |
| RT-10 | Prisma 8 rilis stabil di tengah proyek dengan perubahan besar | 2 | 1 | 2 | Pin 7.10.x; upgrade terencana setelah R1 | Backend |

Risiko teknis tertinggi adalah RT-01 dan RT-03 (skor 6). RT-01 mengancam NFR-01; RT-03 menentukan apakah risiko kebocoran terbesar (RK-03) dapat dikendalikan untuk resource tertentu.

### 14.3 Utang teknis terencana

| ID | Utang | Alasan diterima | Pelunasan |
| --- | --- | --- | --- |
| UT-01 | Redis satu node pada R0–R1 | Beban rendah dan pilot satu aplikasi; HA menambah Sentinel dan prosedurnya | R2 (EP-13): replika dan Sentinel |
| UT-02 | Tanpa tracing terdistribusi | `request_id` cukup untuk empat layanan | R2: OpenTelemetry |
| UT-03 | Docker Compose tanpa orkestrator | ADR-009; tim kecil | Evaluasi Kubernetes setelah GA |
| UT-04 | Perubahan realm staging dan produksi belum lewat alat *config-as-code* | Alat belum dipilih (kandidat: keycloak-config-cli) | R1, minggu ke-14 |
| UT-05 | Secret di berkas environment (izin 600) dan Docker secrets | ADR-005 menunggu keputusan keamanan institusi | Setelah ADR-005 |
| UT-06 | Kuota hanya per client, per menit dan per hari | Cukup untuk pilot | R2: per aplikasi/endpoint dan kuota record per grant |
| UT-07 | Failover PostgreSQL manual | Otomatisasi failover menambah komponen | Dievaluasi R2 sesuai BIA |
| UT-08 | Keycloak berbagi klaster PostgreSQL dengan control plane | Menghemat dua VM | Dievaluasi R2 sesuai BIA (RT-08) |
| UT-09 | Persentil latency usage berupa aproksimasi histogram | ADR-004 | Ambang ADR-004 |
| UT-10 | Environment produk `sandbox` belum tersedia | FR-015 dijadwalkan R2 | R2 (EP-11) |

### 14.4 Pertanyaan terbuka

| ID | Pertanyaan | Yang bergantung | Pemilik | Tenggat |
| --- | --- | --- | --- | --- |
| PT-01 | Sistem sumber Publication dan Employee: antarmuka, pemilik, SLA (TBD-01) | Mode adapter, RT-03, RT-07 | System Owner, Unit TI | Minggu ke-8 |
| PT-02 | Hostname, DNS, TLS, LB, WAF, akses luar kampus (TBD-04) | §10.1, §10.6, URL `type` Problem Details | Unit jaringan | Minggu ke-12 |
| PT-03 | Secret manager (TBD-05, ADR-005) | UT-05 | Keamanan | Minggu ke-10 |
| PT-04 | SLA/SLO, RPO, dan RTO lewat BIA (TBD-06) | §9.6, UT-07, UT-08 | Pemilik layanan, pimpinan | Minggu ke-30 |
| PT-05 | Retensi audit, log, dan usage (TBD-08) | §6.7 | Komite, Keamanan | Minggu ke-30 |
| PT-06 | RACI approval lintas domain dan eskalasi (TBD-09) | Aturan langkah approval R1 | Pimpinan, Data Owner | Minggu ke-16 |
| PT-07 | Identitas institusi untuk login portal: Google, Microsoft, atau LDAP | Broker realm `apihub-portal` | Unit TI | Minggu ke-14 |
| PT-08 | Konfirmasi aturan basi 15 menit (Rencana §2.2) dengan heartbeat yang ditulis Management API atau Worker | Perilaku *fail closed* ADR-003 | Tech Lead, Keamanan | Gate 0 |
| PT-09 | Atribut batas `organization_ids` publikasi: dari afiliasi penulis atau unit pengusul | Data contract Publication | Data Owner Publication | Minggu ke-10 |
| PT-10 | Registry image: GHCR privat atau registry institusi | §10.4 | DevOps | Minggu ke-10 |
| PT-11 | Penunjukan Security Reviewer | Tinjauan SDD di Gate 0 | Kepala Unit TI | Minggu ke-4 |
| PT-12 | Kanal notifikasi alert dan jam dukungan | §11.5 | Kepala Unit TI | R1 |
| PT-13 | CA internal untuk TLS lintas node dan enkripsi disk tingkat VM | §8.3 | Unit infrastruktur, Keamanan | Minggu ke-12 |

---

## 15. Lampiran dan Matriks Keterlacakan

### 15.1 Matriks kebutuhan

| ID | Kebutuhan | Komponen | Rancangan | Uji | Rilis |
| --- | --- | --- | --- | --- | --- |
| FR-001 | Login portal, peran, status akun | KOM-05, KOM-06, KOM-03 `identity` | ADR-011, ADR-012, §8.1 | NT-06, E2E-03 | R0 (admin), R1 |
| FR-002 | Profil developer | KOM-03 `identity`, KOM-05 | §5.2, Gambar 10 | E2E-03 | R1 |
| FR-003 | Registrasi aplikasi | KOM-03 `applications` | §5.2, API-22 | E2E-03, NT-05 | R1 |
| FR-004 | Katalog API | KOM-03 `catalog` | Gambar 11, API-21 | Uji kontrak | R1 (seed di R0) |
| FR-005 | Permohonan akses | KOM-03 `access-requests` | §5.7, API-24 | E2E-03 | R1 |
| FR-006 | Approval multi-owner | KOM-03 `approvals` | §5.2, §5.7, API-25 | E2E-03, NT-09 | R1 |
| FR-007 | Provisioning credential | KOM-04 `provision-client`, KOM-06 | §5.3, Gambar 8, ADR-011 | E2E-03, RS-06 | R0 (manual), R1 |
| FR-008 | Siklus token dan credential | KOM-03 `grants`/`credentials`, KOM-04, KOM-02 `policy` | ADR-003, §5.7, Gambar 9 | E2E-02, E2E-04 | R0 (revoke), R1 |
| FR-009 | Otorisasi | KOM-01, KOM-02 | ADR-001, ADR-003, ADR-013, §8.2 | NT-01, NT-02, NT-06 | R0 |
| FR-010 | Rate limit dan kuota | KOM-01 `limit-req`, KOM-02 `quota` | ADR-001, §5.1 | NT-10 | R0 (S), R1 |
| FR-011 | Dashboard usage developer | KOM-03 `usage`, KOM-05 | ADR-004, API-28 | NT-05 | R1 (S) |
| FR-012 | Analytics multi-granularitas | KOM-04 `usage-ingest`, TBL-32, KOM-09 | ADR-004, §11.4 | Uji integrasi usage | R1 (C), R2 |
| FR-013 | Audit | KOM-03 `audit`, KOM-04, TBL-31 | §6.2, §8.5 | Uji integrasi trigger, `audit-verify` | R0, R1 (tahan ubah) |
| FR-014 | Dokumentasi OpenAPI | `packages/contracts` | §4 prinsip 6, §7 | Tahap kontrak CI | R0 |
| FR-015 | Sandbox | Deployment Data Service kedua | §10.2, UT-10 | NT-08 | R2 |
| FR-016 | Alert | KOM-09 | §11.5 | Uji RS memicu alert | R0 (dasar), R2 |
| FR-017 | Lifecycle API | KOM-03 `catalog` | Gambar 11 (`lifecycle_status`, `sunset_at`), §7.1 | Uji kontrak | R1 (S), R2 |
| FR-018 | Adapter per domain | KOM-02 `adapters`, KOM-10, KOM-11 | ADR-014, §5.6 | Uji kontrak adapter, RS-03 | R0 |
| FR-019 | Field filtering | KOM-02 `guard` | ADR-013 | NT-04 | R0 |
| FR-020 | Laporan | KOM-03 `usage`, `audit` | Garis besar (§1.2) | – | R2 |
| FR-021 | Kontrol insiden | KOM-03 `grants`, CLI break-glass | §8.7, ADR-003 | E2E-02, NT-02 | R1 |
| FR-022 | Access review | KOM-04 `expire-grants` | Garis besar (§1.2) | – | R2 |
| FR-023 | Batas baris per grant | KOM-02 `query`/`guard`, TBL-25 | ADR-013 | NT-03 | R1 |
| FR-024 | Rekonsiliasi dan drift | KOM-04 `reconcile`, tahap kontrak CI | §5.3, §5.4 | RS-06 | R1 |
| FR-025 | SLA approval, eskalasi, delegasi | KOM-03, KOM-04 | Garis besar (§1.2) | – | R2 |
| FR-026 | Paket developer experience | KOM-05, dokumentasi | §7, §13.5 | Survei KPI | R1–R2 |
| FR-027 | Kursor dan kuota record | KOM-02 `query` | ADR-007, §7.1, §7.3 | NT-03, NT-07 | R1 (kuota record R2) |
| NFR-01 | Availability ≥99,5% | KOM-01, KOM-02 (dua replika) | ADR-002, ADR-003, §9.5 | RS-01–RS-04, SLO §11.6 | R1 (≥99%), R2 |
| NFR-02 | Overhead p95 ≤100 ms | KOM-01, KOM-02 | §9.1, §9.2 | LT-01, LT-02 | R1 (≤150 ms), R2 |
| NFR-03 | Skalabilitas | Layanan stateless, usage asinkron | ADR-002, ADR-004, §9.3 | LT-01 | R2 |
| NFR-04 | Keamanan | Semua | §8 | Suite NT, uji penetrasi | R0–R2 |
| NFR-05 | Privasi | KOM-02 `guard`, logger | ADR-008, ADR-013, §8.3 | NT-04 | R1 |
| NFR-06 | Keandalan | KOM-02 `adapters` | §5.6, §9.4, §9.5 | RS-03 | R0 |
| NFR-07 | Maintainability | Monorepo, CI | ADR-010, §10.4, §12 | Pipeline CI | R0 |
| NFR-08 | Interoperabilitas | KOM-02, KOM-03 | §7.1 | Uji kontrak | R0 |
| NFR-09 | Observabilitas | KOM-09 | §11 | Uji RS memicu alert | R0 |
| NFR-10 | Backup dan DR | PostgreSQL, konfigurasi | §9.6 | DR-01 | R1 (dasar), R2 |
| NFR-11 | Aksesibilitas portal | KOM-05 | §12.1 (WCAG 2.2 AA) | axe-core, uji manual | R1 |
| NFR-12 | Portabilitas | Compose, konfigurasi sebagai kode | ADR-009, §10 | Build CI | R0 |
| NFR-13 | Revocation ≤60 detik | KOM-02, KOM-03, KOM-04, KOM-08 | ADR-003, §9.1 | E2E-02 | R0 (uji), R1 |
| NFR-14 | Lead time approval ≤5 hari kerja | KOM-03 | Garis besar (§1.2) | KPI | R2 |

### 15.2 Pemetaan temuan evaluasi

| Temuan | Ditangani di |
| --- | --- |
| EV-K1 Data plane bergantung pada control plane | ADR-002, §3.1, §4 |
| EV-K2 Validasi OIDC Kong hanya di edisi Enterprise | ADR-001, §5.4 |
| EV-K3 Tanpa batas baris | ADR-013, TBL-25, NT-03 |
| EV-K4 Prioritas dan irisan vertikal | Rencana §3; §1.2, §13.5 |
| EV-K5 Tata kelola belum ditetapkan | Rencana §9; `user_roles.decree_ref`, persetujuan data contract di `api_resources` |
| EV-T1 State machine tercampur | §5.7 |
| EV-T2 ERD belum lengkap | §6.1, §6.2 |
| EV-T3 Konsistensi provisioning | §5.3, TBL-28, TBL-29, §5.4 (drift gateway) |
| EV-T4 Revocation | ADR-003, §9.1, E2E-02 |
| EV-T5 Akses atas nama pengguna | ADR-006 (§3.5) |
| EV-T6 Kompleksitas stack | §3.1, ADR-004, ADR-009 |
| EV-T7 KPI adopsi | Rencana §12; sumber datanya di §11 |
| EV-T8 Adapter dan data contract | ADR-014, §5.6, katalog (Gambar 11) |
| EV-S1 Pagination | ADR-007, §7.1, §7.3 |
| EV-S2 Identifier alami | ADR-008 |
| EV-S3 Audit dapat diubah | TBL-31, §8.5 |
| EV-S4 SLA approval | FR-025, R2 |
| EV-S5 Developer experience | FR-026, §13.5 |
| EV-S6 Kriteria penerimaan dan keterlacakan | §12.2, §15.1 |
| EV-S7 Alternatif tidak tercatat | §3, `docs/adr/` |
| EV-S8 Sandbox | KOM-11, §10.2, UT-10 |
| EV-S9 Estimasi dan biaya | Rencana §6–§7 |
| EV-S10 Model operasi | §11.7, Rencana §14 |
| EV-S11 Kebijakan pendukung | Rencana §9 |
| EV-R1 Versi dan riwayat dokumen | Metadata dokumen ini |
| EV-R2 PRD dan SDD digabung | Dokumen ini |
| EV-R3 Header rate limit dan cache | §7.1 |
| EV-R4 Format galat | §7.1, §7.3 |
| EV-R5 Notasi matriks | §8.2 |

### 15.3 Keputusan kecil

| Keputusan | Alasan |
| --- | --- |
| UUIDv7 dibangkitkan aplikasi untuk tabel bisnis; BIGINT identity untuk outbox dan audit | Urut waktu dan ramah indeks; urutan terbit |
| Enum sebagai `VARCHAR` + `CHECK` | Penambahan nilai tanpa migrasi berisiko |
| Path kebab-case jamak, field snake_case, scope `<domain>.<resource>.<aksi>` | Konsisten dengan PRD |
| Header `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (bentuk draf IETF awal yang luas diimplementasikan) | Ditinjau ulang bila draf IETF terbit sebagai RFC dengan bentuk header berbeda |
| Waktu UTC di penyimpanan dan API; WIB hanya di tampilan portal | Menghindari ambiguitas zona waktu |
| Kursor `base64url(iv ‖ ciphertext).base64url(tag)` AES-256-GCM berisi versi format dan kunci urut sumber; AAD = `client_id` dan operasi; kunci sebelumnya (`CURSOR_HMAC_KEY_PREVIOUS`) diterima selama rotasi | Perubahan terdeteksi; kunci urut sumber (mis. NIP pada Employee R1) tidak terbaca; kursor tidak dapat dipindah ke client lain |
| Hostname terpisah untuk data plane dan portal | Isolasi cookie; kebijakan WAF berbeda |
| Admin R0 memakai CLI dengan *Device Authorization Grant*; client `apihub-e2e` hanya di realm non-produksi | Jalur admin sungguhan untuk E2E-02 tanpa menunggu portal |
| Lint OpenAPI dengan Spectral; deteksi perubahan merusak dengan oasdiff | Open source, berjalan di CI |
| SAST Semgrep CE; deteksi secret gitleaks; pemindaian dependensi dan image serta SBOM dengan Trivy | Open source tanpa lisensi berbayar |
| Backup PostgreSQL dengan pgBackRest | PITR, enkripsi, dan retensi bawaan |
| Pembaruan dependensi lewat Dependabot | Bawaan GitHub |
| E2E portal dengan Playwright dan axe-core | Satu alat untuk alur dan aksesibilitas |
| Injeksi gangguan dengan Toxiproxy | Latency dan putus koneksi terkontrol |
| Modul ESM (`nodenext`), unit test Vitest 4, lint oxlint `--type-aware` sesuai templat `ts-esm` `@nestjs/cli` 12; pnpm 10 lewat corepack | `jose` 6 dan `uuid` 14 hanya tersedia sebagai ESM; satu runner untuk semua paket |
| Kuota harian dihitung per hari kalender UTC | Konsisten dengan waktu UTC di API; reset kuota terjadi pukul 07.00 WIB |
| Metrik R0 memakai `prom-client` 15.1.3 walau paket ditandai *deprecated* (penerus `@prometheus-io/client`) | Penerus masih 0.x; migrasi dijadwalkan sebelum R1 |
| Nama container `apihub-<mode>-<layanan>` | Isolasi demo dan produksi |
| Grant bootstrap R0 (API-30) membuat permohonan dengan satu langkah approval `step_type` = `bootstrap` | Jejak audit tetap utuh walau alur permohonan portal baru hadir di R1 |
| Health Management API memeriksa PostgreSQL; health Worker memeriksa PostgreSQL dan Redis | Management API tetap melayani walau Redis putus karena outbox menjamin penerbitan ulang snapshot; Worker tidak berguna tanpa Redis |
| Event outbox bertipe tak dikenal langsung berstatus `dead` tanpa retry | Retry tidak akan berhasil; event tetap tersimpan untuk diperiksa operator |
| Ambang cakupan branch Management API hanya ditegakkan bila `TEST_DATABASE_ADMIN_URL` terisi | Sebagian besar jalur hanya teruji lewat uji integrasi; job CI integrasi menyediakan PostgreSQL dan Valkey |
| Perlengkapan uji `@apihub/db/testing` ikut terbangun ke `dist` | Dipakai ulang uji Management API dan Worker; tidak diimpor kode produksi dan hanya berisi password server uji sekali pakai |

### 15.4 Referensi

- PRD & SDD POLMAN API HUB v1.0; Laporan Evaluasi PRD v1.0 (`docs/EVALUASI_PRD_POLMAN_API_HUB.md`); Rencana Pengembangan v1.0 (`docs/RENCANA_PENGEMBANGAN_POLMAN_API_HUB.md`).
- RFC 6749 *The OAuth 2.0 Authorization Framework*; RFC 7636 PKCE; RFC 8628 *OAuth 2.0 Device Authorization Grant*.
- RFC 9068 *JWT Profile for OAuth 2.0 Access Tokens*; RFC 8725 *JSON Web Token Best Current Practices*.
- RFC 9457 *Problem Details for HTTP APIs*; RFC 9562 UUID (termasuk UUIDv7).
- RFC 9745 *The Deprecation HTTP Response Header Field*; RFC 8594 *The Sunset HTTP Header Field*.
- Draf IETF *RateLimit header fields for HTTP* (`draft-ietf-httpapi-ratelimit-headers`).
- W3C *Trace Context*.
- OWASP API Security Top 10 (2023); OWASP ASVS 5.0.
- Model C4 (c4model.com).
- Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi.
- Dokumentasi resmi Apache APISIX (mode standalone, plugin `openid-connect`), Keycloak 26 (*Server Administration Guide*), Prisma ORM 7, NestJS, Valkey.
