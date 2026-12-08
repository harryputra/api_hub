# Hasil PoC ADR-001 — APISIX standalone sebagai gateway tipis

| | |
| --- | --- |
| **ADR** | [ADR-001](../adr/ADR-001-api-gateway.md) |
| **Tanggal uji** | 8 Desember 2026 |
| **Harness** | `pnpm poc:gateway` (`scripts/poc-gateway.mjs`, `infra/poc/gateway/`), commit `a1a7d2a`; run penuh 2 PoC-4 dengan perbaikan `fc21e30` |
| **Konfigurasi gateway** | `infra/apisix/apisix.yaml` hasil `gen:apisix`, commit `e104ba0` |
| **Uji ulang PoC-7 (T-1)** | `pnpm poc:keycloak-outage` (`scripts/poc-keycloak-outage.mjs`) terhadap stack `ci`, perbaikan `3d8986d` |
| **Pembaca** | Tech Lead / Solution Architect (keputusan Gate 0), Security Reviewer |
| **Hasil** | 8 dari 8 kriteria terpenuhi (PoC-4 dengan catatan run); 6 temuan, dua sudah diperbaiki |

## 1. Ringkasan

APISIX 3.21 mode standalone memenuhi kedelapan kriteria PoC ADR-001 dengan selisih lebar. Rotasi
kunci penanda tangan tidak menimbulkan satu pun 401 (PoC-1). Token dengan audience, realm, atau
scope yang salah berhenti di gateway tanpa satu request pun sampai ke upstream (PoC-2, PoC-3).
Overhead gateway p95 0,98–0,99 ms terhadap batas 20 ms (PoC-4), walaupun run 15
menit yang bersih masih perlu diulang di mesin yang tidak sibuk. Perubahan rute berlaku dalam waktu
kurang dari satu detik tanpa galat (PoC-5), dan *drift* berkas terdeteksi CI (PoC-6). Token yang
belum kedaluwarsa tetap diterima selama Keycloak mati 10 menit (PoC-7), dan setelah perbaikan T-1
juga ujung ke ujung dengan Data Service dan Management API di jalur. Semua penolakan gateway
berupa Problem Details dengan `code` dan `request_id` (PoC-8).

Uji ini juga menemukan enam hal yang tidak tercakup kriteria ADR:

| ID | Temuan | Tingkat | Status |
| --- | --- | --- | --- |
| T-1 | Saat Keycloak mati, Data Service dan Management API menolak token sah begitu cache JWKS (10 menit) kedaluwarsa | Tinggi | Diperbaiki (`packages/jwks`, `3d8986d`); uji ulang PoC-7 ujung ke ujung lulus |
| T-2 | Token dengan `kid` acak memaksa gateway mengambil JWKS dari Keycloak sekali per request; `limit-req` tidak membatasinya | Sedang | Terbuka |
| T-3 | Kunci yang sudah dipensiunkan tetap diterima gateway sampai 24 jam | Sedang | Terbuka, cukup runbook |
| T-4 | Header `WWW-Authenticate` meneruskan `error_description` pustaka berisi `kid` kiriman klien | Rendah | Diperbaiki (`e104ba0`) |
| T-5 | Gateway yang baru di-restart langsung menerima beban penuh dengan cache JWKS kosong | Sedang | Terbuka, cukup runbook |
| T-6 | Keycloak belum menerbitkan token ±28 detik setelah container dijalankan | Rendah | Terbuka |

Usulan: ADR-001 opsi A diterima di Gate 0, dengan perbaikan T-1 masuk `main` sebelum pilot dan T-2
diuji sebelum hostname data dibuka ke luar jaringan kampus (bagian 6).

## 2. Lingkungan dan batasan uji

| Komponen | Nilai |
| --- | --- |
| Host | Laptop pengembang Windows 11, Intel Core i7-8650U (8 CPU logis), RAM 31,8 GiB |
| Docker | Docker Desktop 29.10.1, VM 4 CPU dan 7,8 GiB; Compose 5.8.1 |
| Gateway | `apache/apisix:3.21.0-debian`, mode standalone, batas container 1 CPU dan 512 MiB |
| Keycloak | `apihub/keycloak:26.8.2`, satu node, realm non-produksi, batas 2 CPU |
| Upstream | Upstream tiruan Node 24 (`infra/poc/gateway/upstream.mjs`), latensi tetap 20 ms, batas 1 CPU |
| Beban | k6 2.4.0 (`infra/poc/gateway/load.js`), executor `constant-arrival-rate`, container di jaringan stack yang sama |

