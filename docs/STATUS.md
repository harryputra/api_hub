# Status Project

> Catatan serah-terima antar sesi Claude Code (dimuat otomatis lewat CLAUDE.md).
> Perbarui di akhir setiap unit kerja. Maksimal ±100 baris — riwayat lengkap ada di `git log`.

## Kondisi terkini

- Fase: persiapan sebelum F1 (Foundation & Walking Skeleton). Belum ada kode.
- `docs/SDD.md` v0.9 (draf, 15 bagian, 13 diagram Mermaid tervalidasi): sumber keputusan teknis.
- `docs/adr/`: ADR-001 (APISIX + kriteria PoC), ADR-002 (deployable terpisah), ADR-003 (revocation). Status: Diusulkan.
- Kit Claude terpasang; skill project: investigate, review, cso, diagram-as-code, health.

## Sedang dikerjakan

- Tidak ada. SDD dan ADR menunggu tinjauan user sebelum koding (Tier 2).

## Berikutnya

1. Scaffold monorepo pnpm sesuai SDD §3.4/ADR-010: `apps/data-service`, `apps/management-api`,
   `apps/worker`, `apps/mock-source`; `packages/contracts`, `packages/policy`, `packages/db`,
   `packages/observability`; `infra/` (compose, keycloak, apisix, prometheus, grafana, loki).
   Baca `~/.claude/rujukan/npm-blocklist.md` sebelum `pnpm add`; cek API lewat Context7.
2. Runner `run.sh`/`run.bat` dari `E:/AntiGravityProject/_template-runner/` (`project-init.js --semua`),
   compose dev/demo/prod/ci, CI dari template (`.github/workflows/ci.yml`).
3. Walking Skeleton R0 (SDD §13.5) + uji E2E-01, E2E-02, NT-01, NT-02, NT-06, NT-07, RS-03.
4. `codegraph init` setelah kerangka kode ada.
5. PoC gateway ADR-001 (PoC-1 s.d. PoC-8) sebelum Gate 0.

## Keputusan penting (rujuk SDD bila ada)

- Kalibrasi 2026-12-07: Tier 2, CodeGraph ya, ORM Prisma, mulai dari SDD + ADR lalu R0.
- Portal Next.js sebagai BFF (ADR-012); Keycloak instance sendiri, dua realm (ADR-011).
- Sumber publikasi belum diketahui: R0 pakai Mock Source data sintetis (ADR-014).
- Data Service tanpa koneksi PostgreSQL; kebijakan via snapshot Redis + `policy_generation` (ADR-003).
- Kuota per client di Data Service, bukan gateway (openid-connect APISIX tidak membuat consumer).
- Hostname data plane dan portal terpisah; health `/api/health` di setiap layanan (SDD §7.2).
- Port host usulan: dev 1808x/18090, demo 1818x, prod 1828x (SDD §10.3).
- Admin R0 lewat CLI *Device Authorization Grant*; client `apihub-e2e` hanya realm non-produksi.

## Jebakan yang diketahui

- `node ~/.claude/bin/project-init.js` tidak punya `--help`: argumen apa pun tetap menjalankan init.
- Prisma: pin `7.10.x` (dist-tag `latest` npm = 8.0.0-rc). Prisma 7 pakai `prisma.config.ts`.
- TypeScript ikut versi `@nestjs/cli` 12 (~6.0); jangan TypeScript 7.
- Keycloak 26.x: Admin REST API butuh scope + audience khusus (CVE-2026-19688) — atur di service account provisioner.
- Bash heredoc sangat panjang gagal di Windows: tulis konten ke berkas (Write) lalu jalankan perintah pendek.
- Validasi Mermaid: `mermaid.parse()` via playwright-core + mermaid dari
  `~/.claude/skills-library/diagram-as-code/scripts/node_modules` (Chromium cache gstack).
