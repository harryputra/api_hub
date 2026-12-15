---
judul: Rencana Pengembangan POLMAN API HUB
versi: 1.0
tanggal: 7 Desember 2026
status: Usulan untuk disahkan
dasar: PRD & SDD POLMAN API HUB v1.0 dan Laporan Evaluasi PRD
---

# Rencana Pengembangan POLMAN API HUB

## Kontrol Dokumen

| Atribut | Keterangan |
|---|---|
| Nama | Rencana Pengembangan POLMAN API HUB |
| Versi/tanggal | 1.0 / 7 Desember 2026 |
| Status | Usulan untuk disahkan pimpinan dan Unit TI |
| Dasar | PRD & SDD v1.0; Laporan Evaluasi PRD (temuan EV-K1 s.d. EV-R5) |
| Periode rencana | Januari – Desember 2027 (minggu ke-1 dimulai 4 Januari 2027) `[ASUMSI]` |
| Pembaca sasaran | Pimpinan, Unit TI, Data Owner, tim pelaksana |

Setiap keputusan di dokumen ini merujuk ID temuan evaluasi (EV-xx) agar alasan perubahan dapat ditelusuri.

## 1. Tujuan dan Asumsi

### 1.1 Tujuan rencana

1. Mengubah PRD v1.0 menjadi rencana kerja yang dapat dieksekusi oleh tim 4–6 orang dalam 12 bulan.
2. Mengirim nilai ke pengguna sejak dini: satu aplikasi pilot memakai API resmi pada bulan ke-5.
3. Memastikan tata kelola data (Data Owner, klasifikasi, dasar hukum) siap sebelum data sensitif dibuka.
4. Memakai perangkat lunak open source tanpa biaya lisensi.

### 1.2 Asumsi

| ID | Asumsi | Dampak bila salah |
|---|---|---|
| A-01 | Tim inti 5 orang penuh waktu, ditambah Product Owner 0,5 FTE dari Unit TI. | Jadwal mundur sebanding kekurangan kapasitas; lihat skenario di Bagian 6.3. |
| A-02 | Gateway dan seluruh komponen memakai edisi open source. | Bila lisensi tersedia, ADR-001 ditinjau ulang. |
| A-03 | Minimal satu sistem sumber (publikasi atau kepegawaian) dapat diakses melalui API atau view baca yang disetujui pada minggu ke-8. | R0 mundur; pilot memakai data sintetis lebih lama. |
| A-04 | Server on-premise untuk dev, staging, dan production tersedia paling lambat minggu ke-4 (dev) dan minggu ke-16 (production). | Fondasi dan pilot mundur. |
| A-05 | SK penetapan Data Owner domain pilot terbit paling lambat minggu ke-6. | Gate 0 tidak lulus; pembangunan portal tetap jalan, tetapi tidak ada data nyata. |
| A-06 | Fase awal hanya API baca (read-only), sesuai PRD §3.2. | Write API memerlukan kajian dan rencana terpisah. |

### 1.3 Prinsip pelaksanaan

- **Irisan vertikal.** Setiap rilis mengalirkan data nyata dari sistem sumber sampai aplikasi konsumen. Tidak ada fase yang hanya membangun satu lapisan. (EV-K4)
- **Gerbang bertahap.** Setiap fase ditutup dengan gate review dan kriteria keluar yang terukur. Fase berikutnya tidak dimulai penuh sebelum gate lulus.
- **Kompleksitas bertahap.** Komponen ditambah ketika ada bukti kebutuhan (volume, jumlah konsumen, regulasi), bukan karena mungkin dibutuhkan. (EV-T6)
- **Tata kelola sebagai jalur kritis.** Keluaran kebijakan dijadwalkan dan dipantau sama ketatnya dengan keluaran teknis. (EV-K5)
- **Keamanan berlapis.** Gateway menolak request yang jelas tidak sah. Data Service tetap memeriksa token, grant, batas baris, dan batas field sendiri. (EV-K1, EV-K2)

## 2. Arsitektur Target yang Direvisi

### 2.1 Perubahan dari PRD v1.0

| Aspek | PRD v1.0 | Revisi | Temuan |
|---|---|---|---|
| Jalur data | Gateway → NestJS (portal + data) → adapter | Gateway → **Data Service** → adapter. Portal terpisah. | EV-K1 |
| Gateway | Kong, edisi tidak ditetapkan | Gateway open source, dipilih lewat ADR-001 dan PoC. Kandidat utama Apache APISIX; pembanding Kong open source. | EV-K2 |
| Otorisasi data | Scope + field | Scope + field + **batas baris** per grant | EV-K3 |
| Revocation | "Pertimbangkan introspection" | Cek status grant per request dari cache Redis (TTL ≤30 detik) + invalidasi event. SLO ≤60 detik. | EV-T4 |
| Analytics | ClickHouse + antrean sejak awal | PostgreSQL terpartisi + Prometheus + Grafana + Loki. ClickHouse setelah ambang volume (ADR-004). | EV-T6 |
| Provisioning | Langsung | Outbox + job idempoten + rekonsiliasi | EV-T3 |

### 2.2 Diagram kontainer

```mermaid
flowchart TB
    subgraph Konsumen
        A1[Dashboard Prodi]
        A2[Aplikasi Unit]
        DEV[Developer / Data Owner / Admin<br/>via browser]
    end

    subgraph Edge["DMZ"]
        GW[API Gateway open source<br/>validasi JWT via JWKS, scope kasar,<br/>rate limit, request ID]
    end

    subgraph ControlPlane["Zona Aplikasi - Control Plane"]
        PORTAL[Portal Web<br/>Developer & Admin]
        MGMT[Management API<br/>katalog, aplikasi, approval,<br/>provisioning, audit]
        WORKER[Worker<br/>outbox, rekonsiliasi, notifikasi,<br/>agregasi usage]
    end

    subgraph DataPlane["Zona Aplikasi - Data Plane"]
        DS[Data Service<br/>validasi grant, batas baris & field,<br/>pagination, error RFC 9457]
        AD[Adapter per domain<br/>publication, employee, academic, ...]
    end

    subgraph Shared["Layanan Bersama"]
        KC[Keycloak<br/>SSO portal, OAuth client]
        PG[(PostgreSQL<br/>metadata, grant, audit, usage)]
        RD[(Redis<br/>cache kebijakan, rate limit)]
    end

    subgraph Sumber["Zona Integrasi"]
        S1[Sistem Akademik]
        S2[Sistem Kepegawaian]
        S3[Repository / OJS]
    end

    subgraph Obs["Zona Observability"]
        PR[Prometheus + Alertmanager]
        LK[Loki]
        GF[Grafana]
    end

    A1 & A2 -->|HTTPS + Bearer token| GW
    A1 & A2 -->|client credentials| KC
    GW --> DS
    DS --> AD
    AD --> S1 & S2 & S3
    DS -->|baca kebijakan| RD
    DEV --> PORTAL --> MGMT
    MGMT --> PG
    MGMT -->|outbox| WORKER
    WORKER -->|buat client| KC
    WORKER -->|konfigurasi route & limit| GW
    WORKER -->|publikasi kebijakan| RD
    DS -->|usage event async| PG
    GW & DS & MGMT -.metrik.-> PR
    GW & DS & MGMT -.log.-> LK
    PR & LK --> GF
```

