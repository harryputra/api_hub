# Rencana pilot ADR-015 — Strategi integrasi sistem sumber

| | |
| --- | --- |
| **ADR** | [ADR-015](../adr/ADR-015-strategi-integrasi-sumber.md) |
| **Status** | Disetujui untuk dijalankan 15 Desember 2026; Fase A dimulai |
| **Pembaca** | Tech Lead / Solution Architect, Security Reviewer, tim inti |
| **Dampak jadwal** | Portal R1 bergeser 4–6 minggu (disetujui 15 Des 2026) |
| **Branch** | `feat/pilot-integrasi-sumber` |

## 1. Tujuan

Pilot menjawab satu pertanyaan dengan angka: **strategi integrasi mana yang paling aman, murah,
dan tahan perubahan untuk setiap kondisi sistem sumber?** Hasilnya menetapkan strategi bawaan di
ADR-015 sebelum adapter Employee R1 dibangun.

Pilot tidak menjawab kesediaan System Owner membuat view atau memberi akses. Hal itu dijawab
kuesioner Integration Discovery
([kuesioner](../integrasi/kuesioner-integration-discovery.md)), yang dijalankan terpisah.

## 2. Asumsi kerja

Sistem sumber Polman belum diketahui (15 Des 2026). Sampai kuesioner terisi, pilot memakai asumsi
berikut. Setiap asumsi diganti fakta begitu jawaban kuesioner masuk.

| ID | Asumsi | Dasar |
| --- | --- | --- |
| AP-01 | Sistem akademik internal memakai MySQL atau MariaDB dengan skema lama | Pola umum aplikasi kampus yang dikembangkan sendiri |
| AP-02 | Sistem kepegawaian memakai PostgreSQL dengan skema relatif rapi | Pembanding kondisi terbaik |
| AP-03 | Data dosen dan publikasi juga tersedia di sistem vendor atau nasional yang hanya dapat diakses lewat REST API | Perlu dicek: SISTER, SINTA, Neo Feeder PDDikti |
| AP-04 | Sebagian System Owner bersedia membuat view, sebagian tidak | Karena itu S3 dan S4 sama-sama diuji |
| AP-05 | Sebagian sumber tidak sanggup menerima beban per request pada jam sibuk | Karena itu S5 diuji |

## 3. Strategi yang diuji

| Kode | Strategi | Resource percobaan | Sumber |
| --- | --- | --- | --- |
| S1 | Adapter ditulis tangan (pembanding) | `publications` | `mock-source` (sudah ada) |
| S2 | HTTP deklaratif | `publications` | `vendor-mock` (REST gaya vendor) |
| S3 | SQL generik ke view integrasi | `students`, `lecturers` | `siakad-mock`, `simpeg-mock` |
| S4 | SQL generik langsung ke tabel | `students` | `siakad-mock` |
| S5 | Replika berkala, dilayani dari PostgreSQL data plane | `students` | `siakad-mock` |

Resource yang sama dilayani lebih dari satu strategi agar perbandingannya adil: `students` lewat
S3, S4, dan S5; `publications` lewat S1 dan S2.

## 4. Sumber tiruan

Semua data sintetis dan dibangkitkan deterministik. Kode unit memakai
`SYNTHETIC_ORGANIZATION_UNITS` (`packages/contracts`), sama dengan Mock Source dan seed demo.

| Sumber | Teknologi | Isi | Masalah yang sengaja ditanam |
| --- | --- | --- | --- |
| `siakad-mock` | MySQL 8.4, `sql_mode` longgar | 50.000 mahasiswa, 12 program studi | Tanpa foreign key; hanya primary key; kode status satu huruf (`A`, `C`, `L`, `D`, `K`) ditambah kode tak terdokumentasi `X`; tanggal `0000-00-00`; tabel latin1; nama dengan apostrof; baris terhapus lunak (`is_deleted`); program studi sebagai `id_prodi` numerik; kolom sensitif (NIK, nama ibu, alamat, nomor HP) di tabel yang sama |
| `simpeg-mock` | PostgreSQL 17 | ±1.000 pegawai (dosen dan tendik), 12 unit kerja | Pembanding rapi: foreign key, index, `timestamptz`; kolom sensitif (NIK, alamat) di tabel yang sama |
| `vendor-mock` | REST (dibangun di tahap A2) | Publikasi | Pagination nomor halaman, API key di header, batas laju 5 request per detik, latensi tidak stabil, nama field berbahasa Indonesia |

**Paket integrasi.** `siakad-mock` dinaikkan tanpa view, meniru keadaan sebelum System Owner
bekerja sama, sehingga S4 diukur pada kondisi apa adanya. Paket integrasi
(`infra/pilot/siakad-mock/paket-integrasi.sh`) meniru pekerjaan System Owner: membuat basis data
`apihub_integrasi` berisi view `v_mahasiswa`, index pendukung, dan user hanya-SELECT ke view itu.
Paket dipasang harness sebelum S3 diukur. `simpeg-mock` sudah memiliki skema `apihub` berisi view
`v_dosen` sejak awal.

## 5. Kriteria

Ambang di bawah berlaku untuk setiap kombinasi strategi dan resource.