Stack `apihub-poc` terisolasi dari mode lain (port 18480–18487, semuanya di 127.0.0.1) dan dibongkar
beserta volumenya setelah uji. APISIX memakai berkas rute yang sama dengan repositori; hanya alamat
upstream data yang diarahkan ke upstream tiruan agar yang diukur hanya gateway. Penghitung request
di upstream tiruan membuktikan apakah sebuah request sampai ke belakang gateway.

Batasan yang perlu dibaca bersama hasil:

1. Uji berjalan di satu laptop. Generator beban, gateway, Keycloak, dan upstream berbagi 4 CPU VM
   Docker. Angka latensi absolut di server produksi akan berbeda; yang dinilai adalah pemenuhan
   kriteria dengan selisih yang lebar.
2. Seluruh beban datang dari satu alamat IP (container k6). Batas `limit-req` rute data dinaikkan
   ke 2.000 rps hanya di overlay PoC (`infra/compose/compose.poc.yaml`) agar PoC-4 tidak mengukur
   penolakan 429. Plugin tetap aktif dan ikut terukur.
3. Data Service tidak ada di jalur. Perilaku Data Service dan Management API saat Keycloak mati
   dinilai terpisah dan diuji ulang di stack `ci` setelah perbaikan (T-1).
4. Satu node untuk setiap komponen, tanpa TLS dan tanpa load balancer institusi (TBD-04).

PoC-1, PoC-2, PoC-3, PoC-5, PoC-6, PoC-7, dan PoC-8 berasal dari satu run penuh (05.00–05.45 UTC).
PoC-4 diulang setelah bug harness diperbaiki (lihat rincian PoC-4).

## 3. Hasil per kriteria

| ID | Kriteria (ADR-001) | Hasil | Bukti utama |
| --- | --- | --- | --- |
| PoC-1 | Tidak ada 401 karena kunci tak dikenal saat rotasi | Lulus | 39.001 × 200 dan 0 × 401 selama 13 menit; 3.840 request bertoken kunci lama dan 35.161 bertoken kunci baru |
| PoC-2 | Token tanpa `aud` `api-hub-data` dan token realm `apihub-portal` ditolak di gateway | Lulus | Keduanya 401 `INVALID_TOKEN`; 0 request sampai upstream |
| PoC-3 | Token sah dengan scope endpoint lain ditolak di gateway | Lulus | 403 `INSUFFICIENT_SCOPE`; 0 request sampai upstream |
| PoC-4 | p95 `apisix_http_latency{type="apisix"}` ≤20 ms pada 250 RPS selama 15 menit | Lulus, dengan catatan | p95 0,98–0,99 ms, tidak ada sampel di atas 20 ms; run 15 menit yang bersih perlu diulang |
| PoC-5 | Perubahan `apisix.yaml` berlaku ≤5 detik tanpa galat | Lulus | Rute baru 0,14 detik, rute dihapus 0,26 detik; 0 request gagal, 0 baris error log |
| PoC-6 | Ubahan manual membuat pemeriksaan CI gagal | Lulus | `pnpm check:apisix` keluar 1 dengan pesan *drift* |
| PoC-7 | Token yang belum kedaluwarsa tetap diterima saat Keycloak mati 10 menit | Lulus (gateway); ujung ke ujung lulus setelah T-1 | 26.775 diterima, 0 ditolak; token kedaluwarsa 8.376 ditolak, 0 diterima |
| PoC-8 | 401, 403, dan 429 gateway berupa `application/problem+json` dengan `code` dan `request_id` | Lulus | 7 dari 7 kasus; tambahan 5xx `apihub-problem` 3 dari 3 |

## 4. Rincian

### PoC-1 Rotasi kunci penanda tangan tanpa putus

Beban 50 RPS dari client `e2e-consumer-production`. Setiap VU k6 memperbarui tokennya tiap 30
detik. Pada detik ke-60, harness menambahkan kunci RSA baru (`rsa-generated`, prioritas 200) lewat
Admin REST API. Sejak saat itu Keycloak menandatangani token baru dengan kunci baru. Sepuluh menit
kemudian kunci lama dinonaktifkan sehingga keluar dari JWKS. Beban berlanjut dua menit setelahnya.