Data Service dan Management API boleh berada dalam satu monorepo NestJS dengan pustaka bersama (entitas, DTO, kebijakan), tetapi di-deploy sebagai proses terpisah dengan skala dan siklus rilis masing-masing. Jika Management API atau PostgreSQL berhenti, Data Service tetap melayani dari cache kebijakan terakhir yang valid hingga batas waktu yang ditetapkan (usulan 15 menit), lalu menolak secara aman.

### 2.3 Alur runtime request data

```mermaid
sequenceDiagram
    participant App as Aplikasi Konsumen
    participant KC as Keycloak
    participant GW as API Gateway
    participant DS as Data Service
    participant RD as Redis
    participant AD as Adapter
    participant SRC as Sistem Sumber

    App->>KC: POST /token (client_credentials)
    KC-->>App: access_token (5 menit)
    App->>GW: GET /api/v1/... + Bearer + X-Request-ID
    GW->>GW: verifikasi tanda tangan (JWKS), iss, aud, exp, scope minimum
    GW->>GW: rate limit per client
    GW->>DS: teruskan request + klaim terverifikasi
    DS->>RD: ambil grant aktif + batas baris + batas field (cache)
    alt grant tidak aktif / scope kurang
        DS-->>App: 403 Problem Details
    else diizinkan
        DS->>AD: query dengan batas baris diterapkan server-side
        AD->>SRC: panggil API / view yang disetujui
        SRC-->>AD: data
        AD-->>DS: data ternormalisasi
        DS->>DS: buang field di luar entitlement
        DS-->>App: 200 data + meta (cursor, data_as_of) + request_id
    end
    DS--)DS: kirim usage event async
```

## 3. Rencana Rilis

### 3.1 Ringkasan rilis

| Rilis | Target | Isi utama | Pengguna |
|---|---|---|---|
| **R0 Walking Skeleton** | Minggu ke-11 (pertengahan Maret 2027) | Satu endpoint publikasi baca, end-to-end: token Keycloak → gateway → Data Service → adapter → sumber. Grant dibuat manual oleh admin. CI/CD, audit dasar, dashboard teknis. | Tim internal |
| **R1 MVP Pilot** | Minggu ke-21 (akhir Mei 2027) | Portal developer dan admin, katalog, permohonan dan approval multi-owner, provisioning otomatis, field dan batas baris, domain Publication dan profil dosen terbatas (Employee). | Aplikasi pilot "Dashboard Kinerja Dosen" |
| **R2 General Availability** | Minggu ke-38 (akhir September 2027) | Domain Academic (ringkasan progres, daftar mahasiswa terbatas), sandbox data sintetis, kuota per aplikasi, alert, access review, laporan, hardening keamanan, uji beban dan DR. | Semua aplikasi internal yang disetujui |
| **R3 Ekspansi** | Minggu ke-50 (pertengahan Desember 2027) | Domain Finance (agregat) dan Research, analytics lanjutan (ClickHouse bila lolos ambang), rancangan akses atas nama pengguna. | Aplikasi lintas unit, pimpinan |

### 3.2 Pemetaan kebutuhan fungsional ke rilis

Prioritas memakai MoSCoW per rilis: **M** wajib untuk rilis itu, **S** sebaiknya, **C** bila sempat, **–** belum.

| FR | Modul | R0 | R1 | R2 | R3 | Catatan |
|---|---|---|---|---|---|---|
| FR-001 | Identity (login portal) | S | M | M | M | R0 cukup login admin |
| FR-002 | Profil developer | – | S | M | M | |
| FR-003 | Registrasi aplikasi | – | M | M | M | |
| FR-004 | Katalog API | – | M | M | M | |
| FR-005 | Permohonan akses | – | M | M | M | |
| FR-006 | Approval multi-owner | – | M | M | M | + SLA, eskalasi, delegasi (EV-S4) di R2 |
| FR-007 | Provisioning credential | C | M | M | M | R0 manual; R1 otomatis + outbox (EV-T3) |
| FR-008 | Token lifecycle | – | M | M | M | rotate/suspend/revoke |
| FR-009 | Otorisasi | M | M | M | M | + batas baris (EV-K3) mulai R1 |
| FR-010 | Rate limit & kuota | S | M | M | M | R1 rate limit default per client; R2 kuota per aplikasi/endpoint |
| FR-011 | Dashboard usage developer | – | S | M | M | |
| FR-012 | Analytics multi-granularitas | – | C | S | M | menit s.d. bulan di R2; tahunan + ClickHouse R3 |
| FR-013 | Audit | M | M | M | M | tahan ubah mulai R1 (EV-S3) |
| FR-014 | Dokumentasi OpenAPI | M | M | M | M | |
| FR-015 | Sandbox | – | C | M | M | data sintetis (EV-S8) |
| FR-016 | Alert | S | S | M | M | R0 alert teknis dasar |
| FR-017 | Lifecycle API | – | S | M | M | R1 draft/published; R2 deprecated/retired |
| FR-018 | Adapter | M | M | M | M | R0/R1 Publication + Employee terbatas; R2 Academic; R3 Finance, Research |
| FR-019 | Field filtering | M | M | M | M | |
| FR-020 | Laporan | – | – | S | M | |
| FR-021 | Kontrol insiden | – | M | M | M | |
| FR-022 | Access review | – | – | M | M | |

**Kebutuhan baru yang diusulkan masuk PRD v1.1:**