| ID | Dimensi | Ukuran | Cara ukur | Ambang |
| --- | --- | --- | --- | --- |
| K-1 | Keamanan (gugur) | Suite kebocoran: field di luar hak, batas baris, nilai filter berisi injeksi, nilai enum tak dikenal, kursor dari client lain | Uji otomatis yang sama untuk semua strategi | 100% lulus. Satu kegagalan menggugurkan strategi itu |
| K-2 | Upaya onboarding | Jam-orang dan baris konfigurasi atau kode dari "sumber siap" sampai "lulus contract test" | Dicatat per resource di log pilot | Strategi deklaratif ≤1 hari-orang per resource |
| K-3 | Kinerja | p95 overhead Data Service, tanpa waktu sumber | k6, 250 RPS, 5 menit | ≤100 ms (NFR-02) |
| K-4 | Beban ke sumber | Baris yang diperiksa per request; rencana kueri | `performance_schema` (MySQL), `pg_stat_statements` dan `EXPLAIN` (PostgreSQL) | Tanpa *full scan* untuk filter dan batas yang diizinkan; baris diperiksa ≤ 2 × `page_size` + 1 |
| K-5 | Tahan perubahan | Skenario P-1–P-5 (bagian 6) | Harness menyuntikkan perubahan saat beban berjalan | Gagal aman (502, atau record dibuang dan dihitung) dan terdeteksi pemeriksa drift ≤24 jam. Data salah yang lolos diam-diam = gagal |
| K-6 | Kesegaran (S5) | Umur data terhadap sumber | `data_as_of` dibanding waktu perubahan | ≤ 2 × interval sinkron |
| K-7 | Operasi | Deskriptor salah yang lolos ke runtime; komponen tambahan | Kumpulan deskriptor salah di uji CI; daftar periksa | 0 deskriptor salah lolos; komponen tambahan dicatat |
| K-8 | Pembatalan kueri | Selisih antara tenggat request dan kueri berhenti di server | Kueri lambat buatan (`SLEEP`, `pg_sleep`) | Kueri berhenti ≤1 detik setelah tenggat |

**Matriks skor.** Strategi yang lulus K-1 diberi skor 1–5 per dimensi dengan bobot usulan: tahan
perubahan 30%, upaya onboarding 25%, beban ke sumber 20%, kinerja 15%, operasi 10%. Kesegaran dan
pembatalan kueri dinilai lulus atau gagal. Bobot dapat diubah Tech Lead sebelum Fase A4 dimulai,
tidak sesudah angka keluar.

## 6. Skenario perubahan skema (K-5)

| ID | Perubahan di sumber | Perilaku yang diharapkan |
| --- | --- | --- |
| P-1 | Kolom baru ditambahkan | Tidak berdampak; kolom tidak pernah keluar |
| P-2 | Kolom yang dipetakan diganti nama | Request gagal aman (502 `UPSTREAM_ERROR`); drift terdeteksi |
| P-3 | Tipe kolom berubah (misalnya angka menjadi teks) | Record tidak valid dibuang dan dihitung, atau 502 bila >10%; drift terdeteksi |
| P-4 | View atau tabel dihapus | 503 atau 502 tanpa membocorkan detail; health sumber merah; drift terdeteksi |
| P-5 | Kode enum baru muncul (misalnya status `N`) | Record dibuang dan dihitung; tidak pernah dikirim dengan nilai mentah |

## 7. Tahapan

| Tahap | Isi | Keluaran |
| --- | --- | --- |
| A1 | Sumber tiruan `siakad-mock` dan `simpeg-mock`, paket integrasi, format deskriptor beserta validasinya | Compose mode `pilot`; paket `@apihub/source-descriptor`; deskriptor contoh |
| A2 | Mesin SQL (PostgreSQL, MySQL) dan HTTP deklaratif di Data Service; `vendor-mock` | Strategi S2–S4 melayani endpoint percobaan |
| A3 | Job replika (S5) dan pemeriksa drift di Worker | S5 dan deteksi drift |
| A4 | Harness `pnpm poc:integration`: suite kebocoran, beban, beban sumber, skenario P-1–P-5, pembatalan kueri | Angka per kriteria |
| A5 | Laporan `docs/poc/ADR-015-hasil-pilot.md` dan pembaruan ADR-015 | Strategi bawaan per kondisi sumber |
| B | Satu sumber nyata pertama yang tersedia, dengan harness dan kriteria yang sama | Konfirmasi atau koreksi hasil Fase A |

Perkiraan Fase A: 4–6 minggu-orang. Kuesioner (bagian 1) dapat dijalankan kapan saja; hasilnya
mengganti asumsi di bagian 2.

## 8. Di luar cakupan pilot

Operasi tulis, asisten AI, ERD, UI portal untuk koneksi dan deskriptor, distribusi deskriptor
tanpa deploy, serta dialek selain PostgreSQL dan MySQL.

## 9. Cara menjalankan (tahap A1)

```bash
corepack pnpm pilot:sources up                  # naikkan siakad-mock dan simpeg-mock (port 1858x)
corepack pnpm pilot:sources integrasi           # pasang paket integrasi siakad (view + index + user)
corepack pnpm pilot:sources status              # jumlah baris dan keberadaan view
corepack pnpm pilot:sources down                # bongkar stack beserta volumenya
corepack pnpm check:descriptors                 # validasi deskriptor di infra/pilot/descriptors
```

Harness membuat `.poc/pilot/.env.pilot` dengan secret acak (di-gitignore). Stack `apihub-pilot`
terisolasi dari mode lain; semua port di-bind ke 127.0.0.1.
