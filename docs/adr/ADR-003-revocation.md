# ADR-003 — Distribusi kebijakan dan revocation lewat snapshot Redis dengan invalidasi

| | |
| --- | --- |
| **Status** | Diusulkan |
| **Tanggal** | 8 Desember 2026 |
| **Tenggat keputusan** | Minggu ke-6 (Gate 0) |
| **Pengambil keputusan** | Tech Lead / Solution Architect; ditinjau Security Reviewer |
| **Temuan terkait** | EV-T4, EV-K1 |
| **Kebutuhan terkait** | FR-008, FR-009, FR-021, NFR-01, NFR-13 |
| **Rujukan SDD** | §3.3, §5.8 (Gambar 9), §6.5, §7.5, §9.5, §12.2 (E2E-02, RS-01, RS-02) |

## Konteks

Access token berlaku 300 detik, sedangkan NFR-13 menuntut pencabutan akses efektif ≤60 detik (EV-T4). ADR-002 melarang Data Service membaca PostgreSQL atau memanggil control plane saat melayani request. Data Service karena itu membutuhkan salinan kebijakan yang cepat dibaca, cepat diperbarui, dan aman ketika salinan itu tidak dapat dipastikan kebenarannya.

## Faktor penentu

1. Revocation ≤60 detik, dapat diukur terus-menerus.
2. Tidak ada dependensi sinkron data plane ke control plane.
3. Snapshot lama tidak pernah menimpa snapshot yang lebih baru.
4. Perilaku *fail closed* yang dapat diprediksi dan diuji.
5. Sederhana dioperasikan oleh tim lima orang dengan komponen yang sudah ada (Redis).

## Opsi yang dipertimbangkan

| Opsi | Ringkasan | Alasan ditolak |
| --- | --- | --- |
| A. Hanya token berumur pendek | Andalkan kedaluwarsa token | 300 detik melampaui target 60 detik; memperpendek token menaikkan beban Keycloak |
| B. Introspection ke Keycloak per request | Status token ditanyakan setiap request | Keycloak menjadi dependensi kritis jalur data; latency dan beban naik; grant API HUB tetap tidak diketahui Keycloak |
| C. Data Service membaca PostgreSQL per request | Konsistensi kuat | Melanggar ADR-002; PostgreSQL menjadi dependensi kritis data plane |
| D. Grant lengkap di dalam JWT | Tanpa lookup | Revocation tetap menunggu token kedaluwarsa; token membengkak |
| E. Control plane mendorong kebijakan langsung ke setiap replika Data Service | Data Service memegang seluruh kebijakan di memori | Control plane harus mengenal semua replika; replika baru bergantung pada control plane saat start |
| **F. Snapshot per client di Redis + invalidasi** | Dipilih | – |

## Keputusan

Diusulkan **opsi F**. PostgreSQL tetap sumber kebenaran; Redis hanya salinan yang dapat dibangun ulang.

### 1. Generation dan kompilasi

- Kolom `oauth_clients.policy_generation` dinaikkan dalam transaksi yang sama dengan setiap perubahan yang memengaruhi snapshot client: transisi grant, perubahan scope, field, atau batas, serta status credential.
- `packages/policy` mengompilasi `ClientPolicy` (SDD §7.5) dari PostgreSQL. Generation dan isi snapshot dibaca dalam satu transaksi baca (REPEATABLE READ), sehingga generation selalu sesuai dengan isinya.
- Snapshot berisi grant berstatus `active` dan `suspended`. Client yang dicabut tetap punya snapshot berstatus `revoked` sampai 30 hari, lalu kuncinya dihapus job rekonsiliasi.

### 2. Dua jalur penulisan

1. **Jalur cepat.** Setelah transaksi commit, Management API mengompilasi dan menulis snapshot, lalu menerbitkan pesan invalidasi ke kanal `apihub:policy:v1:invalidate`. Kegagalan jalur ini tidak membatalkan transaksi.
   Pesan berisi `client_id` polos, diterbitkan skrip Lua penulis snapshot di langkah yang sama. Penerima selalu membaca ulang snapshot dari Redis, jadi `generation` tidak ikut dikirim: nilai yang sah selalu yang tersimpan, dan resolver tidak pernah menurunkan generation. Pesan `*` berarti buang seluruh cache L1; Data Service memakainya sendiri setelah tersambung ulang ke Redis. (Disesuaikan dengan implementasi R0; rancangan awal menulis `{client_id, generation}`.)
2. **Jalur terjamin.** Transaksi yang sama menulis event outbox. Worker memprosesnya, mengompilasi ulang dari kondisi terkini, menulis snapshot, dan menerbitkan invalidasi. Event diproses *at-least-once*; penulisan ulang aman karena idempoten.

Kedua jalur memakai skrip Lua yang sama: snapshot ditulis hanya bila `generation` baru lebih besar atau sama dengan yang tersimpan. Generation yang sama berarti isi yang sama, sehingga penulisan ulang tidak mengubah apa pun.

### 3. Pembacaan di Data Service