| ID usulan | Kebutuhan | Rilis | Temuan |
|---|---|---|---|
| FR-023 | Batas baris (data-scope constraint) per grant, diterapkan server-side | R1 | EV-K3 |
| FR-024 | Rekonsiliasi provisioning dan deteksi drift konfigurasi gateway | R1 | EV-T3 |
| FR-025 | SLA approval, pengingat, eskalasi, delegasi | R2 | EV-S4 |
| FR-026 | Paket developer experience: panduan mulai cepat, try-it sandbox, koleksi Postman, changelog, halaman status | R1–R2 | EV-S5 |
| FR-027 | Cursor pagination dan kuota jumlah record per grant | R1 | EV-S1 |
| NFR-13 | Revocation efektif ≤60 detik | R1 | EV-T4 |
| NFR-14 | Lead time approval median ≤5 hari kerja | R2 | EV-S4 |

### 3.3 Kriteria penerimaan rilis

**R0 Walking Skeleton**
- Given client uji dengan grant aktif untuk `publication.records.read`, When memanggil `GET /api/v1/publications`, Then menerima 200 dengan data dari sistem sumber dan header `X-Request-ID`.
- Given token kedaluwarsa atau audience salah, When memanggil endpoint, Then menerima 401 Problem Details.
- Given grant dicabut admin, When client memanggil ulang, Then menerima 403 dalam ≤60 detik.
- Pipeline CI menjalankan lint, unit test, dan build image untuk setiap merge.

**R1 MVP Pilot**
- Developer login SSO, mendaftarkan aplikasi, dan mengajukan akses dalam ≤15 menit tanpa bantuan admin.
- Permohonan lintas dua domain tidak menjadi Approved sebelum kedua Data Owner setuju.
- Credential terbit ≤5 menit setelah approval final; secret tampil sekali dan tidak tersimpan plaintext.
- Given grant dengan batas `organization_id = TRIN`, When client meminta `?study_program=TMS`, Then response kosong atau 403, tidak pernah berisi data TMS.
- Field di luar entitlement tidak pernah muncul di response (diuji otomatis untuk setiap resource).
- Aplikasi pilot memakai API di production selama 2 minggu berturut-turut tanpa koneksi database langsung.

**R2 General Availability**
- Seluruh kriteria PRD §15.2 terpenuhi dan tertaut di matriks keterlacakan.
- Uji beban: 250 RPS puncak selama 15 menit, overhead gateway + Data Service p95 ≤100 ms (di luar latency sumber).
- Uji penetrasi selesai tanpa temuan critical/high terbuka.
- Restore PostgreSQL dan konfigurasi Keycloak/gateway berhasil di lingkungan terpisah dalam RTO yang disepakati.
- Runbook, on-call, dan halaman status aktif.

## 4. Fase dan Jadwal

### 4.1 Gantt

```mermaid
gantt
    title POLMAN API HUB 2027
    dateFormat YYYY-MM-DD
    axisFormat %b
    section Tata kelola
    F0 Discovery & Governance          :f0, 2027-01-04, 6w
    SK Data Owner domain pilot         :milestone, m0, 2027-02-12, 0d
    Kebijakan & DPIA domain Academic   :g2, 2027-02-15, 10w
    section Teknis
    PoC gateway (ADR-001)              :poc, 2027-01-18, 4w
    F1 Foundation & Walking Skeleton   :f1, 2027-02-01, 7w
    R0 Walking Skeleton                :milestone, r0, 2027-03-19, 0d
    F2 MVP Portal & Governance         :f2, 2027-03-08, 12w
    R1 MVP Pilot                       :milestone, r1, 2027-05-28, 0d
    Hypercare pilot                    :hc, 2027-05-31, 4w
    F3 Domain Academic & Operasi       :f3, 2027-05-24, 12w
    F4 Hardening & GA                  :f4, 2027-08-02, 8w
    R2 General Availability            :milestone, r2, 2027-09-24, 0d
    F5 Ekspansi                        :f5, 2027-09-27, 13w
    R3 Ekspansi                        :milestone, r3, 2027-12-17, 0d
```

### 4.2 Rincian fase

| Fase | Minggu | Tujuan | Keluaran utama | Kriteria keluar (gate) |
|---|---|---|---|---|
| **F0 Discovery & Governance** | 1–6 | Menghilangkan ketidakpastian terbesar sebelum membangun. | Inventaris sistem sumber (template Integration Discovery); baseline KPI; draf SK Data Owner; skema klasifikasi; data contract resource pilot; ADR-001 sampai ADR-003; threat model awal; PRD v1.1. | **Gate 0:** SK Data Owner domain pilot terbit; ADR-001 diputuskan; satu sistem sumber pilot punya jalur akses yang disetujui; PRD v1.1 disetujui. |
| **F1 Foundation & Walking Skeleton** | 5–11 | Membuktikan arsitektur end-to-end dengan satu endpoint nyata. | Server dev dan staging; IaC dan konfigurasi deklaratif; CI/CD; Keycloak realm; gateway; Data Service dengan validasi grant; adapter Publication; audit dasar; Prometheus, Grafana, Loki. | **Gate R0:** kriteria R0 (§3.3) lulus di staging. |
| **F2 MVP Portal & Governance** | 10–21 | Menjalankan siklus permohonan sampai pemakaian tanpa campur tangan manual. | Portal developer dan admin; katalog dan OpenAPI viewer; approval multi-owner; provisioning otomatis dengan outbox dan rekonsiliasi; credential lifecycle; batas baris dan field; adapter profil dosen terbatas; dashboard usage developer; panduan mulai cepat. Server production siap. | **Gate R1:** kriteria R1 lulus; uji keamanan otorisasi (IDOR, scope bypass, batas baris) lulus; Data Owner menandatangani persetujuan pilot. |
| **Hypercare pilot** | 22–25 | Menstabilkan pilot dan mengumpulkan umpan balik. | Laporan pilot; backlog perbaikan; data KPI pertama. | Tidak ada insiden severity 1 terbuka. |
| **F3 Domain Academic & Operasi** | 21–32 | Membuka domain berisiko lebih tinggi dan fitur operasi. | DPIA Academic disetujui; adapter Academic dengan identifier pseudonim; sandbox data sintetis; kuota per aplikasi; alert; access review; SLA dan eskalasi approval; laporan. | Data Owner Academic menyetujui data contract dan hasil uji negatif. |
| **F4 Hardening & GA** | 31–38 | Siap melayani seluruh institusi. | Uji beban, penetrasi, resilience, DR; runbook; on-call; halaman status; pelatihan developer dan Data Owner; kebijakan penggunaan API dipublikasikan. | **Gate R2:** kriteria R2 lulus; checklist pra-produksi PRD §18.3 lengkap; sign-off keamanan dan operasi. |
| **F5 Ekspansi** | 39–51 | Memperluas domain dan analytics. | Adapter Finance (agregat) dan Research; keputusan ADR-004 (ClickHouse); dashboard eksekutif; rancangan akses atas nama pengguna (ADR-006). | **Gate R3:** domain baru lulus kriteria yang sama dengan R1/R2. |