| Ukuran | Hasil |
| --- | --- |
| Kunci baru aktif / kunci lama dipensiunkan | 05.04.43 / 05.14.42 UTC (selang 600 detik) |
| Request 200 | 39.001 (kid lama 3.840, kid baru 35.161) |
| Request 401 / gagal lain / iterasi terlewat | 0 / 0 / 0 |
| Pengambilan JWKS oleh gateway selama 13 menit | 2 |
| Latensi klien p95 / p99 | 27,7 ms / 32,3 ms (termasuk latensi tetap upstream 20 ms) |

Dua observasi tambahan dicatat sesudah beban selesai:

- Token client `e2e-longlived-production` (umur 1.200 detik) yang ditandatangani kunci lama tetap
  diterima gateway (200) setelah kunci itu keluar dari JWKS (T-3).
- 20 token dengan `kid` acak ditolak 401, dan masing-masing memicu satu pengambilan JWKS ke Keycloak:
  20 request JWKS untuk 20 token (T-2).

### PoC-2 Validasi audience

| Token | Status | Sampai upstream |
| --- | --- | --- |
| Token sah (kontrol) | 200 | 1 |
| Client `e2e-noaudience-production`: tanpa klaim `aud` | 401 `INVALID_TOKEN` | 0 |
| Realm `apihub-portal` (client `apihub-e2e`) | 401 `INVALID_TOKEN` | 0 |

Penolakan audience oleh `openid-connect` berstatus 403. `exit-transformer` memetakannya ke 401
`INVALID_TOKEN` sesuai katalog galat.

### PoC-3 Scope per rute

Harness membuat client scope `poc.other.read` dan client `poc-otherscope-production` yang tokennya
memuat audience `api-hub-data` tetapi hanya scope endpoint lain.

| Token | Status | Sampai upstream |
| --- | --- | --- |
| Token sah (kontrol) | 200 | 1 |
| Scope `poc.other.read` saja | 403 `INSUFFICIENT_SCOPE` | 0 |
| Tanpa scope sama sekali (`e2e-noscope-production`) | 403 `INSUFFICIENT_SCOPE` | 0 |

Kedua penolakan membawa `WWW-Authenticate: Bearer realm="apihub-clients", error="insufficient_scope"`.

### PoC-4 Overhead gateway

Beban 250 RPS dari client `e2e-consumer-production` ke upstream tiruan berlatensi tetap 20 ms.
Pemanasan 30 detik tidak ikut diukur. Overhead dibaca dari histogram
`apisix_http_latency{type="apisix"}` rute data, yaitu waktu yang dipakai APISIX sendiri di luar
upstream, sebagai selisih bucket di awal dan akhir jendela 900 detik.

| Pengukuran | Beban tercapai | p50 / p95 / p99 `type="apisix"` | Sampel ≤20 ms | Iterasi terlewat | Request gagal |
| --- | --- | --- | --- | --- | --- |
| Run penuh 1, 05.17–05.33 UTC | 250,0 RPS | 0,52 / 0,99 / 1,72 ms | 100% dari 224.972 | 10 | 104 × 401 |
| Run penuh 2, 05.59–06.15 UTC | 243,2 RPS | 0,52 / 0,98 / 1,69 ms | 100% dari 218.883 | 6.283 (2,7%) | 41 timeout klien |
| Uji asap, 60 detik | 250,3 RPS | 0,52 / 0,99 / 1,75 ms | 100% dari 15.016 | 0 | 0 |

Kriteria ADR terpenuhi di setiap pengukuran dengan selisih sekitar 20 kali. Paling sedikit 99,99%
sampel selesai dalam 2 ms, dan tidak ada satu pun yang melewati 20 ms. APISIX memakai 0,5–0,6 CPU
pada 250 RPS (batas container 1 CPU) dan tidak mengambil JWKS sama sekali selama jendela ukur.

Harness juga menuntut run yang bersih: 0 iterasi terlewat dan 0 request gagal. Kedua run 15 menit
tidak memenuhinya. Penyebabnya ada di generator beban dan mesin uji, bukan di gateway:

- **Run 1.** k6 menambah VU saat latensi upstream sempat melonjak (45 request 500–1.000 ms). VU
  baru memakai token awal `setup()` yang sudah kedaluwarsa 388 detik, dan gateway benar menolaknya
  (104 × 401). Bug ini sudah diperbaiki: VU baru langsung memperbarui token yang hampir kedaluwarsa,
  dan 300 VU dialokasikan di muka.
- **Run 2.** Laptop juga menjalankan aplikasi lain: IDE memakai ±1,8 core saat diperiksa sesudah
  run, dan stack `apihub-ci` aktif. Upstream tiruan melambat sampai p95 953 ms, k6 kehabisan VU, dan
  sebagian request habis waktu di sisi klien.
  Overhead APISIX tetap 0,98 ms.

Penilaian: kriteria PoC-4 terpenuhi. Run 15 menit yang bersih perlu diulang di mesin yang tidak
sibuk atau di server staging (`pnpm poc:gateway --only 4`) sebelum LT-02 dinyatakan final.

### PoC-5 Muat ulang konfigurasi

Saat beban 50 RPS berjalan, harness menambahkan rute baru di salinan `apisix.yaml` yang dipasang
read-only ke container, lalu menghapusnya lagi 30 detik kemudian. Status rute diperiksa tiap 100
ms.

| Ukuran | Hasil | Batas |
| --- | --- | --- |
| Rute baru berlaku | 0,14 detik | ≤5 detik |
| Rute dihapus berlaku | 0,26 detik | ≤5 detik |
| Request beban | 4.501 × 200, 0 gagal, 0 iterasi terlewat | tanpa galat |
| Baris `[error]` log APISIX selama uji | 0 | 0 |

APISIX memeriksa berkas kira-kira sekali per detik. Angka di bawah satu detik berarti perubahan
kebetulan ditulis menjelang pemeriksaan berikutnya; batas atasnya sekitar satu detik.

### PoC-6 Deteksi drift

Harness mengubah `rate` limit-req rute data dari 50 ke 500 langsung di `infra/apisix/apisix.yaml`,
lalu menjalankan `pnpm check:apisix`, langkah yang sama dengan job `static` CI. Berkas dipulihkan
di akhir uji.

| Langkah | Kode keluar |
| --- | --- |
| Sebelum diubah | 0 |
| Setelah diubah manual | 1, pesan: "infra/apisix/apisix.yaml berbeda dari hasil pembangkitan katalog (drift)" |
| Setelah dipulihkan | 0 |

### PoC-7 Keycloak tidak tersedia

Beban 50 RPS dari dua client: `e2e-consumer-production` (token 300 detik) dan
`e2e-longlived-production` (token 1.200 detik). Setelah 60 detik pemanasan, container Keycloak
dihentikan selama 600 detik (05.33.50–05.43.49 UTC), lalu dijalankan lagi. Setiap respons dinilai
menurut keadaan token saat request dikirim.

| Keadaan token saat dikirim | Diterima | Ditolak |
| --- | --- | --- |
| Belum kedaluwarsa | 26.775 | 0 |
| Kedaluwarsa lebih dari 32 detik (toleransi `iat_slack` 30 detik + 2 detik) | 0 | 8.376 |
| Dalam jendela toleransi, tidak dinilai | 826 | 24 |

Permintaan token selama Keycloak mati gagal (415 percobaan), sesuai harapan. Tidak ada iterasi
terlewat dan tidak ada respons 5xx. Hasil ini berlaku untuk gateway saja. Uji ulang dengan Data
Service dan Management API di jalur, setelah perbaikan T-1, ada di bagian T-1.

### PoC-8 Format galat penolakan

Semua kasus berupa `application/problem+json` dengan `code`, `status` di badan sama dengan status
HTTP, dan `request_id` sama dengan header `X-Request-ID`.

| Kasus | Status dan `code` | `WWW-Authenticate` / header lain |
| --- | --- | --- |
| Tanpa token | 401 `INVALID_TOKEN` | `Bearer realm="apihub-clients"`; `request_id` klien yang sah dipantulkan |
| Tanda tangan rusak | 401 `INVALID_TOKEN` | `Bearer realm="apihub-clients", error="invalid_token"` |
| Audience lain (403 plugin, dipetakan) | 401 `INVALID_TOKEN` | idem |
| `kid` berisi CRLF dan tanda kutip | 401 `INVALID_TOKEN` | idem; header sisipan tidak muncul |
| Scope kurang | 403 `INSUFFICIENT_SCOPE` | `Bearer realm="apihub-clients", error="insufficient_scope"` |
| `X-Request-ID` klien tidak sah | 403 `INSUFFICIENT_SCOPE` | gateway membuat `request_id` baru |
| Batas laju rute health (60 request paralel) | 429 `RATE_LIMITED` | `Retry-After: 1`; 36 dari 60 ditolak |

