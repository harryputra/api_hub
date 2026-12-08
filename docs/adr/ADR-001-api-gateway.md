# ADR-001 — Apache APISIX mode standalone sebagai gateway tipis

| | |
| --- | --- |
| **Status** | Diusulkan; PoC 8 Desember 2026 memenuhi 8 dari 8 kriteria (PoC-4 dengan catatan run), menunggu pengesahan Gate 0 |
| **Tanggal** | 8 Desember 2026 |
| **Tenggat keputusan** | Minggu ke-6 (Gate 0) |
| **Pengambil keputusan** | Tech Lead / Solution Architect; ditinjau Security Reviewer |
| **Temuan terkait** | EV-K2, EV-T6; PRD TBD-07 |
| **Kebutuhan terkait** | FR-009, FR-010, FR-024, NFR-02, NFR-04, NFR-12 |
| **Rujukan SDD** | §3.3, §5.4, §9.1, §9.2, §12.2 (LT-02, RS-05) |

## Konteks

PRD v1.0 menempatkan Kong sebagai gateway yang memvalidasi token OIDC, menegakkan scope, dan membatasi laju, tanpa menyebut edisinya. Validasi token berbasis discovery dan JWKS di Kong hanya tersedia pada edisi Enterprise. Plugin `jwt` di edisi open source membutuhkan kunci publik yang didaftarkan statis per consumer, sehingga rotasi kunci penanda tangan Keycloak dapat memutus seluruh API bila kunci di gateway tidak ikut diperbarui (EV-K2).

Proyek wajib memakai perangkat lunak open source tanpa lisensi berbayar (Rencana A-02). Tim inti lima orang, sehingga setiap komponen operasional tambahan harus dibenarkan (EV-T6). Beban acuan 10–50 RPS rata-rata dan 100–250 RPS puncak.

ADR-002 dan ADR-003 menempatkan keputusan otorisasi akhir (grant, kuota per client, batas baris, field) di Data Service. Gateway karena itu tidak perlu memahami grant.

## Faktor penentu

1. Validasi JWT lewat JWKS dengan rotasi kunci otomatis, tanpa lisensi berbayar.
2. Validasi audience dan scope per rute.
3. Konfigurasi sebagai kode yang dapat di-review dan diperiksa *drift*-nya (FR-024).
4. Komponen operasional minimum; tidak ada basis data tambahan untuk gateway.
5. Overhead kecil: p95 ≤20 ms pada 250 RPS.
6. Penolakan di gateway dapat memakai format galat yang sama dengan Data Service (RFC 9457 dengan `code` dan `request_id`).

## Opsi yang dipertimbangkan

| Opsi | Ringkasan | Kelebihan | Kekurangan |
| --- | --- | --- | --- |
| **A. APISIX 3.x standalone** | Konfigurasi dari berkas YAML (`config_provider: yaml`), plugin `openid-connect` dengan `bearer_only` dan `use_jwks` | Open source; JWKS diambil otomatis; tanpa etcd dan Admin API; berkas dapat dibangkitkan dari katalog dan dibandingkan di CI | Perubahan rute harus lewat pipeline; plugin `openid-connect` tidak memetakan token ke consumer, sehingga kuota per client tidak dapat dilakukan di gateway |
| B. APISIX 3.x dengan etcd dan Admin API | Konfigurasi dinamis lewat API | Perubahan rute tanpa deploy berkas | etcd harus dirawat dan dicadangkan; Admin API harus diamankan; *drift* lebih sulit dideteksi |
| C. Kong open source + plugin `jwt` | Kunci publik didaftarkan per consumer | Ekosistem luas, banyak dokumentasi | Rotasi JWKS memerlukan sinkronisasi buatan sendiri; risiko API terputus saat rotasi kunci |
| D. Kong Enterprise | Plugin OIDC lengkap | Fitur paling lengkap | Biaya lisensi, bertentangan dengan A-02 |
| E. Reverse proxy tanpa validasi token | Nginx atau Traefik untuk TLS, batas laju per IP, dan request ID; semua validasi di Data Service | Komponen paling sedikit | Tidak ada penolakan di tepi; seluruh beban penolakan jatuh ke Data Service |

## Keputusan