### 4.3 Jalur kritis

Urutan yang menentukan tanggal R1:

1. SK Data Owner domain pilot (minggu ke-6)
2. Akses ke sistem sumber Publication/Employee (minggu ke-8)
3. Data contract resource pilot disetujui (minggu ke-10)
4. Provisioning otomatis dan approval multi-owner (minggu ke-18)
5. Server production dan hostname/TLS (minggu ke-16)
6. Uji keamanan otorisasi (minggu ke-20–21)

Keterlambatan butir 1–3 langsung menggeser R1. Product Owner memantau butir ini setiap minggu.

## 5. Work Breakdown dan Backlog Epic

Estimasi dalam person-week (pw), sudah termasuk pengujian dan dokumentasi. Ketidakpastian ±25%.

| Epic | Nama | Isi utama | Estimasi | Rilis | Bergantung pada | Temuan |
|---|---|---|---|---|---|---|
| EP-01 | Discovery & Governance | Inventaris sumber, baseline KPI, data contract pilot, dukungan penyusunan SK, klasifikasi, PRD v1.1 | 8 pw | R0 | – | EV-K5, EV-T7, EV-T8 |
| EP-02 | Platform Foundation | Server, Docker Compose/IaC, CI/CD, registry image, secret management, environment dev/staging/prod | 12 pw | R0–R1 | A-04 | EV-T6 |
| EP-03 | Identity | Realm Keycloak, SSO portal, client scope ↔ API scope, audience mapper, service account provisioning dengan hak minimum | 8 pw | R0–R1 | EP-02 | EV-T5 |
| EP-04 | Gateway | PoC dan ADR-001, route deklaratif, validasi JWT/JWKS, rate limit Redis, pipeline konfigurasi, header standar | 10 pw | R0–R1 | EP-02, EP-03 | EV-K2 |
| EP-05 | Data Service | Validasi token dan grant, cache kebijakan + invalidasi, batas baris dan field, cursor pagination, error RFC 9457, usage event | 16 pw | R0–R1 | EP-03 | EV-K1, EV-K3, EV-T4, EV-S1 |
| EP-06 | Adapter Publication & Employee | Adapter Publication, adapter profil dosen terbatas, normalisasi, timeout, retry terbatas, circuit breaker, health check | 12 pw | R0–R1 | EP-01, EP-05 | EV-T8 |
| EP-07 | Portal Developer | SSO, profil, registrasi aplikasi, katalog, OpenAPI viewer, form permohonan, status credential, panduan mulai cepat | 16 pw | R1 | EP-03 | EV-S5 |
| EP-08 | Approval & Admin | Workflow multi-owner, komentar dan revisi, keputusan bertanda versi kebijakan, konsol admin, kontrol insiden | 12 pw | R1 | EP-07 | EV-T1 |
| EP-09 | Provisioning & Credential | Outbox, job idempoten, rekonsiliasi, deteksi drift, rotate/suspend/revoke | 12 pw | R1 | EP-03, EP-04, EP-08 | EV-T3 |
| EP-10 | Audit & Usage | Audit append-only dengan rantai hash, agregasi usage terpartisi, dashboard developer dan operasi, alert dasar | 12 pw | R1–R2 | EP-05 | EV-S3, EV-T6 |
| EP-11 | Domain Academic & Sandbox | Adapter Academic, identifier pseudonim, generator data sintetis, sandbox | 16 pw | R2 | EP-01 (DPIA), EP-05 | EV-S2, EV-S8 |
| EP-12 | Operasi Akses | Kuota per aplikasi/endpoint, alert kuota, access review berkala, SLA/eskalasi/delegasi approval, laporan | 10 pw | R2 | EP-08, EP-10 | EV-S4 |
| EP-13 | Hardening & Kesiapan Operasi | Uji beban, penetrasi, resilience, DR; runbook; halaman status; pelatihan | 14 pw | R2 | semua di atas | EV-S10 |
| EP-14 | Ekspansi | Adapter Finance dan Research, dashboard eksekutif, ADR-004 dan ADR-006 | 20 pw | R3 | Gate R2 | EV-T5, EV-T6 |
| | **Total R0–R2** | | **158 pw** | | | |
| | **Total R3** | | **20 pw** | | | |

Kapasitas tim inti hingga GA: 5 orang × 38 minggu = 190 pw. Beban 158 pw menyisakan sekitar 17% cadangan untuk cuti, rapat, dukungan pilot, dan ketidakpastian estimasi.

## 6. Organisasi dan Sumber Daya Manusia

### 6.1 Komposisi tim

| Peran | FTE | Tanggung jawab | Asal yang disarankan |
|---|---|---|---|
| Product Owner | 0,5 | Prioritas backlog, penerimaan rilis, koordinasi Data Owner dan pimpinan, pemantauan jalur kritis tata kelola | Unit TI |
| Tech Lead / Solution Architect | 1 | Arsitektur, ADR, standar API, code review, keamanan aplikasi | Unit TI |
| Backend Engineer | 2 | Data Service, Management API, adapter, provisioning | Unit TI / kontrak |
| Frontend Engineer | 1 | Portal developer dan admin, dashboard | Unit TI / kontrak |
| Platform/DevOps Engineer | 1 | Server, CI/CD, gateway, Keycloak, observability, backup | Unit TI |
| QA Engineer | 0,5 (1 pada F4) | Strategi uji, otomasi uji kontrak dan negatif, UAT | Unit TI / kontrak |
| Security Reviewer | sesuai kebutuhan | Threat model, review keamanan per rilis, uji penetrasi | Eksternal / dosen keahlian keamanan |

Tim inti: Tech Lead, 2 Backend, Frontend, DevOps = 5 orang. Mahasiswa magang dapat membantu pada pengujian, data sintetis, dan dokumentasi di bawah supervisi, tanpa akses ke data production.

### 6.2 Kebutuhan FTE per fase