Plugin lokal `apihub-problem` (`infra/apisix/custom/apisix/plugins/apihub-problem.lua`, 86 baris)
ikut dinilai. Plugin ini mengubah galat 5xx yang dibuat gateway sendiri menjadi Problem Details dan
tidak menyentuh respons yang benar-benar dikirim upstream (`core.response.get_response_source`).

| Kasus | Hasil |
| --- | --- |
| Koneksi diputus upstream | 502 `UPSTREAM_ERROR` |
| Upstream melewati timeout baca 8 detik | 504 `UPSTREAM_TIMEOUT` |
| Upstream mati (container dihentikan) | 504 `UPSTREAM_TIMEOUT` setelah timeout connect 2 detik, tanpa `Retry-After` |
| Upstream hidup kembali | Request pertama setelah upstream sehat langsung 200 |

Penilaian: `apihub-problem` layak dipakai. Biayanya adalah kode Lua sendiri yang bergantung pada API
internal APISIX, sehingga `pnpm poc:gateway --only 8` perlu masuk daftar periksa setiap kenaikan
versi APISIX.

## 5. Temuan

### T-1 Data Service menolak token sah saat Keycloak mati (Tinggi)

**Bukti.** Data Service dan Management API memverifikasi token dengan `createRemoteJWKSet` dari
jose 6.2.19 (`apps/*/src/auth/token-verifier.ts`, `cacheMaxAge` 600.000 ms). Setelah umur cache
lewat, jose mengambil ulang JWKS pada verifikasi berikutnya, dan galat pengambilan menggagalkan
verifikasi. Skrip uji dengan jose 6.2.19 memperlihatkannya: token sah diterima selama cache segar,
lalu ditolak (`TypeError: fetch failed`) begitu server JWKS mati dan `cacheMaxAge` lewat. Data
Service memetakan galat itu ke alasan `keys_unavailable`, lalu menjawab 401 `INVALID_TOKEN`;
Management API menjawab 503.

**Dampak.** Saat Keycloak mati, data plane menolak token sah lebih awal dari kedaluwarsanya. Waktu
bertahan bisa berapa saja antara nol dan umur token (5 menit untuk client standar), tergantung kapan
JWKS terakhir diambil. Klien yang menerima 401 akan meminta token baru, dan itu juga gagal. Ini
bertentangan dengan SDD §5.1 dan §9.5. PoC-7 lulus karena hanya mengukur gateway, yang menyimpan
JWKS 24 jam.

**Rekomendasi.** Sumber kunci *stale-if-error* di Data Service dan Management API: bila pengambilan
ulang gagal, set kunci terakhir yang berhasil tetap dipakai, dan pengambilan dicoba lagi paling cepat
30 detik kemudian. Kegagalan diekspor sebagai `apihub_jwks_refresh_total{outcome}` (metrik SDD §11.1
yang memang belum ada di R0). Tambahkan uji integrasi dengan server JWKS yang dimatikan setelah cache
kedaluwarsa, lalu ulangi PoC-7 dengan Data Service di jalur. Diselesaikan sebelum pilot.

**Status (8 Des 2026).** Diperbaiki di kode. Paket `packages/jwks` dipakai Data Service dan
Management API menggantikan `createRemoteJWKSet`. Set kunci yang berumur 10 menit diperbarui di
latar tanpa menahan request. Bila pembaruan gagal, set terakhir yang berhasil tetap dipakai, dan
percobaan berikutnya paling cepat 30 detik kemudian. Hasil setiap pengambilan diekspor sebagai
`apihub_jwks_refresh_total{outcome}`, dengan alert `JwksRefreshFailed`. Uji dengan server JWKS
tiruan yang dimatikan setelah umur cache lewat lulus di `packages/jwks/test` dan
`apps/*/test/token-verifier.spec.ts`.

