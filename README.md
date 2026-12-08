# POLMAN API HUB

Gerbang API resmi Politeknik Manufaktur Bandung. Aplikasi prodi dan unit membaca data sistem
sumber (publikasi, kepegawaian, akademik, dan seterusnya) lewat API berizin, bukan lewat koneksi
basis data langsung. Keputusan teknis ada di [docs/SDD.md](docs/SDD.md) dan [docs/adr/](docs/adr/).

Komponen: NestJS (Data Service, Management API, Worker, Mock Source) + Prisma + PostgreSQL 17,
Valkey 8, Keycloak 26, Apache APISIX 3 (mode standalone), Prometheus, Loki, Alloy, Grafana.

## Prasyarat

- Docker Engine/Desktop dengan plugin Compose v2.
- Node.js 22.12 atau lebih baru (disarankan 24) dengan corepack, untuk mode dev dan ci.
  pnpm dipasang otomatis oleh corepack sesuai `packageManager` di `package.json`.
- Bash (Linux, macOS, Git Bash) untuk `./run.sh`, atau `run.bat` di Windows.

## Mode dan stack

Setiap mode adalah stack Compose terpisah: nama project, volume, jaringan, nama container, dan
port berbeda, jadi beberapa mode dapat berjalan bersamaan di satu host tanpa bercampur data.

| Mode | Project Compose | Berkas env               | Yang berjalan                                      | Data                         |
| ---- | --------------- | ------------------------ | -------------------------------------------------- | ---------------------------- |
| dev  | `apihub-dev`    | `.env`                   | Infrastruktur di Compose, aplikasi di host (watch) | Demo sintetis                |
| demo | `apihub-demo`   | `.env.demo`              | Semua di Compose, build produksi                   | Demo sintetis                |
| prod | `apihub-prod`   | `.env`                   | Semua di Compose, profil per node                  | Bersih + admin dari `.env`   |
| ci   | `apihub-ci`     | `.env.ci` (dibangkitkan) | Semua di Compose + Toxiproxy                       | Demo sintetis berbenih tetap |

Realm Keycloak `nonprod` (dev, demo, ci) memuat client uji `e2e-*`, `apihub-e2e`, dan client demo.
Realm `prod` tidak memuat satu pun client uji.

## Mulai cepat

```bash
./run.sh            # setup penuh + dev: pnpm install, infra, migrasi, seed demo, aplikasi (watch)
./run.sh demo       # stack demo lengkap di http://localhost:18180
./run.sh deploy     # produksi di server (lihat "Deploy dan pembaruan")
./run.sh help
```

Di Windows jalankan `run.bat` dengan subcommand yang sama.

Saat pertama kali, runner membuat `.env` atau `.env.demo` dari berkas contohnya. Mode dev, demo,
dan ci mengganti setiap rahasia bernilai contoh (`ganti-...`) dengan nilai acak. Mode deploy tidak
mengubah apa pun dan memperingatkan bila masih ada nilai contoh. Berkas `.env*` selain contoh tidak
pernah di-commit.

## Perintah runner

| Perintah                                                       | Fungsi                                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------- |
| (tanpa argumen)                                                | Setup penuh lalu dev lokal dengan data demo                                 |
| `up`                                                           | Dev tanpa `pnpm install` ulang                                              |
| `down`, `restart`, `logs [svc]`, `reset [--yes]`               | Kelola infrastruktur dev (`reset` menghapus volume)                         |
| `e2e-env`                                                      | Cetak variabel `E2E_*` untuk menjalankan `pnpm test:e2e` terhadap stack dev |
| `demo`, `demo-down`, `demo-restart`, `demo-logs`, `demo-reset` | Kelola stack demo                                                           |
| `deploy` atau `prod`, `prod-down`, `prod-restart`, `prod-logs` | Kelola stack produksi                                                       |
| `ci`                                                           | Stack CI, build paket, lalu `pnpm test:e2e`; stack dibiarkan hidup          |
| `ci-up`, `ci-env [--github]`, `ci-logs`, `ci-down`             | Langkah terpisah stack CI (`ci-down` menghapus volume CI)                   |
| `status`                                                       | Container semua stack                                                       |
| `doctor`                                                       | Versi alat, berkas env, kebijakan Compose, port yang dipakai                |

