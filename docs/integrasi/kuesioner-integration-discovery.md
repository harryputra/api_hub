# Kuesioner Integration Discovery — sistem sumber

| | |
| --- | --- |
| **Versi** | 1.0, 15 Desember 2026 |
| **Pengganti** | Lampiran A `RENCANA_PENGEMBANGAN_POLMAN_API_HUB.md` (template 12 butir) |
| **Diisi oleh** | System Owner bersama kontak teknis sistem (Unit TI atau vendor) |
| **Pewawancara** | Tech Lead API Hub atau orang yang ditunjuk Product Owner |
| **Waktu** | ±60 menit wawancara, ditambah ±30 menit pemeriksaan teknis bila akses diberikan |
| **Kaitan** | [ADR-015](../adr/ADR-015-strategi-integrasi-sumber.md), [rencana pilot](../poc/ADR-015-rencana-pilot.md) |

## Cara memakai kuesioner ini

1. Isi satu salinan per sistem sumber. Simpan sebagai
   `docs/integrasi/sumber/<kode-sistem>.md` (contoh: `siakad.md`).
2. Jawab sesuai keadaan sekarang, bukan rencana. Rencana ditulis di bagian E.
3. Jawaban "belum tahu" boleh. Tulis siapa yang dapat menjawab dan kapan.
4. **Jangan** menempelkan contoh data asli, kredensial, alamat IP internal, atau tangkapan layar
   berisi data pribadi ke berkas ini. Nama tabel dan kolom boleh ditulis.
5. Setelah terisi, pewawancara mengisi bagian H (pemetaan strategi) dan meminta tanda tangan
   System Owner di bagian I.

Kode pertanyaan (A1, C7, dan seterusnya) dipakai sebagai rujukan di ADR, deskriptor, dan tiket.

## A. Identitas dan pengelola

| Kode | Pertanyaan | Jawaban |
| --- | --- | --- |
| A1 | Nama sistem, singkatan, dan versi yang berjalan | |
| A2 | Fungsi utama sistem dalam satu kalimat | |
| A3 | Unit pemilik bisnis (System Owner) dan nama penanggung jawab | |
| A4 | Kontak teknis harian: nama, unit, cara menghubungi | |
| A5 | Pengembang dan pemelihara: Unit TI internal, vendor, atau sistem nasional (PDDikti, SISTER, SINTA, dan sejenisnya)? | |
| A6 | Bila vendor: nama vendor, nomor kontrak, masa berlaku, dan apakah kontrak mencakup akses data oleh sistem lain | |
| A7 | Apakah kode sumber dan skema basis data dapat diakses Polman? | |
| A8 | Lokasi server: ruang server kampus, cloud, atau dikelola vendor | |
| A9 | Jam layanan resmi dan siapa yang menangani gangguan di luar jam kerja | |

## B. Data dan volume

| Kode | Pertanyaan | Jawaban |
| --- | --- | --- |
| B1 | Domain data yang dikelola (akademik, kepegawaian, publikasi, keuangan, penelitian, lainnya) | |
| B2 | Entitas utama yang dibutuhkan aplikasi lain (contoh: mahasiswa, dosen, mata kuliah, publikasi) | |
| B3 | Perkiraan jumlah baris per entitas utama saat ini | |
| B4 | Laju perubahan: berapa baris berubah per hari, dan kapan puncaknya (awal semester, wisuda, akhir tahun) | |
| B5 | Apakah sistem ini sumber otoritatif untuk entitas tersebut? Bila tidak, sistem mana yang otoritatif? | |
| B6 | Kolom data pribadi yang ada (NIK, alamat, nomor HP, nama ibu, data kesehatan, nilai, gaji, dan sejenisnya) | |
| B7 | Apakah data pribadi disimpan di tabel yang sama dengan data umum, atau dipisah? | |
| B8 | Kode dan singkatan yang dipakai (status, jenis, kategori): apakah ada daftar resminya? | |
| B9 | Apakah ada penghapusan lunak (kolom penanda terhapus) atau arsip per tahun? | |
| B10 | Masalah kualitas data yang sudah diketahui (duplikat, isian kosong, format tanggal tidak seragam) | |
| B11 | Kesegaran yang dibutuhkan konsumen: seketika, per jam, atau harian | |