Diusulkan **opsi A**, dengan syarat lulus seluruh kriteria PoC di bawah. Opsi E menjadi rancangan cadangan.

Ketentuan konfigurasi:

- APISIX berjalan sebagai `deployment.role: data_plane` dengan `config_provider: yaml`. Berkas `apisix.yaml` dibangkitkan skrip dari katalog (endpoint dan scope), diakhiri penanda `#END`, dan dimuat ulang APISIX tanpa restart. Secret client gateway dibaca dari variabel environment, tidak ditulis di berkas.
- Setiap rute data memakai plugin:
  - `openid-connect`: `bearer_only: true`, `use_jwks: true`, discovery realm `apihub-clients`, `client_id` `api-hub-data`, `claim_validator.audience.required: true` dan `match_with_client_id: true`, `required_scopes` sesuai scope endpoint.
  - `limit-req` dengan kunci alamat IP.
  - `request-id` dengan header `X-Request-ID` yang ikut dikembalikan di respons.
  - `prometheus`.
- Rute endpoint token, JWKS, dan discovery Keycloak memakai `limit-req` per IP yang lebih ketat.
- Yang **tidak** dilakukan gateway: kuota per client, pemeriksaan grant, batas baris, dan proyeksi field. Semuanya ditegakkan Data Service.
- CI membangkitkan ulang `apisix.yaml` dari katalog dan gagal bila hasilnya berbeda dengan berkas di repositori.

## Kriteria PoC

Semua kriteria wajib lulus. Hasil PoC dilampirkan di ADR ini sebelum status diubah menjadi Diterima.

| ID | Kriteria | Cara uji | Lulus bila |
| --- | --- | --- | --- |
| PoC-1 | Rotasi kunci penanda tangan tanpa putus | Beban 50 RPS konstan. Tambah kunci RSA baru di realm, jadikan aktif, pensiunkan kunci lama setelah 10 menit. | Tidak ada respons 401 karena kunci tak dikenal (RS-05) |
| PoC-2 | Validasi audience | Token tanpa `api-hub-data` di `aud`; token dari realm `apihub-portal` | Ditolak di gateway |
| PoC-3 | Scope per rute | Token sah dengan scope endpoint lain | Ditolak di gateway |
| PoC-4 | Overhead | k6 250 RPS selama 15 menit ke upstream tiruan berlatensi tetap | p95 `apisix_http_latency{type="apisix"}` ≤20 ms (LT-02) |
| PoC-5 | Muat ulang konfigurasi | Ubah `apisix.yaml` saat beban berjalan | Tanpa galat; perubahan berlaku ≤5 detik |
| PoC-6 | Deteksi *drift* | Ubah berkas secara manual lalu jalankan pemeriksaan CI | CI gagal |
| PoC-7 | Keycloak tidak tersedia | Hentikan Keycloak 10 menit saat beban berjalan | Token yang belum kedaluwarsa tetap diterima |
| PoC-8 | Format galat penolakan | Picu 401, 403, dan 429 dari gateway | Respons `application/problem+json` dengan `code` dan `request_id`, misalnya lewat plugin penulisan ulang respons atau halaman galat kustom |

Bila hanya PoC-8 yang gagal, opsi A tetap dipakai dengan cakupan dikurangi: gateway hanya memeriksa tanda tangan dan audience, sedangkan scope dan penolakan lain dilimpahkan ke Data Service sehingga konsumen selalu menerima format galat yang sama. Kegagalan kriteria lain memicu rancangan cadangan.

## Hasil PoC

PoC dijalankan 8 Desember 2026 dengan harness `pnpm poc:gateway` di laptop pengembang. Rincian, batasan uji, dan cara mengulang ada di [`docs/poc/ADR-001-hasil-poc.md`](../poc/ADR-001-hasil-poc.md).