| Peran | F0 | F1 | F2 | F3 | F4 | F5 |
|---|---|---|---|---|---|---|
| Product Owner | 1,0 | 0,5 | 0,5 | 0,5 | 0,5 | 0,5 |
| Tech Lead | 1,0 | 1,0 | 1,0 | 1,0 | 1,0 | 1,0 |
| Backend | 0,5 | 2,0 | 2,0 | 2,0 | 1,0 | 2,0 |
| Frontend | 0 | 0,5 | 1,0 | 1,0 | 0,5 | 0,5 |
| DevOps | 0,5 | 1,0 | 1,0 | 0,5 | 1,0 | 0,5 |
| QA | 0 | 0,5 | 0,5 | 0,5 | 1,0 | 0,5 |

Pada F0, backend dan DevOps yang belum terpakai penuh mengerjakan PoC gateway dan persiapan server.

### 6.3 Skenario bila kapasitas berkurang

| Kondisi | Dampak | Penyesuaian |
|---|---|---|
| Tim inti 4 orang (backend 1) | Kapasitas hingga GA turun ke ±150 pw | R2 mundur ±6 minggu, atau EP-12 dipindah ke R3. |
| Frontend tidak tersedia | Portal tertunda | R1 memakai konsol admin sederhana; portal developer penuh di R2. |
| DevOps paruh waktu | Fondasi lambat | Pakai Docker Compose untuk production awal dengan 2 node; orkestrasi lanjutan ditunda. |

### 6.4 Struktur tata kelola

| Forum | Anggota | Frekuensi | Wewenang |
|---|---|---|---|
| Komite Tata Kelola Data & API | Wakil Direktur terkait (ketua), Kepala Unit TI, para Data Owner, pejabat pelindungan data pribadi | Bulanan, dan saat gate | Mengesahkan kebijakan, klasifikasi, gate review, eskalasi approval, risk acceptance |
| Rapat Teknis | Tech Lead, tim inti, Product Owner | Mingguan | Keputusan teknis, ADR, prioritas sprint |
| Sprint Review | Tim, Product Owner, perwakilan pengguna pilot | Setiap 2 minggu | Demo dan umpan balik |

### 6.5 RACI

R = mengerjakan, A = bertanggung jawab akhir, C = dikonsultasi, I = diinformasikan.

| Aktivitas | Pimpinan | Komite | Product Owner | Tech Lead | Tim Teknis | Data Owner | System Owner | Keamanan |
|---|---|---|---|---|---|---|---|---|
| Penetapan Data Owner (SK) | A | R | C | I | I | C | I | I |
| Skema klasifikasi & kebijakan | I | A | R | C | I | C | I | C |
| Data contract per resource | I | I | C | C | R | A | C | C |
| Approval akses | I | I | I | I | I | A/R | I | C |
| Arsitektur & ADR | I | I | C | A/R | C | I | C | C |
| Pembangunan & pengujian | I | I | C | A | R | I | C | C |
| Akses ke sistem sumber | I | I | C | C | R | C | A | C |
| Gate review | I | A | R | R | C | C | C | C |
| Respons insiden keamanan | I | I | I | R | R | C | C | A |

## 7. Kebutuhan Infrastruktur dan Biaya

### 7.1 Sizing awal `[ASUMSI]`

Angka di bawah adalah titik awal berdasarkan asumsi trafik PRD §6.1 (10–50 RPS rata-rata, 100–250 RPS puncak). Angka final ditetapkan dari hasil uji beban di F4.

| Environment | Komponen | Jumlah node | vCPU / RAM / Disk per node |
|---|---|---|---|
| Dev + Sandbox | Semua komponen dalam Docker Compose | 1 | 8 / 16 GB / 200 GB SSD |
| Staging | Aplikasi (gateway, Data Service, Management, Keycloak) | 1 | 8 / 16 GB / 100 GB |
| Staging | Data (PostgreSQL, Redis) + observability | 1 | 4 / 16 GB / 300 GB |
| Production | Gateway | 2 | 2 / 4 GB / 40 GB |
| Production | Data Service + Management API + Worker | 2 | 4 / 8 GB / 60 GB |
| Production | Keycloak | 2 | 2 / 4 GB / 40 GB |
| Production | PostgreSQL (primary + replica) | 2 | 4 / 16 GB / 500 GB SSD |
| Production | Redis | 1 (+1 replica pada R2) | 2 / 4 GB / 20 GB |
| Production | Observability (Prometheus, Loki, Grafana) | 1 | 4 / 16 GB / 1 TB |
| Backup | Penyimpanan backup terenkripsi, lokasi terpisah | – | ±2 TB |

Total production: 12–13 VM, ±40 vCPU, ±120 GB RAM. Dapat ditempatkan pada 2–3 host fisik dengan virtualisasi yang sudah ada.

### 7.2 Kategori biaya

Angka biaya tidak dicantumkan karena bergantung pada aset dan kontrak Polman. Product Owner menyusun estimasi rupiah di F0 berdasarkan kategori berikut.

| Kategori | Komponen | Catatan |
|---|---|---|
| Lisensi perangkat lunak | Gateway, Keycloak, PostgreSQL, Redis, Prometheus, Grafana, Loki | Rp0 (open source). Dukungan komersial opsional. |
| Infrastruktur | Host fisik atau VM, penyimpanan, backup off-site | Cek kapasitas server kampus yang ada lebih dulu. |
| Jaringan & keamanan | Sertifikat TLS, DNS, firewall/WAF | Sertifikat dapat memakai CA gratis bila kebijakan mengizinkan. |
| SDM | Tim inti, tenaga kontrak bila perlu | Komponen biaya terbesar. |
| Jasa eksternal | Uji penetrasi independen, pendampingan DPIA | Satu kali sebelum GA, lalu tahunan. |
| Pelatihan | Pelatihan developer prodi/unit dan Data Owner | Internal. |
| Operasi tahunan | Listrik, perawatan, perpanjangan, on-call | Masuk anggaran rutin Unit TI. |

## 8. Gerbang Mutu

### 8.1 Definition of Ready (story siap dikerjakan)

- Kriteria penerimaan tertulis dalam Given/When/Then.
- Tertaut ke FR/NFR dan, bila ada, ke use case.
- Data contract dan klasifikasi tersedia untuk story yang menyentuh data.
- Dependensi eksternal (akses sumber, keputusan Data Owner) sudah terpenuhi.

### 8.2 Definition of Done (story selesai)