- Cache memori (L1) per client dengan umur 10 detik (dapat diatur, maksimum 30 detik). Pengambilan ke Redis untuk satu client digabung (*single flight*) agar tidak terjadi lonjakan.
- Pesan invalidasi menghapus entri L1 bila generation di L1 lebih kecil dari generation di pesan.
- Snapshot dengan `environment` berbeda dari environment Data Service ditolak.
- Daftar tolak darurat `apihub:policy:v1:denylist` disegarkan tiap 5 detik dan setiap kali ada invalidasi. Client di daftar itu ditolak 403 `GRANT_INACTIVE` apa pun isi snapshotnya.

### 4. Heartbeat dan sinkron penuh

- Management API dan Worker menulis `refreshed_at` di `apihub:policy:v1:meta` setiap 60 detik, hanya setelah `SELECT 1` ke PostgreSQL berhasil. Heartbeat dari salah satunya sudah cukup, sehingga Worker yang mati tidak memicu penolakan.
- Heartbeat **tidak** membuat `policy:meta` bila kunci itu tidak ada. Kunci yang hilang berarti isi Redis mungkin hilang; Worker lalu menjalankan sinkron penuh (kompilasi dan tulis semua client), dan baru setelah itu menulis `policy:meta`. Urutan ini mencegah client sah terkena 403 `NO_ACTIVE_GRANT` karena snapshot-nya belum ditulis ulang.
- Sinkron penuh juga dapat dipicu manual (runbook RB-01).

### 5. Aturan *fail closed*

| Kondisi yang dilihat Data Service | Perilaku |
| --- | --- |
| Redis tidak terjangkau | Pakai L1 selama umurnya ≤30 detik; setelah itu 503 `POLICY_UNAVAILABLE` |
| `policy:meta` tidak ada | 503 `POLICY_UNAVAILABLE` |
| `policy:meta` lebih tua dari 15 menit | 503 `POLICY_UNAVAILABLE` |
| `policy:meta` segar, snapshot client tidak ada | 403 `NO_ACTIVE_GRANT` |
| Snapshot ada, `client_status` bukan `active` atau `rotating` | 403 `GRANT_INACTIVE` |
| Client ada di daftar tolak darurat | 403 `GRANT_INACTIVE` |

Batas 15 menit berarti data plane tetap melayani selama 15 menit saat PostgreSQL atau seluruh control plane mati, lalu menolak secara aman (Rencana §2.2). Angka ini menunggu konfirmasi di Gate 0 (SDD PT-08).

## Konsekuensi

**Positif.**

- Revocation tipikal ≤5 detik, terburuk ≤30 detik selama Redis sehat; jauh di bawah target 60 detik.
- Data plane tetap berjalan saat control plane mati, dalam batas waktu yang diketahui.
- Snapshot tidak pernah mundur ke versi lebih lama, walaupun dua jalur menulis bersamaan.
- Redis tidak perlu di-backup karena isinya dapat dibangun ulang dari PostgreSQL.

**Negatif.**

- Redis menjadi dependensi kritis data plane, padahal pada R0–R1 hanya satu node (SDD UT-01, RT-01).
- Dua jalur penulisan menambah kode yang harus idempoten dan diuji.
- Bila jalur cepat gagal dan Worker mati bersamaan, revocation tertunda sampai Worker pulih. Dimitigasi alert `OutboxStale` (>60 detik) dan daftar tolak darurat.
- Keycloak berbagi klaster PostgreSQL. Bila PostgreSQL mati, token baru tidak terbit dan data plane efektif hanya bertahan ±5 menit, bukan 15 menit (SDD RT-08).

## Validasi

| Uji | Harapan |
| --- | --- |
| E2E-02 | Grant dicabut; request berikutnya dengan token lama ditolak 403 dalam ≤60 detik; waktunya dilaporkan |
| RS-01 | Redis dihentikan: layanan dari L1 ≤30 detik, lalu 503; pulih otomatis |
| RS-02 | PostgreSQL dan Management API dihentikan: data plane tetap melayani sampai 15 menit, lalu 503 |
| Unit | Skrip Lua menolak generation lebih kecil; urutan sinkron penuh sebelum meta; aturan *fail closed* |
| Metrik produksi | p99 `apihub_policy_propagation_seconds` ≤60 detik (SLO SDD §11.6) |

## Ambang peninjauan ulang

- Lebih dari 5.000 client atau snapshot lebih besar dari 256 KB: pecah snapshot per grant.
- SLO revocation dilanggar dua bulan berturut-turut: evaluasi ulang umur L1 dan jalur invalidasi.
- Redis HA (R2) belum tersedia saat GA: tinjau ulang apakah availability NFR-01 masih realistis.

## Rujukan

- `docs/EVALUASI_PRD_POLMAN_API_HUB.md` EV-T4.
- `docs/RENCANA_PENGEMBANGAN_POLMAN_API_HUB.md` §2.2, §2.3, §10.
- `docs/SDD.md` §3.3, §5.8, §6.5, §7.5, §9.5.