| ID | Hasil | Bukti utama |
| --- | --- | --- |
| PoC-1 | Lulus | 0 × 401 dari 39.001 request selama rotasi kunci |
| PoC-2 | Lulus | 401 `INVALID_TOKEN`; 0 request sampai upstream |
| PoC-3 | Lulus | 403 `INSUFFICIENT_SCOPE`; 0 request sampai upstream |
| PoC-4 | Lulus, dengan catatan | p95 0,98–0,99 ms pada 250 RPS, tidak ada sampel di atas 20 ms; run 15 menit yang bersih perlu diulang di mesin yang tidak sibuk |
| PoC-5 | Lulus | Perubahan rute berlaku dalam 0,14–0,26 detik; 0 galat |
| PoC-6 | Lulus | `pnpm check:apisix` keluar 1 setelah berkas diubah manual |
| PoC-7 | Lulus | 26.775 request bertoken belum kedaluwarsa diterima, 0 ditolak |
| PoC-8 | Lulus | 7 dari 7 kasus; plugin `apihub-problem` 3 dari 3 kasus 5xx |

Temuan yang melengkapi ketentuan konfigurasi di atas:

- Header `WWW-Authenticate` penolakan gateway kini bernilai tetap tanpa `error_description` (T-4, sudah diperbaiki).
- `limit-req` per IP berjalan setelah `openid-connect`, sehingga request bertoken palsu tidak dibatasi, dan `kid` acak memaksa pengambilan JWKS ke Keycloak untuk setiap request (T-2, SDD RT-13). Batas laju sebelum autentikasi perlu diuji sebelum hostname data dibuka ke luar jaringan kampus.
- Gateway menyimpan kunci per `kid` selama 24 jam (`jwk_expires_in`), sehingga kunci yang dipensiunkan tetap diterima gateway. Untuk kunci bocor, RB-04 ditambah langkah: hapus kunci, lalu restart bergilir APISIX (T-3).
- Restart gateway di bawah beban perlu pemanasan sebelum node menerima trafik (T-5).
- Di luar cakupan ADR ini: Data Service dan Management API semula menolak token sah begitu cache JWKS-nya kedaluwarsa saat Keycloak mati (T-1). Setelah perbaikan *stale-if-error* (`packages/jwks`), uji ulang PoC-7 dengan kedua layanan di jalur lulus: Keycloak mati 720 detik, 1.442 request data dan 145 request Management API bertoken sah diterima semua, termasuk 242 request setelah set kunci basi (`pnpm poc:keycloak-outage`).

## Rancangan cadangan (opsi E)

- Nginx sebagai terminasi TLS, batas laju per IP, dan pemberi `X-Request-ID`; tanpa validasi token.
- Data Service memvalidasi seluruh token, scope, dan grant; tidak ada perubahan kode karena Data Service sudah memvalidasi ulang semuanya.
- Konfigurasi rute tetap dibangkitkan dari katalog dan diperiksa di CI.
- Harga yang dibayar: request dengan token tidak sah tetap mencapai Data Service, sehingga kapasitas Data Service perlu cadangan lebih besar saat serangan.

## Konsekuensi

**Positif.**

- Tanpa biaya lisensi.
- Rotasi kunci Keycloak berjalan otomatis lewat JWKS.
- Gateway dapat diganti tanpa mengubah logika otorisasi, karena keputusan akhir ada di Data Service.
- Tidak ada etcd untuk dirawat; konfigurasi gateway dapat dibangun ulang sepenuhnya dari repositori.

**Negatif.**

- Token divalidasi dua kali (gateway dan Data Service). Dua implementasi validasi harus dijaga tetap setara (SDD RT-06).
- Request yang melebihi kuota per client tetap mencapai Data Service sebelum ditolak.
- Setiap perubahan rute harus lewat pipeline, termasuk perubahan darurat.
- Gateway memerlukan client Keycloak sendiri (`api-hub-data`) beserta secret yang harus dirotasi.

## Ambang peninjauan ulang

- Salah satu kriteria PoC gagal: pakai rancangan cadangan.
- Satu client mampu mengirim lebih dari 1.000 RPS: evaluasi pembatasan laju berbasis klaim token di gateway.
- Kebutuhan perubahan rute dinamis tanpa deploy (misalnya rute per aplikasi): evaluasi ulang opsi B.

## Rujukan

- `docs/EVALUASI_PRD_POLMAN_API_HUB.md` EV-K2.
- `docs/RENCANA_PENGEMBANGAN_POLMAN_API_HUB.md` §10, RK-07.
- `docs/SDD.md` §3.3, §5.4.
- Dokumentasi Apache APISIX: mode standalone dan plugin `openid-connect`.