- Kode direview minimal satu orang lain; lulus pipeline CI.
- Test unit untuk logika baru; test negatif untuk setiap perubahan otorisasi.
- OpenAPI dan panduan developer diperbarui.
- Metrik, log terstruktur, dan alert untuk komponen baru tersedia.
- Tidak ada secret di repositori; tidak ada temuan critical/high dari pemindaian.
- Migrasi database punya langkah rollback.

### 8.3 Pipeline CI

| Tahap | Pemeriksaan | Gagal = blokir merge |
|---|---|---|
| Statis | Lint, typecheck, format | Ya |
| Unit | Test unit + cakupan untuk modul kebijakan dan otorisasi | Ya |
| Kontrak | Validasi OpenAPI, uji kompatibilitas mundur | Ya |
| Keamanan | SAST, pemindaian dependensi, deteksi secret | Ya untuk critical/high |
| Integrasi | Test dengan PostgreSQL, Redis, Keycloak, gateway dalam container | Ya |
| Image | Pemindaian image, user non-root, SBOM | Ya untuk critical |
| Negatif | Suite uji IDOR, scope bypass, batas baris, field leak | Ya |

### 8.4 Matriks keterlacakan

Tim memelihara satu tabel: FR/NFR → UC → kriteria penerimaan → kasus uji → hasil terakhir. Tabel ini menjadi bukti utama di setiap gate review. (EV-S6)

## 9. Keluaran Tata Kelola Non-Teknis

| Keluaran | Pemilik | Tenggat | Gate |
|---|---|---|---|
| SK Tata Kelola Data & API, termasuk penetapan Data Owner per domain | Pimpinan (via Komite) | Minggu ke-6 (domain pilot); minggu ke-20 (semua domain) | Gate 0, Gate R2 |
| Skema klasifikasi data 4 tingkat (Publik, Internal, Terbatas, Rahasia) | Komite | Minggu ke-6 | Gate 0 |
| Data contract per resource pilot | Data Owner + Tech Lead | Minggu ke-10 | Gate R0 |
| SOP permohonan dan approval akses API | Product Owner | Minggu ke-16 | Gate R1 |
| API Terms of Use (kewajiban aplikasi konsumen: tujuan, retensi lokal, larangan berbagi ulang, pelaporan insiden) | Product Owner + unit hukum | Minggu ke-18 | Gate R1 |
| DPIA domain Academic dan Employee | Pejabat pelindungan data pribadi + Data Owner | Minggu ke-24 | sebelum adapter Academic production |
| Kebijakan retensi log, audit, dan analytics | Komite + Keamanan | Minggu ke-30 | Gate R2 |
| Prosedur insiden data pribadi | Keamanan + unit hukum | Minggu ke-32 | Gate R2 |
| DPIA Finance dan Research | Pejabat pelindungan data pribadi + Data Owner | Minggu ke-42 | sebelum adapter terkait production |

## 10. Daftar Keputusan Arsitektur (ADR)

| ADR | Keputusan | Opsi | Usulan awal | Tenggat | Temuan |
|---|---|---|---|---|---|
| ADR-001 | API Gateway | Apache APISIX; Kong open source; tanpa gateway khusus (reverse proxy + Data Service) | APISIX, karena plugin `openid-connect` open source mendukung validasi bearer token via JWKS (`bearer_only`, `use_jwks`), `required_scopes`, dan `limit-count` berbasis Redis. Kong open source memerlukan public key statis per consumer pada plugin `jwt`. Diputuskan dari hasil PoC. | Minggu ke-6 | EV-K2 |
| ADR-002 | Pemisahan deployable | Satu proses; dua proses (Management, Data Service) + worker | Dua proses + worker dalam satu monorepo | Minggu ke-6 | EV-K1 |
| ADR-003 | Strategi revocation | Token pendek saja; introspection per request; cek grant dari cache + invalidasi event | Cek grant dari cache Redis (TTL ≤30 detik) + invalidasi event | Minggu ke-6 | EV-T4 |
| ADR-004 | Penyimpanan analytics | PostgreSQL terpartisi; TimescaleDB; ClickHouse | PostgreSQL terpartisi sampai event > ±5 juta/hari atau query dashboard > 3 detik | Ditinjau tiap gate | EV-T6 |
| ADR-005 | Secret management | Vault/OpenBao; secret Docker/Kubernetes terenkripsi; penyimpanan secret Keycloak saja | Ditetapkan bersama keamanan institusi | Minggu ke-10 | PRD TBD-05 |
| ADR-006 | Akses atas nama pengguna | Di luar cakupan; Authorization Code + PKCE; token exchange | Di luar cakupan R1–R2; rancangan di R3 | Minggu ke-40 | EV-T5 |
| ADR-007 | Pagination | Offset; cursor | Cursor untuk resource > 10.000 record; offset untuk resource kecil | Minggu ke-10 | EV-S1 |
| ADR-008 | Identifier publik | Identifier alami (NIM/NIP); pseudonim per domain | Pseudonim per domain; identifier alami sebagai field berentitlement khusus | Minggu ke-20 | EV-S2 |
| ADR-009 | Orkestrasi production | Docker Compose multi-node; Kubernetes | Docker Compose dengan 2 node per layanan untuk R1–R2; evaluasi Kubernetes setelah GA | Minggu ke-12 | EV-T6 |

ADR disimpan sebagai berkas Markdown bernomor di repositori. Setiap ADR memuat konteks, opsi, keputusan, konsekuensi, dan tanggal tinjau ulang.

## 11. Register Risiko

Probabilitas (P) dan Dampak (D): 1 rendah – 3 tinggi. Skor = P × D.

