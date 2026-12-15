# Status Project

> Catatan serah-terima antar sesi Claude Code (dimuat otomatis lewat CLAUDE.md).
> Perbarui di akhir setiap unit kerja. Maksimal ±100 baris — riwayat lengkap ada di `git log`.

## Kondisi terkini

- Fase: R0 Walking Skeleton selesai. PR #6 `feat/r0-walking-skeleton` → `main`
  (`github.com/harryputra/api_hub`, publik): CI hijau 10/10 di 5d48de4, menunggu merge user.
- Branch lokal belum di-push, bertumpuk: `feat/poc-gateway` (PoC ADR-001 8/8 kriteria, temuan
  T-1–T-6, `docs/poc/ADR-001-hasil-poc.md`) → `fix/t1-jwks-stale-if-error` (paket `packages/jwks`,
  uji ulang PoC-7 ujung ke ujung 5/5: `pnpm poc:keycloak-outage`) → `feat/pilot-integrasi-sumber`.
- Pilot ADR-015 (strategi integrasi sumber) disetujui user 15 Des 2026; portal R1 bergeser 4–6
  minggu. Tahap A1 selesai di `feat/pilot-integrasi-sumber`:
  - Dokumen: `docs/adr/ADR-015-strategi-integrasi-sumber.md` (Diusulkan), rencana pilot
    `docs/poc/ADR-015-rencana-pilot.md` (S1–S5, K-1–K-8, P-1–P-5, tahap A1–A5 dan B), kuesioner
    `docs/integrasi/kuesioner-integration-discovery.md` (61 butir, Lampiran A Rencana merujuknya),
    SDD v0.9.5.
  - Paket `@apihub/source-descriptor`: skema koneksi/resource, pemuat YAML, validasi lintas field;
    80 uji, cakupan baris 100%. `pnpm check:descriptors` (langkah CI). Deskriptor pilot di
    `infra/pilot/descriptors` (students S3/S4/S5, lecturers S3, publications S2).
  - Sumber tiruan `pnpm pilot:sources` (stack `apihub-pilot`): siakad-mock MySQL 8.4.13 port 18586
    (50.000 mhs, 237 terhapus, 51 status X, latin1, tanggal 0000-00-00), simpeg-mock PostgreSQL 17
    port 18587 (600 dosen, 400 tendik, view `apihub.v_dosen`). Paket integrasi siakad idempoten.
    Uji hak akses user API Hub lulus semua (SELECT saja, view user tidak bisa baca tabel).
- `docs/SDD.md` v0.9.5. ADR-001–003 dan ADR-015 berstatus Diusulkan.
- Uji lokal 2026-12-15: lint, format (kecuali `.claude/settings.local.json` lokal), `check:compose`
  (6 mode termasuk pilot), `check:descriptors`, uji paket source-descriptor bersih.

## Sedang dikerjakan

- Pilot ADR-015 tahap A2 belum dimulai. Stack `apihub-pilot` masih hidup (paket integrasi terpasang).

## Berikutnya

1. User: merge PR #6, tutup PR Dependabot #3–#5, push tiga branch lokal di atas (PR terpisah,
   berurutan). Tanpa `gh`: status CI lewat `api.github.com/repos/harryputra/api_hub/actions/runs`.
2. Pilot A2: mesin SQL (PostgreSQL `pg`, MySQL `mysql2`) dan HTTP deklaratif di Data Service, satu
   paket mesin sumber yang boleh membawa driver (perbarui `check-boundaries`, aturan 6 ADR-015);
   `vendor-mock` REST (pagination halaman, API key, 5 rps); kunci `PSEUDONYM_KEY_ACADEMIC`.
   Cek driver baru dengan `npm-blocklist.md`, audit, dan Context7 sebelum dipasang.
3. Pilot A3–A5: replika S5 dan pemeriksa drift di Worker, harness `pnpm poc:integration`, laporan
   `docs/poc/ADR-015-hasil-pilot.md`. Bobot skor boleh diubah Tech Lead sebelum A4.
4. Gate 0: sahkan ADR-001 (T-1 lulus; syarat: branch T-1 di-merge). T-2 batas laju per IP sebelum
   hostname data dibuka keluar kampus; alert laju JWKS (RT-13). Runbook T-3, T-5, T-6.
5. Ulang `pnpm poc:gateway --only 4` saat laptop tidak sibuk (LT-02). `codegraph init` (keputusan user).
6. Utang R0: image management-api/worker ±870 MB (CLI `prisma`); metrik `apihub_authz_denied_total`,
   `apihub_quota_rejected_total`, `apihub_policy_propagation_seconds` belum diekspor; rate limit
   Management API di memori; `Idempotency-Key`, step-up MFA, provisioning Keycloak, expire-grants,
   reconcile, purge outbox → R1; `prom-client` 15 *deprecated*; `limit-req` butuh `real_ip` (TBD-04);
   override `effect@<3.22.1` dan `trustPolicyExclude: prisma@7.10.1` ditinjau tiap naik Prisma; uji
   peka waktu gagal saat CPU penuh (`publication-adapter`, rantai audit paralel, `down.sql`).