**Uji ulang PoC-7 ujung ke ujung (8 Des 2026, 11.35–11.49 UTC).** `pnpm poc:keycloak-outage`
berjalan terhadap stack `ci` yang dibangun dari `3d8986d`. Suite E2E pada stack yang sama lulus
22 dari 22 sebelumnya. Skrip membuat client konsumen sementara dengan umur token 840 detik dan
menaikkan sementara umur token `apihub-e2e` ke 840 detik. Nilai ini di atas umur set kunci (600
detik) dan di bawah batas umur token Data Service (900 detik). Client `e2e-longlived-production`
(1.200 detik) tidak bisa dipakai karena Data Service menolaknya. Container Keycloak dihentikan
720 detik. Setiap detik, skrip mengirim request ke rute data lewat gateway dan langsung ke Data
Service. Setiap 5 detik, skrip memanggil `GET /management/v1/grants/{id}` ke Management API.

Set kunci Data Service diperbarui dari Keycloak sesaat sebelum container dihentikan. Karena itu
set kunci baru basi sekitar detik ke-600. Ini kasus terburuk, dan jalur *stale-if-error* teruji
selama 120 detik terakhir.

| ID | Kriteria | Hasil |
| --- | --- | --- |
| K-1 | Token konsumen sah diterima gateway dan Data Service selama Keycloak mati | Lulus: 1.442 dari 1.442 request 200 |
| K-2 | Request sah setelah set kunci basi tetap diterima, dan pembaruan yang gagal tercatat | Lulus: 242 request 200 pada detik ke-600–720; `apihub_jwks_refresh_total{outcome="failure"}` Data Service naik 5 |
| K-3 | Token admin sah diterima Management API, termasuk setelah set kunci basi | Lulus: 145 dari 145 request 200; counter `failure` naik 4 |
| K-4 | Token kontrol 300 detik tetap ditolak setelah kedaluwarsa | Lulus: 394 request langsung ke Data Service 401 `INVALID_TOKEN`; sebelum kedaluwarsa 403 `NO_ACTIVE_GRANT` (grant `e2e-consumer` sudah dicabut suite E2E), tidak ada 401 |
| K-5 | Kedua layanan memperbarui set kunci setelah Keycloak hidup | Lulus: token terbit 54 detik setelah `docker start`; set kunci kedua layanan diperbarui 25 detik kemudian; token baru diterima gateway |

Pembaruan yang gagal muncul kira-kira setiap 30 detik, sesuai jeda `JWKS_COOLDOWN_MS`. Request
yang terus berdatangan tidak memicu badai pengambilan JWKS. Selama Keycloak mati, 25 permintaan
token gagal dan tidak ada respons 5xx.

Dua run sebelumnya tidak dipakai sebagai bukti:

- Run 09.42 UTC: 2 request langsung ke Data Service gagal di sisi klien uji dengan galat "other
  side closed". Penyebabnya `docker exec` sinkron di harness yang menahan event loop ±4 detik.
  Selama itu Data Service (`Keep-Alive: timeout=5`) menutup socket, lalu klien uji memakai ulang
  socket tersebut. Request lewat gateway pada detik yang sama berhasil, dan kelima kriteria lain
  terpenuhi. Harness kini memanggil Docker secara asinkron.
- Run 09.58 UTC: laptop masuk *sleep* satu menit setelah Keycloak dihentikan (Kernel-Power 42)
  dan baru bangun 89 menit kemudian. Harness kini membatalkan run bila sebuah tick terlambat
  lebih dari 20 detik.

Sisa syarat T-1: branch `fix/t1-jwks-stale-if-error` di-merge sebelum pilot.

### T-2 `kid` tak dikenal memperbesar beban ke Keycloak (Sedang)

**Bukti.** 20 token palsu dengan `kid` acak menghasilkan 20 × 401 dan 20 pengambilan JWKS ke
Keycloak (metrik `http_server_requests_seconds_count` Keycloak). Untuk `kid` yang tidak ada di
cache, lua-resty-openidc selalu mengambil ulang JWKS dengan paksa (`openidc_pem_from_jwk`), tanpa
cache negatif dan tanpa jeda. Batas laju tidak menahannya. Pada PoC-8, `limit-req` rute data
diturunkan sementara ke 5 rps dengan burst 5:

| 40 request paralel | Hasil |
| --- | --- |
| Tanpa token | 40 × 401, 0 × 429 |
| Bertoken sah | 6 × 200, 34 × 429 |