| ID | Risiko | P | D | Skor | Pemicu | Respons | Pemilik |
|---|---|---|---|---|---|---|---|
| RK-01 | SK Data Owner terlambat | 3 | 3 | 9 | Belum terbit di minggu ke-5 | Eskalasi ke pimpinan; pembangunan berlanjut dengan data sintetis; R1 digeser bila lewat minggu ke-10 | Product Owner |
| RK-02 | Sistem sumber tidak punya API | 3 | 3 | 9 | Inventaris F0 | View baca yang disetujui System Owner; adapter sinkron terjadwal; prioritaskan domain yang siap | Tech Lead |
| RK-03 | Kebocoran data lintas baris/field | 2 | 3 | 6 | Uji negatif gagal | Enforcement di server, suite uji negatif wajib di CI, review keamanan per rilis | Tech Lead |
| RK-04 | Definisi data tidak seragam antar sistem | 3 | 2 | 6 | Angka dashboard berbeda dengan sistem sumber | Data contract disetujui Data Owner, uji rekonsiliasi angka | Data Owner |
| RK-05 | Personel kunci keluar | 2 | 3 | 6 | Pengunduran diri | Pair programming, ADR dan runbook tertulis, kode direview silang | Kepala Unit TI |
| RK-06 | Server production terlambat | 2 | 3 | 6 | Belum tersedia minggu ke-14 | Pilot sementara di staging yang dikeraskan dengan persetujuan Komite | DevOps |
| RK-07 | Gateway terpilih gagal memenuhi kebutuhan | 1 | 3 | 3 | PoC gagal | Opsi cadangan ADR-001; validasi utama tetap di Data Service | Tech Lead |
| RK-08 | Approval lambat menghambat adopsi | 2 | 2 | 4 | Lead time > 10 hari kerja | SLA, pengingat, eskalasi, delegasi; template permohonan yang jelas | Product Owner |
| RK-09 | Credential bocor dari aplikasi konsumen | 2 | 3 | 6 | Anomali trafik, laporan | Token pendek, revocation ≤60 detik, rotasi, alert anomali | Keamanan |
| RK-10 | Beban operasi melebihi kapasitas tim | 2 | 2 | 4 | Lebih dari 30% waktu tim untuk operasi | Kompleksitas bertahap, otomasi, tunda komponen baru | Tech Lead |
| RK-11 | Adopsi rendah oleh developer prodi | 2 | 2 | 4 | < 5 aplikasi pada GA | Pelatihan, panduan mulai cepat, pendampingan, matikan akses DB langsung bertahap | Product Owner |
| RK-12 | Perubahan skema sistem sumber merusak konsumen | 2 | 2 | 4 | Error adapter meningkat | Uji kontrak adapter, versioning, notifikasi dari System Owner | Tech Lead |

## 12. KPI dan Rencana Pengukuran

| KPI | Definisi | Baseline | Target R1 | Target R2 | Target Des 2027 | Sumber data |
|---|---|---|---|---|---|---|
| Aplikasi production | Aplikasi dengan grant production aktif | 0 | 1–2 | 8 | 20 | PostgreSQL |
| Time-to-first-call | Waktu dari registrasi aplikasi ke panggilan sandbox sukses pertama | Diukur F0 | – | ≤1 hari kerja | ≤1 hari kerja | Audit + usage |
| Lead time approval | Median submit → keputusan akhir | – | ≤10 hari kerja | ≤5 hari kerja | ≤5 hari kerja | approval_steps |
| Waktu provisioning | Approval final → credential aktif | – | ≤5 menit | ≤5 menit | ≤5 menit | provisioning_jobs |
| Revocation | Revoke → request pertama ditolak | – | ≤60 detik | ≤60 detik | ≤60 detik | Uji otomatis |
| Koneksi DB langsung | Jumlah aplikasi yang masih membaca DB sumber langsung | Diukur F0 | – | turun 25% | turun 50% | Inventaris |
| Availability | Request gateway yang berhasil diproses, di luar kegagalan sumber | – | ≥99% | ≥99,5% | ≥99,5% | Prometheus |
| Overhead latency | p95 gateway + Data Service, di luar sumber | – | ≤150 ms | ≤100 ms | ≤100 ms | Prometheus |
| Keterlacakan grant | Grant yang tertaut ke permohonan, approver, versi kebijakan | – | 100% | 100% | 100% | PostgreSQL |
| Kepuasan developer | Survei skala 1–5 | – | ≥3,5 | ≥4,0 | ≥4,0 | Survei per kuartal |

KPI dilaporkan bulanan ke Komite melalui dashboard eksekutif.

## 13. Komunikasi, Perubahan, dan Pelatihan

| Kegiatan | Sasaran | Waktu |
|---|---|---|
| Sosialisasi rencana dan kebijakan | Pimpinan, kepala unit, kaprodi | Minggu ke-2 |
| Lokakarya data contract | Data Owner, System Owner | Minggu ke-7 s.d. 10 |
| Demo R0 | Komite, calon pengguna | Minggu ke-11 |
| Pelatihan developer gelombang 1 (pilot) | Tim aplikasi pilot | Minggu ke-20 |
| Pelatihan Data Owner (cara menilai permohonan) | Data Owner dan delegasi | Minggu ke-20 |
| Pelatihan developer gelombang 2 | Developer prodi dan unit | Minggu ke-34 s.d. 36 |
| Pengumuman GA dan rencana penghentian akses DB langsung | Seluruh unit | Minggu ke-38 |
| Buletin perubahan API (changelog) | Developer terdaftar | Setiap rilis |

Penghentian akses database langsung dilakukan bertahap: inventaris (F0), pemberitahuan dengan tenggat 3 bulan setelah API pengganti tersedia, lalu pencabutan akses oleh System Owner.

## 14. Model Operasi Setelah GA

| Aspek | Ketentuan usulan |
|---|---|
| Jam dukungan | Hari dan jam kerja; pemantauan otomatis 24×7 dengan alert ke on-call untuk severity 1 |
| Tingkat dukungan | L1: helpdesk Unit TI (akun, akses portal). L2: tim platform (credential, kuota, error API). L3: Tech Lead dan System Owner (adapter, sumber data). |
| Severity insiden | S1: API production mati atau kebocoran data, respons ≤30 menit. S2: degradasi berat, ≤2 jam. S3: gangguan sebagian, hari kerja berikutnya. |
| On-call | Rotasi mingguan antara DevOps dan Backend; kompensasi sesuai aturan institusi |
| Tinjauan rutin | SLO dan insiden: bulanan. Access review: per semester. Uji restore: per kuartal. Uji penetrasi: tahunan. |
| Kanal | Portal tiket, kanal chat developer, halaman status |

## 15. Rencana Aksi 30 Hari Pertama

