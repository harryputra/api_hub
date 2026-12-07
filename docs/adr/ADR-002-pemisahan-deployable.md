# ADR-002 — Data Service, Management API, Worker, dan Portal sebagai deployable terpisah dalam satu monorepo

| | |
| --- | --- |
| **Status** | Diusulkan |
| **Tanggal** | 8 Desember 2026 |
| **Tenggat keputusan** | Minggu ke-6 (Gate 0) |
| **Pengambil keputusan** | Tech Lead / Solution Architect |
| **Temuan terkait** | EV-K1, EV-T6 |
| **Kebutuhan terkait** | NFR-01, NFR-03, NFR-07 |
| **Rujukan SDD** | §3.1, §3.3, §4, ADR-010 (§3.4) |

## Konteks

PRD v1.0 meneruskan setiap request data dari gateway ke satu aplikasi NestJS yang juga menjalankan portal, approval, dan administrasi. Deploy portal, lonjakan beban admin, atau bug di modul approval dapat menghentikan seluruh API data. Skala dan siklus rilis keduanya terikat (EV-K1).

Target availability data plane ≥99,5% bulanan (NFR-01), sedangkan control plane boleh lebih rendah. Tim inti lima orang; beban 10–50 RPS rata-rata dan 25–50 aplikasi pada tahun pertama.

## Faktor penentu

1. Kegagalan, deploy, atau beban control plane tidak boleh menghentikan data plane.
2. Data plane dapat diskalakan dan dirilis sendiri.
3. Beban operasi tetap sepadan dengan tim lima orang.
4. Logika kebijakan tidak diduplikasi antara control plane dan data plane.
5. Batas antarbagian dapat ditegakkan otomatis, bukan hanya disepakati.

## Opsi yang dipertimbangkan

| Opsi | Ringkasan | Kelebihan | Kekurangan |
| --- | --- | --- | --- |
| A. Satu proses modular (PRD v1.0) | Satu aplikasi NestJS untuk semua | Paling sederhana dibangun dan dideploy | Data plane ikut mati bersama control plane; skala dan rilis terikat |
| **B. Empat deployable dalam satu monorepo** | Data Service, Management API, Worker, Portal; berbagi pustaka | Isolasi kegagalan data plane; skala dan rilis terpisah; kode kebijakan dibagi | Kebijakan harus didistribusikan; empat image untuk dibangun dan dipantau |
| C. Layanan mikro per domain | Satu layanan per domain data dan per fungsi control plane | Isolasi maksimum | Belasan layanan; beban operasi tidak sepadan dengan tim dan beban |
| D. Dua deployable (control plane gabungan + Data Service) | Portal, Management API, dan Worker dalam satu proses | Lebih sedikit image | Job berat (provisioning, ingest usage) bersaing dengan request portal; Next.js dan NestJS tidak nyaman disatukan |

## Keputusan

Diusulkan **opsi B**.

| Deployable | Bidang | Menangani | Akses data | Dilarang |
| --- | --- | --- | --- | --- |
| Data Service | Data plane | Request data dari aplikasi konsumen: token, kebijakan, kuota, batas baris, field, adapter | Redis (baca kebijakan, tulis kuota, `XADD` stream); sistem sumber | Koneksi ke PostgreSQL control plane; panggilan ke Management API |
| Management API | Control plane | REST untuk portal dan CLI admin; transisi status; audit; jalur cepat kebijakan | PostgreSQL; Redis (tulis kebijakan); Keycloak (*reveal*, rotasi) | Melayani request data |
| Worker | Control plane | Outbox, provisioning Keycloak, sinkron kebijakan, rekonsiliasi, ingest usage dan event keamanan, notifikasi, verifikasi dan ekspor audit | PostgreSQL; Redis; Keycloak; SMTP | Melayani HTTP selain health dan metrik |
| Portal | Control plane | UI dan sesi pengguna (BFF) | Management API; Redis (sesi) | Akses langsung ke PostgreSQL |

Mock Source adalah deployable kelima yang hanya ada di dev, demo, dan CI.

**Jalur komunikasi yang diizinkan.**

| Dari | Ke | Lewat |
| --- | --- | --- |
| Control plane | Data plane | Snapshot kebijakan dan pesan invalidasi di Redis (ADR-003) |
| Data plane | Control plane | Stream usage dan event keamanan di Redis, dibaca Worker |
| Management API | Worker | Tabel outbox di PostgreSQL |
| Portal | Management API | REST dengan Bearer dari BFF |

Tidak ada panggilan sinkron dari Data Service ke komponen control plane mana pun.

**Penegakan batas.**

- `packages/db` (Prisma) hanya boleh diimpor Management API dan Worker. Aturan lint batas impor dijalankan di CI dan memblokir merge.
- Data Service menolak start bila variabel `DATABASE_URL` tersedia di environment-nya, sehingga kesalahan konfigurasi deploy terdeteksi segera.
- `packages/policy` (skema snapshot, kompilator, evaluator murni) adalah satu-satunya tempat logika kebijakan; kompilator dipakai control plane, evaluator dipakai Data Service.
- Pengguna Redis per deployable dengan ACL berbeda (SDD §6.5).

## Konsekuensi

**Positif.**

- Deploy, bug, atau lonjakan beban portal tidak menghentikan API data.
- Data Service dapat diskalakan sendiri dan tetap melayani saat PostgreSQL atau control plane mati (dengan batas waktu di ADR-003).
- Permukaan serangan data plane kecil: tanpa kredensial basis data dan tanpa endpoint administratif.

**Negatif.**

- Kebijakan harus didistribusikan sehingga konsistensinya eventual, dengan batas ≤60 detik (ADR-003).
- Empat image dibangun, dipindai, dideploy, dan dipantau.
- Perubahan kontrak antardeployable (snapshot, event, stream) harus kompatibel mundur selama satu rilis (SDD §13.3).
- Pengembangan lokal menjalankan beberapa proses sekaligus; runner harus menyederhanakannya.

## Validasi

- RS-02: Management API dan PostgreSQL dihentikan, data plane tetap melayani sampai batas basi.
- Pemeriksaan CI batas impor dan uji start Data Service dengan `DATABASE_URL` (harus gagal).
- LT-01: Data Service diskalakan terpisah saat uji beban.

## Ambang peninjauan ulang

Satu adapter domain dipisah menjadi layanan sendiri bila:

- domain itu harus berada di zona jaringan berbeda, misalnya Finance di zona terbatas;
- bebannya melebihi 50% kapasitas Data Service; atau
- siklus rilisnya bentrok dengan domain lain.

## Rujukan

- `docs/EVALUASI_PRD_POLMAN_API_HUB.md` EV-K1, EV-T6.
- `docs/RENCANA_PENGEMBANGAN_POLMAN_API_HUB.md` §2.1, §10.
- `docs/SDD.md` §3.1, §4, §6.5.