`openid-connect` berjalan di fase `rewrite`, sedangkan `limit-req` di fase `access`. Memindahkan
`limit-req` ke global rule tidak menolong: dokumentasi APISIX menyatakan urutannya `rewrite` global,
`rewrite` rute, `access` global, lalu `access` rute. Pengambilan JWKS gateway juga langsung ke
`keycloak:8080` di jaringan internal, sehingga `limit-req` rute `/certs` di gateway tidak berlaku.

**Dampak.** Penyerang tanpa kredensial dapat membebani Keycloak satu banding satu dengan laju yang
tidak dibatasi gateway. Keycloak juga menerbitkan token untuk semua client, jadi bila jenuh,
penerbitan token ikut terganggu. Besarnya dampak pada laju tinggi belum diukur.

**Rekomendasi.** Pasang batas laju per IP yang berjalan sebelum autentikasi. Ada dua kandidat:
modul `limit_req` NGINX (fase *preaccess*, sebelum Lua APISIX) lewat snippet `nginx_config` di
`infra/apisix/config.yaml`, atau batas di LB institusi (TBD-04). Pilihan diuji sebelum hostname data
dibuka ke luar jaringan kampus. Tambahkan alert untuk laju request JWKS ke Keycloak dan laju 401
gateway. Dicatat sebagai risiko RT-13 di SDD §14.2.

### T-3 Kunci yang dipensiunkan tetap diterima gateway (Sedang)

**Bukti.** Pada PoC-1, token bertanda tangan kunci lama tetap diterima (200) setelah kunci itu keluar
dari JWKS. lua-resty-openidc menyimpan kunci per `kid` selama `jwk_expires_in`, bawaan 86.400 detik.
Nilai ini dapat diatur di plugin `openid-connect` APISIX 3.21. Hasil verifikasi JWT juga di-cache
(`jwt_verification_cache_ignore` bawaan `false`).

**Dampak.** Rotasi rutin tidak terdampak, karena Keycloak tidak lagi menandatangani dengan kunci
lama. Bila kunci privat bocor, token buatan penyerang lolos gateway sampai 24 jam. Data Service
menolaknya setelah cache JWKS-nya diperbarui (paling lama 10 menit), sehingga data tetap tidak
keluar, tetapi beban penolakan jatuh ke Data Service.

**Rekomendasi.** Pertahankan `jwk_expires_in` 24 jam, karena cache panjang itulah yang membuat PoC-7
lulus. Tambahkan langkah kunci bocor di RB-04: hapus kunci di Keycloak, lalu restart bergilir node
APISIX. Muat ulang konfigurasi tidak mengosongkan cache. Restart mengikuti cara pemanasan di T-5.

### T-4 `WWW-Authenticate` membocorkan `error_description` (Rendah, diperbaiki)

**Bukti.** Sebelum perbaikan, 401 dari `openid-connect` membawa `error_description` berisi teks galat
pustaka dan nilai `kid` dari header token kiriman klien. CRLF di-escape, sehingga tidak terjadi
injeksi header; kasus PoC-8 "`kid` berisi CRLF" membuktikan header sisipan tidak muncul.

**Perbaikan.** Commit `e104ba0`: `exit-transformer` mengganti header itu dengan nilai tetap, yaitu
`Bearer realm="apihub-clients"` bila tidak ada kredensial Bearer (RFC 6750 §3.1) dan
`error="invalid_token"` bila token ditolak. PoC-8 kini ikut memeriksa nilainya.

### T-5 Gateway yang baru di-restart langsung menerima beban penuh (Sedang)

**Bukti.** Sebelum setiap pengukuran PoC-4, APISIX di-restart lalu langsung menerima 250 RPS
selama 15 detik:

| Pengukuran | 401 untuk token sah | Pengambilan JWKS ke Keycloak | Latensi klien p99 | Iterasi terlewat |
| --- | --- | --- | --- | --- |
| Run penuh 1 | 0 dari 3.753 | 17 | 272 ms | 0 |
| Run penuh 2 (host sibuk) | 260 dari 3.495 (7,4%) | 335 | 3,97 detik | 256 |
| Uji asap | 0 dari 3.656 | 146 | 2,4 detik | 94 |

Setelah restart, cache discovery dan JWKS kosong. Request yang datang bersamaan sebelum cache
terisi mengambil JWKS sendiri-sendiri, karena tidak ada penggabungan request. Penyebab 401 yang
paling mungkin: pengambilan discovery atau JWKS melewati `timeout` plugin 3 detik saat Keycloak
dibanjiri request bersamaan.