| Minggu | Aksi | Pemilik | Keluaran |
|---|---|---|---|
| 1 | Pengesahan rencana ini dan pembentukan Komite Tata Kelola | Pimpinan | Surat tugas tim dan Komite |
| 1 | Bentuk tim inti, siapkan repositori, papan kerja, dan kanal komunikasi | Kepala Unit TI, Tech Lead | Tim aktif, backlog awal |
| 1–2 | Mulai inventaris sistem sumber dengan template Integration Discovery | Tech Lead, System Owner | Daftar sistem, jenis interface, pemilik |
| 2 | Sosialisasi ke pimpinan, kepala unit, kaprodi | Product Owner | Daftar calon aplikasi pilot dan konsumen |
| 2 | Pengajuan server dev | DevOps | Server dev siap minggu ke-4 |
| 2–3 | Draf SK Data Owner dan skema klasifikasi | Product Owner, Komite | Draf untuk ditandatangani |
| 3–4 | PoC gateway: APISIX vs Kong open source dengan Keycloak (validasi JWKS, scope, rate limit, rotasi kunci) | Tech Lead, DevOps | Laporan PoC dan draf ADR-001 |
| 3–4 | Ukur baseline: jumlah koneksi DB langsung, integrasi point-to-point, kebutuhan aplikasi | Product Owner | Baseline KPI |
| 4 | Revisi PRD ke v1.1 berdasarkan Laporan Evaluasi | Product Owner, Tech Lead | PRD v1.1 untuk direview |
| 4 | Pilih aplikasi pilot dan tetapkan Application Owner | Product Owner, Komite | Kesepakatan pilot tertulis |

## Lampiran A. Template Integration Discovery (per sistem sumber)

Sejak 15 Desember 2026 template ini diperluas menjadi kuesioner lengkap di
[`docs/integrasi/kuesioner-integration-discovery.md`](integrasi/kuesioner-integration-discovery.md)
(bagian A–I, ±60 butir, termasuk pemetaan jawaban ke strategi integrasi ADR-015). Tabel di bawah
adalah ringkasannya; isi kuesioner lengkap untuk setiap sistem sumber.

| Butir | Isi | Kuesioner |
|---|---|---|
| Nama sistem dan versi | | A1 |
| Pengembang dan pemelihara | Unit TI, vendor, atau sistem nasional | A5–A7 |
| Domain dan resource yang dimiliki | | B1, B2, B5 |
| System Owner dan kontak teknis | | A3, A4 |
| Jenis interface tersedia | REST/SOAP API, view baca, ekspor file, event, tidak ada | C1–C15 |
| DBMS, versi, *read replica*, charset, zona waktu | | C7–C10 |
| Autentikasi ke sistem | | C2, F4 |
| Lokasi jaringan dan zona | | A8, F1–F3 |
| Volume data dan laju perubahan | | B3, B4 |
| Kesegaran data yang dibutuhkan konsumen | real-time, per jam, harian | B11 |
| Kesediaan membuat view integrasi dan user hanya-SELECT | | D1–D4 |
| Batas beban yang diizinkan System Owner | request per detik, jam sibuk yang dihindari | D5–D7 |
| Data pribadi dan klasifikasi | | B6, B7, F7 |
| Aplikasi yang saat ini terhubung langsung | | G1–G5 |
| Rencana perubahan sistem 12 bulan ke depan | | E1–E5 |
| Strategi integrasi terpilih per resource | S1–S5 (ADR-015) | H |

## Lampiran B. Template Data Contract (per resource)

| Butir | Isi |
|---|---|
| Resource dan versi | misalnya `publications` v1 |
| Sumber otoritatif | |
| Data Owner | |
| Definisi bisnis resource | |
| Daftar field | nama, tipe, definisi, contoh, klasifikasi, boleh null |
| Atribut batas baris yang didukung | misalnya `organization_id`, `year` |
| Filter yang diizinkan | |
| Kesegaran data dan `data_as_of` | |
| Aturan kualitas data | |
| Volume perkiraan | |
| Disetujui oleh dan tanggal | |

## Lampiran C. Pemetaan Temuan Evaluasi ke Rencana

| Temuan | Ditangani di | Tenggat |
|---|---|---|
| EV-K1 Data plane lewat control plane | §2.1–2.2, ADR-002, EP-05 | Gate 0 (keputusan), R0 (bukti) |
| EV-K2 Edisi gateway | ADR-001, EP-04, aksi 30 hari minggu 3–4 | Gate 0 |
| EV-K3 Batas baris | FR-023, EP-05, kriteria R1 | R1 |
| EV-K4 MVP tidak terdefinisi | §3 rencana rilis, §3.2 MoSCoW | PRD v1.1 (minggu ke-4) |
| EV-K5 Prasyarat tata kelola | §9 keluaran tata kelola, §6.4 Komite, Gate 0 | Minggu ke-6 |
| EV-T1 State machine | EP-08; rancangan di Laporan Evaluasi §9 | R1 |
| EV-T2 Model data | EP-05, EP-08, EP-09, EP-10; perubahan ERD di Laporan Evaluasi §10 | Desain F1, diterapkan R1 |
| EV-T3 Konsistensi provisioning | FR-024, EP-09 | R1 |
| EV-T4 Revocation | NFR-13, ADR-003, EP-05 | R0 (uji), R1 |
| EV-T5 Akses atas nama pengguna | ADR-006, EP-14 | R3 |
| EV-T6 Kompleksitas stack | §1.3, §2.1, ADR-004, ADR-009 | Ditinjau setiap gate |
| EV-T7 KPI | §12 KPI, baseline di F0 | Minggu ke-4 |
| EV-T8 Adapter | Lampiran A dan B, EP-01, EP-06 | Minggu ke-10 (pilot) |
| EV-S1 Pagination | FR-027, ADR-007 | R1 |
| EV-S2 Identifier | ADR-008, EP-11 | R2 |
| EV-S3 Audit tahan ubah | EP-10 | R1 |
| EV-S4 SLA approval | FR-025, NFR-14, EP-12 | R2 |
| EV-S5 Developer experience | FR-026, EP-07, §13 | R1–R2 |
| EV-S6 Keterlacakan | §3.3 Given/When/Then, §8.4 matriks | Mulai F1 |
| EV-S7 Tidak ada ADR | §10 daftar ADR | Mulai F0 |
| EV-S8 Sandbox | FR-015, EP-11 | R2 |
| EV-S9 Effort dan biaya | §5 estimasi, §6 tim, §7 infrastruktur dan kategori biaya | F0 (estimasi rupiah) |
| EV-S10 Model operasi | §14, EP-13 | R2 |
| EV-S11 Kebijakan pendukung | §9 (SOP, Terms of Use, retensi, prosedur insiden) | Minggu ke-16 s.d. 32 |
| EV-R1 s.d. EV-R5 Mutu dokumen | PRD v1.1 (Laporan Evaluasi §12) | Minggu ke-4 |