## Keputusan penting (rujuk SDD bila ada)

- Kalibrasi 2026-12-07: Tier 2, CodeGraph ya, ORM Prisma, mulai dari SDD + ADR lalu R0.
- Portal Next.js sebagai BFF (ADR-012); Keycloak instance sendiri, dua realm (ADR-011).
- Data Service tanpa koneksi PostgreSQL control plane; kebijakan via snapshot Redis (ADR-003).
- Data Service memeriksa scope token sebelum membaca kebijakan (urutan sama dengan gateway, RT-06).
- Kuota per client di Data Service, bukan gateway (openid-connect APISIX tidak membuat consumer).
- PRD "API Hub Management Platform v1.0" (15 Des 2026) dibahas: evolusi, bukan mulai ulang. Kong
  ditolak (OIDC/JWKS hanya Enterprise, EV-K2), operasi tulis ditolak (A-06), pembangkitan kode ditolak.
- ADR-015: tiga lapis (kontrak oleh Data Owner, view integrasi oleh System Owner, mesin generik dari
  deskriptor). Sistem sumber nyata belum diketahui: pilot pakai asumsi AP-01–AP-05, kuesioner nanti.
- Deskriptor = kode (repo, PR, CI); kredensial hanya nama env `SOURCE_*`; tanpa field CONFIDENTIAL.
- Port host: dev 1808x, demo 1818x, prod 1828x, ci 1838x, PoC 1848x, pilot 1858x; PostgreSQL/Valkey
  dev 15432/16379, ci 15433/16380; semua bind 127.0.0.1 kecuali gateway demo/prod.
- Job `migrate` satu-satunya service dengan `restart: "no"`; lainnya `unless-stopped`.
- Rantai pasok: pnpm `minimumReleaseAge` 7 hari + `trustPolicy: no-downgrade` + `blockExoticSubdeps`;
  Dependabot `cooldown` 7 hari; action GitHub dipatok SHA commit.

## Keputusan menunggu user

- Gate 0: sahkan ADR-001 (usul Diterima). Kong OSS: PoC terpisah atau cukup analitis opsi C?
- Client `apihub-admin-cli` `use.refresh.tokens: false`: aktifkan refresh token atau perpanjang umur.
- Volume Docker sisa: anonim Fork C `efb7a4d8…`, `apihub-poc_pgdata`, `apihub-poc_valkeydata`; stack
  `apihub-ci` dan `apihub-pilot` hidup (`./run.sh ci-down`, `pnpm pilot:sources down`).
- Pengecualian `trustPolicy` `prisma@7.10.1`: setujui, atau turun ke Prisma 7.9.1.

## Jebakan yang diketahui

- Prisma: pin `7.10.x` (dist-tag `latest` npm = 8.0.0-rc). TypeScript ~6.0 (ikut `@nestjs/cli` 12).
- Keycloak 26.x: Admin REST API butuh scope + audience khusus (CVE-2026-19688). Realm hanya diimpor
  saat start pertama. Menjawab 503 ±28 s setelah healthy: tunggu token.
- `migrate.sh` memanggil `npm run` di `packages/db`: skrip paket db tidak boleh memanggil `pnpm`.
- prom-client: gauge tanpa label selalu mengekspor nilai; pakai label bila seri harus bisa hilang.
- Bash heredoc sangat panjang gagal di Windows; Bash yang menyebut lockfile, `node_modules`, atau
  `.env.ci` ditolak izin: pakai Grep/Read/`tsc`.
- pnpm 10 + `minimumReleaseAge`: `ERR_PNPM_NO_MATURE_MATCHING_VERSION` → deklarasikan peer eksplisit
  lalu `pnpm update -r --depth Infinity`.
- APISIX: `openid-connect` menolak sebelum `limit-req`; cache kunci per `kid` 24 jam kosong hanya saat restart.
- `pnpm poc:gateway`: PoC-6 mengubah `infra/apisix/apisix.yaml` sementara (jangan commit saat jalan).
- Uji `poc:*` di laptop: cegah *sleep* lewat PowerShell `SetThreadExecutionState(0x80000001)`.
- MySQL pilot: `sql_mode` longgar hanya di siakad-mock; init `.sh` baca sandi dari env container
  (hanya huruf/angka/garis bawah). Deskriptor YAML 1.2: kode enum numerik dikutip (`'1': TRIN`).
- `AGENTS.md` = salinan `CLAUDE.md` untuk Codex: ubah keduanya bersamaan (keduanya di `.prettierignore`).
- Validasi Mermaid: `mermaid.parse()` via playwright-core + mermaid dari
  `~/.claude/skills-library/diagram-as-code/scripts/node_modules` (Chromium cache gstack).