**Dampak.** Deploy atau restart gateway pada jam sibuk dapat menimbulkan lonjakan latensi dan,
sesekali, penolakan token sah. Healthcheck container APISIX (`/status/ready`) sudah hijau sebelum
cache terisi.

**Rekomendasi.** Restart bergilir: node dikeluarkan dari LB, dipanaskan dengan satu request
bertoken sah ke rute data, lalu dimasukkan kembali. Langkah ini masuk runbook deploy gateway.

### T-6 Keycloak belum menerbitkan token setelah container berjalan (Rendah)

**Bukti.** Pada PoC-7, endpoint token baru melayani 27,9 detik setelah `docker start` (26,1 detik
pada uji asap). Pada uji asap pertama, harness melanjutkan ke PoC-8 setelah container dilaporkan
healthy, lalu permintaan token pertamanya dijawab 503.

**Dampak.** Langkah runner atau pipeline yang hanya menunggu status healthy (E2E, provisioning) dapat
berjalan sebelum Keycloak siap menerbitkan token.

**Rekomendasi.** Tambahkan penantian fungsional, yaitu meminta token dari client teknis atau membaca
discovery realm, di runner `ci`/`deploy` dan sebelum provisioning.

## 6. Usulan untuk Gate 0

1. **Terima ADR-001 opsi A.** Kedelapan kriteria lulus dengan selisih lebar. Rancangan cadangan
   (opsi E) tidak diperlukan.
2. **Syarat yang dicatat bersama penerimaan:**
   - Perbaikan T-1 masuk `main` sebelum pilot. Perbaikannya ada di Data Service dan Management
     API, bukan di gateway, dan uji ulang PoC-7 ujung ke ujung sudah lulus (bagian 5, T-1).
   - T-2 diuji dan dipasang sebelum hostname data dibuka ke luar jaringan kampus.
   - T-3 dan T-5 masuk runbook RB-04 dan runbook deploy gateway.
   - PoC-4 diulang di mesin yang tidak sibuk atau server staging untuk run 15 menit yang bersih
     (LT-02).
3. **Pembanding Kong open source.** Rencana Pengembangan (minggu ke-3–4) menyebut perbandingan
   dengan Kong open source. Perbandingan itu tidak diuji. ADR-001 menolak opsi C secara analitis
   karena kunci publik harus didaftarkan statis per consumer. Bila Tech Lead tetap membutuhkan
   bukti empiris, diperlukan PoC terpisah.

Status ADR-001 tidak diubah oleh dokumen ini. Pengesahan ada pada Tech Lead di Gate 0.

## 7. Cara mengulang

```bash
corepack pnpm install
corepack pnpm build:packages     # PoC-6 memakai packages/contracts/dist
corepack pnpm poc:gateway        # durasi penuh, ±50 menit
corepack pnpm poc:gateway --quick           # uji asap harness ±10 menit, bukan bukti Gate 0
corepack pnpm poc:gateway --only 1,4 --keep # sebagian PoC, stack dibiarkan hidup
```

Prasyarat: Docker Compose v2, port 18480–18487 kosong, dan image `grafana/k6:2.4.0` dapat ditarik.
Harness membuat `.poc/gateway/.env.poc` dengan secret acak (di-gitignore), menyalin
`infra/apisix/apisix.yaml` ke `.poc/gateway/apisix.yaml` setiap kali jalan, dan menulis
`report.json` serta `report.md` ke `.poc/gateway/results/<waktu>/`. Kode keluar 1 bila ada PoC
yang gagal.

Uji ulang PoC-7 ujung ke ujung (T-1) memakai stack `ci`, bukan stack PoC:

```bash
./run.sh ci                            # stack ci dari kode saat ini + suite E2E; stack tetap hidup
corepack pnpm poc:keycloak-outage      # Keycloak mati 720 detik, ±16 menit
corepack pnpm poc:keycloak-outage --outage-s 780
```

Selama uji, host tidak boleh *sleep*. Skrip membatalkan run bila tick terlambat lebih dari 20
detik. Client Keycloak sementara dihapus dan grant-nya dicabut di akhir, juga bila uji gagal.
Hasil ditulis ke `.poc/keycloak-outage/results/<waktu>/`.