`reset` dan `demo-reset` meminta konfirmasi `HAPUS`; dalam skrip non-interaktif tambahkan
`--yes`. Volume produksi sengaja tidak punya subcommand hapus.

## Port host

| Layanan                                             | dev          | demo  | prod  | ci    |
| --------------------------------------------------- | ------------ | ----- | ----- | ----- |
| Gateway APISIX (data plane, token, login perangkat) | 18080        | 18180 | 18280 | 18380 |
| Keycloak (konsol admin, hanya 127.0.0.1)            | 18081        | 18181 | 18281 | 18381 |
| Management API                                      | 18083 (host) | -     | -     | 18383 |
| Data Service                                        | 18084 (host) | -     | -     | 18384 |
| Mock Source                                         | 18085 (host) | -     | -     | -     |
| Worker (health)                                     | 18086 (host) | -     | -     | -     |
| Grafana (profil obs, hanya 127.0.0.1)               | 18090        | 18190 | 18290 | -     |
| PostgreSQL (hanya 127.0.0.1)                        | 15432        | -     | -     | 15433 |
| Valkey (hanya 127.0.0.1)                            | 16379        | -     | -     | 16380 |
| Toxiproxy API                                       | -            | -     | -     | 18386 |

Semua port kecuali gateway di-bind ke `127.0.0.1`. Gateway demo dan prod mengikuti
`APIHUB_GATEWAY_BIND` (bawaan `127.0.0.1`; isi `0.0.0.0` hanya bila load balancer berada di host
lain). PostgreSQL dan Valkey tidak pernah dipublikasikan di demo dan prod.

Di mode dev, Data Service mendengarkan di `0.0.0.0:18084` agar container APISIX dapat
menjangkaunya lewat `host.docker.internal`; izinkan bila firewall bertanya, dan jangan jalankan
mode dev di jaringan yang tidak tepercaya. Port metrik aplikasi dev (19083, 19084, 19086) hanya
di `127.0.0.1`. Docker Desktop meneruskan `host.docker.internal` ke loopback host sehingga
Prometheus dev (profil `obs`) tetap bisa scrape; di Linux Docker Engine target aplikasi tampil
down.

## Akun dan client

- **Admin pertama** dibuat dari `ADMIN_EMAIL` dan `ADMIN_PASSWORD` di realm `apihub-portal`
  (sandi sementara, wajib diganti saat login pertama) dan di basis data oleh seed esensial. Login
  admin R0 memakai CLI `apihub-admin-cli` dengan OAuth 2.0 Device Authorization Grant.
- **Konsol Keycloak** memakai akun bootstrap `KEYCLOAK_ADMIN_USERNAME` dan `KEYCLOAK_ADMIN_PASSWORD`.
  Akun ini sementara: buat admin permanen lalu hapus akun bootstrap di produksi.
- **Client konsumen demo** (client credentials, rahasia `DEMO_CONSUMER_SECRET`):
  `dashboard-kinerja-dosen-production` (grant aktif) dan `sinta-sync-production` (grant
  ditangguhkan). Ringkasan runner mencetak contoh perintah `curl`.

Realm diimpor dari `infra/keycloak/realms/<varian>/` saat Keycloak pertama kali start, dengan
placeholder `${VAR}` diisi dari environment. Realm yang sudah ada tidak diimpor ulang: perubahan
berkas realm atau rahasia client di `.env` setelah impor pertama tidak berlaku sampai stack
di-reset (dev, demo) atau diubah lewat konsol/Admin API (prod). Rotasi
`APISIX_OIDC_CLIENT_SECRET` harus dilakukan di Keycloak dan `.env` sekaligus.

## Gateway

Rute APISIX dibangkitkan dari katalog endpoint dan galat di `packages/contracts`:

```bash
pnpm build:packages
pnpm gen:apisix        # menulis infra/apisix/apisix.yaml
pnpm check:apisix      # gagal bila apisix.yaml berbeda dengan hasil pembangkitan ulang (CI)
```

Jangan mengedit `infra/apisix/apisix.yaml` secara manual. Nilai per mode (URL publik, upstream,
batas laju `APISIX_*_RATE`/`APISIX_*_BURST`) diisi APISIX dari environment container.
Penolakan gateway (401 `INVALID_TOKEN`, 403 `INSUFFICIENT_SCOPE`, 429 `RATE_LIMITED`, 404
`NOT_FOUND`) dan galat 5xx buatan gateway (502 `UPSTREAM_ERROR`, 503 `UPSTREAM_UNAVAILABLE`, 504
`UPSTREAM_TIMEOUT`, 500 `INTERNAL_ERROR`) dikirim sebagai Problem Details RFC 9457 dengan `code`
dan `request_id`. Respons yang benar-benar berasal dari Data Service atau Keycloak tidak diubah.

### PoC gateway (ADR-001)

Kriteria PoC-1 sampai PoC-8 ADR-001 diuji ulang dengan satu perintah. Harness menaikkan stack
terisolasi `apihub-poc` (port 18480–18487): Keycloak realm non-produksi, APISIX dengan berkas rute
repositori, dan upstream tiruan berlatensi tetap di tempat Data Service. Beban dibangkitkan k6 di
container. Stack beserta volumenya dibongkar setelah selesai.

```bash
pnpm build:packages               # PoC-6 memakai gen-apisix --check
pnpm poc:gateway                  # semua PoC dengan durasi ADR (±55 menit)
pnpm poc:gateway --quick          # uji asap harness (±10 menit), bukan bukti Gate 0
pnpm poc:gateway --only 2,3,8     # sebagian PoC; --keep membiarkan stack hidup
```

Laporan ditulis ke `.poc/gateway/results/<waktu>/report.md` dan `report.json`. Hasil resmi
dirangkum di `docs/poc/ADR-001-hasil-poc.md`.

## Observabilitas

Profil Compose `obs` menjalankan Prometheus, exporter Valkey, Loki, Alloy, dan Grafana. Aktifkan
dengan `APIHUB_OBS=true` di `.env`/`.env.demo`, atau tambahkan `obs` ke `APIHUB_PROD_PROFILES`.
Grafana memuat dasbor **Operasi platform** (folder API HUB) dan aturan alert R0 ada di
`infra/observability/prometheus/rules/apihub-r0.yml`.

## Deploy dan pembaruan

Deploy tidak pernah otomatis dari CI. Di server, setelah perubahan disetujui:

```bash
git pull                     # atau checkout tag rilis
./run.sh deploy              # build image, migrasi + seed esensial, layanan detached
./run.sh prod-logs migrate   # bila perlu, lihat hasil migrasi
curl -s -o /dev/null -w "TLS:%{time_appconnect} TTFB:%{time_starttransfer} Total:%{time_total}\n" https://DOMAIN/api/health
```

`deploy` memeriksa rahasia bernilai contoh, memeriksa port, lalu menjalankan `docker compose up -d
--build`. Job `migrate` berjalan lebih dulu; layanan aplikasi baru start setelah migrate selesai
dengan sukses, jadi migrasi yang gagal menghentikan deploy. Cadangkan basis data sebelum deploy
yang membawa migrasi; migrasi hanya maju, jadi kembali ke versi lama berarti memulihkan cadangan
lalu deploy tag lama.

Profil node prod diatur `APIHUB_PROD_PROFILES` (bawaan `data,keycloak,gateway,app`; SDD §10.1).
`APIHUB_PUBLIC_URL` adalah URL publik gateway sekaligus issuer token; mengubahnya membatalkan semua
token yang beredar.

## Kebijakan restart dan pengecualian `migrate`