## C. Interface yang tersedia

### C.1 API

| Kode | Pertanyaan | Jawaban |
| --- | --- | --- |
| C1 | Apakah sistem menyediakan API (REST, SOAP, GraphQL)? Sertakan tautan dokumentasi bila ada | |
| C2 | Autentikasi API: tanpa autentikasi, API key, OAuth2 client credentials, token pengguna, atau lainnya | |
| C3 | Cara pagination: nomor halaman, offset, kursor, atau tanpa pagination | |
| C4 | Batas laju dan kuota API (request per detik, per hari) | |
| C5 | Apakah API mendukung filter berdasarkan unit kerja dan tahun? | |
| C6 | Kestabilan API: apakah versinya dijaga, dan seberapa sering berubah tanpa pemberitahuan? | |

### C.2 Basis data

| Kode | Pertanyaan | Jawaban |
| --- | --- | --- |
| C7 | DBMS dan versinya (MySQL, MariaDB, PostgreSQL, SQL Server, Oracle, lainnya) | |
| C8 | Apakah ada *read replica* atau server cadangan yang boleh dibaca? | |
| C9 | Character set dan collation basis data (contoh: latin1, utf8mb4) | |
| C10 | Zona waktu yang dipakai kolom tanggal dan waktu (WIB, UTC, atau tidak jelas) | |
| C11 | Apakah tabel memiliki primary key, foreign key, dan index pada kolom unit kerja dan tahun? | |
| C12 | Apakah ada kolom waktu perubahan terakhir (`updated_at` atau sejenisnya) yang terisi andal? | |
| C13 | Apakah sudah ada view, *stored procedure*, atau skema khusus untuk aplikasi lain? | |

### C.3 Ekspor dan event

| Kode | Pertanyaan | Jawaban |
| --- | --- | --- |
| C14 | Apakah sistem dapat mengekspor berkas terjadwal (CSV, Excel, JSON)? Format dan jadwalnya? | |
| C15 | Apakah sistem dapat mengirim notifikasi atau event saat data berubah (webhook, antrean pesan)? | |

## D. Kesediaan dan batasan

| Kode | Pertanyaan | Jawaban |
| --- | --- | --- |
| D1 | Bersediakah System Owner membuat **view integrasi** khusus API Hub yang hanya berisi kolom yang disepakati? | |
| D2 | Bersediakah membuat **user basis data hanya-SELECT** yang hanya dapat membaca view atau tabel tertentu? | |
| D3 | Bila view tidak mungkin: bolehkah API Hub membaca tabel langsung dengan user hanya-SELECT? | |
| D4 | Bolehkah API Hub menyimpan salinan berkala (replika) data di server data plane API Hub? | |
| D5 | Jam sibuk yang harus dihindari (contoh: KRS, input nilai, penggajian) | |
| D6 | Batas beban yang diizinkan: request atau kueri per detik, durasi kueri maksimum | |
| D7 | Jendela pemeliharaan rutin dan cara pemberitahuannya | |
| D8 | Siapa yang menyetujui akses baru ke sistem ini, dan berapa lama prosesnya? | |
| D9 | Biaya atau perubahan kontrak bila vendor harus membuat view, user, atau API baru | |

## E. Perubahan

| Kode | Pertanyaan | Jawaban |
| --- | --- | --- |
| E1 | Rencana perubahan sistem 12 bulan ke depan (ganti versi, migrasi, ganti vendor, pensiun) | |
| E2 | Seberapa sering skema basis data berubah (per semester, per tahun, jarang)? | |
| E3 | Bagaimana perubahan skema diberitahukan ke pihak lain saat ini? | |
| E4 | Bersediakah memberi tahu API Hub minimal 14 hari sebelum perubahan skema atau API? | |
| E5 | Apakah ada lingkungan uji (*staging*) dengan data sintetis atau tersamarkan yang boleh dipakai API Hub? | |

## F. Keamanan dan jaringan

| Kode | Pertanyaan | Jawaban |
| --- | --- | --- |
| F1 | Zona jaringan server sistem (DMZ, jaringan internal, cloud) | |
| F2 | Firewall: apakah server data plane API Hub dapat dibuka aksesnya ke port basis data atau API sistem ini? | |
| F3 | Apakah koneksi mendukung TLS (basis data dan API)? | |
| F4 | Kebijakan rotasi kredensial dan siapa yang memegang kredensial | |
| F5 | Apakah akses basis data tercatat (audit log)? Berapa lama log disimpan? | |
| F6 | Insiden keamanan atau kebocoran data dalam 24 bulan terakhir yang relevan dengan integrasi | |
| F7 | Klasifikasi tiap kelompok kolom menurut System Owner: PUBLIC, INTERNAL, RESTRICTED, atau CONFIDENTIAL (SDD §6, §8.3) | |

## G. Konsumen saat ini

| Kode | Pertanyaan | Jawaban |
| --- | --- | --- |
| G1 | Aplikasi yang saat ini terhubung langsung ke basis data sistem ini: nama, pemilik, cara akses | |
| G2 | Akun basis data yang dipakai aplikasi tersebut: bersama atau terpisah per aplikasi, hak baca saja atau juga tulis | |
| G3 | Data apa yang diambil tiap aplikasi, dan seberapa sering | |
| G4 | Ekspor manual rutin (Excel, salinan basis data) yang dikirim ke unit lain | |
| G5 | Masalah yang pernah terjadi akibat akses langsung (beban, kebocoran, aplikasi rusak setelah perubahan skema) | |

## H. Pemetaan jawaban ke strategi (diisi pewawancara)

Gunakan tabel ini untuk memilih strategi per resource. Strategi S1–S5 dijelaskan di
[ADR-015](../adr/ADR-015-strategi-integrasi-sumber.md). Ambil baris pertama yang cocok dari atas
ke bawah.

| Kondisi (kode jawaban) | Strategi | Catatan |
| --- | --- | --- |
| API stabil tersedia (C1, C6) dan mendukung filter unit kerja (C5) | S2 HTTP deklaratif | Bila batas laju API (C4) di bawah kebutuhan, pakai S5 dengan sumber API |
| Bersedia membuat view dan user hanya-SELECT (D1, D2), sumber sanggup menerima beban (D5, D6) | S3 SQL ke view integrasi | Strategi bawaan yang diharapkan |
| Bersedia view (D1), tetapi sumber rapuh atau batas beban rendah (D5, D6) | S5 replika dari view | Butuh persetujuan replika (D4) dan klasifikasi data pribadi |
| Tidak bersedia view, membolehkan baca tabel (D3) | S4 SQL langsung ke tabel | Pilihan terakhir; wajib pemeriksa drift dan pemberitahuan perubahan (E4) |
| Tidak bersedia view maupun baca tabel, ada ekspor terjadwal (C14) | S5 replika dari berkas ekspor | Kesegaran mengikuti jadwal ekspor |
| Logika tidak muat deskriptor (agregasi lintas sumber, aturan bisnis rumit) | S1 adapter ditulis tangan | Catat alasan; dihitung di ambang peninjauan ADR-015 |
| Tidak ada akses sama sekali | Tidak diintegrasikan | Catat sebagai risiko di rencana rilis |

| Resource | Strategi terpilih | Alasan (kode jawaban) | Risiko yang dicatat |
| --- | --- | --- | --- |
| | | | |

## I. Pengesahan

| Peran | Nama | Tanggal | Paraf |
| --- | --- | --- | --- |
| System Owner | | | |
| Kontak teknis | | | |
| Pewawancara | | | |