Semua service Compose memakai `restart: unless-stopped`, termasuk PostgreSQL, Valkey, Keycloak,
dan observability. Satu-satunya pengecualian adalah job sekali jalan `migrate`
(`restart: "no"`, label `apihub.one-shot=true`). Job ini harus berhenti setelah migrasi dan seed
selesai agar syarat `service_completed_successfully` layanan aplikasi terpenuhi.
`unless-stopped` akan menjalankannya ulang tanpa henti, dan `on-failure` akan mengulang migrasi
yang gagal tanpa batas sehingga kegagalan deploy tersamar. `scripts/check-compose.mjs` (CI dan
`doctor`) memeriksa aturan ini, bind port `127.0.0.1`, hardening (`no-new-privileges`, `cap_drop:
ALL`, batas memori), serta nama project dan container setiap mode.

## CI

`.github/workflows/ci.yml` punya lima job:

| Job           | Isi                                                                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `static`      | Build, format, lint (termasuk batas impor ADR-010), typecheck, `apisix.yaml` bebas drift, kebijakan Compose, lint OpenAPI (Spectral)                     |
| `integration` | Unit dan integrasi paket dengan cakupan, terhadap service PostgreSQL 17 dan Valkey 8 (`TEST_DATABASE_ADMIN_URL`, `TEST_REDIS_URL`), satu paket per waktu |
| `security`    | gitleaks (seluruh riwayat), Semgrep CE, Trivy fs                                                                                                         |
| `images`      | Build image per deployable, cek non-root, Trivy image, SBOM CycloneDX                                                                                    |
| `e2e`         | Stack `apihub-ci` lalu suite E2E dan uji negatif (setelah `static` dan `integration` lulus)                                                              |

Suite E2E secara lokal (stack dibiarkan hidup untuk diperiksa):

```bash
./run.sh ci        # ci-up, pnpm install, build:packages, lalu pnpm test:e2e
./run.sh ci-down   # hentikan stack ci dan hapus volumenya
```

Langkah terpisah, misalnya untuk menjalankan ulang satu berkas uji:

```bash
./run.sh ci-up
./run.sh ci-env > .env.e2e   # berisi rahasia; jangan di-commit
set -a; . ./.env.e2e; set +a
pnpm test:e2e
```

Uji integrasi paket secara lokal butuh PostgreSQL dan Valkey sekali pakai (setup uji membuat role
layanan dan basis data per berkas uji, jadi jangan arahkan ke basis data dev):

```bash
docker run -d --rm --name apihub-it-pg -e POSTGRES_PASSWORD=postgres-ci -p 127.0.0.1:15499:5432 postgres:17.12-alpine
docker run -d --rm --name apihub-it-valkey -p 127.0.0.1:16399:6379 valkey/valkey:8.1.12-alpine
export TEST_DATABASE_ADMIN_URL=postgresql://postgres:postgres-ci@127.0.0.1:15499/postgres
export TEST_REDIS_URL=redis://127.0.0.1:16399/15
pnpm build:packages && pnpm test:integration
docker stop apihub-it-pg apihub-it-valkey
```

## Struktur infrastruktur

| Jalur                              | Isi                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------- |
| `infra/compose/`                   | Compose dasar dan overlay per mode                                         |
| `infra/docker/`                    | Dockerfile multi-stage aplikasi dan entrypoint job migrate                 |
| `infra/keycloak/`                  | Image Keycloak teroptimasi dan berkas impor realm `nonprod`/`prod`         |
| `infra/apisix/`                    | Konfigurasi APISIX, rute hasil pembangkitan, plugin lokal `apihub-problem` |
| `infra/postgres/`, `infra/valkey/` | Role dan basis data awal, pengguna ACL Valkey dari environment             |
| `infra/observability/`             | Prometheus (target, alert), Loki, Alloy, provisioning Grafana              |
| `infra/runner/runner.mjs`          | Alat bantu runner: berkas env, dev di host, variabel E2E                   |
| `infra/toxiproxy/`, `infra/ci/`    | Proksi uji ketahanan RS-03 dan ruleset Spectral                            |
| `infra/poc/gateway/`               | Upstream tiruan dan skrip k6 harness PoC ADR-001 (`pnpm poc:gateway`)      |
