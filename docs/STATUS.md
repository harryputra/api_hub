# Status Project

> Catatan serah-terima antar sesi Claude Code (dimuat otomatis lewat CLAUDE.md).
> Perbarui di akhir setiap unit kerja. Maksimal ±100 baris — riwayat lengkap ada di `git log`.

## Kondisi terkini

- Fase: persiapan sebelum F1 (Foundation & Walking Skeleton). Belum ada kode.
- Ada: PRD & SDD v1.0 (docx), Laporan Evaluasi, Rencana Pengembangan 2027.
- Kit Claude terpasang; skill project: investigate, review, cso, diagram-as-code, health.

## Sedang dikerjakan

- `docs/SDD.md` v1.1 (konsolidasi PRD v1.0 + Evaluasi + Rencana, fokus R0–R1).

## Berikutnya

1. ADR-001 (gateway), ADR-002 (pemisahan deployable), ADR-003 (revocation) di `docs/adr/`.
2. Scaffold monorepo NestJS + Prisma, docker compose dev, runner `run.sh`/`run.bat`, CI.
3. Walking Skeleton R0: Keycloak → APISIX → Data Service → adapter Publication (data sintetis).
4. `codegraph init` setelah kerangka kode ada.

## Keputusan penting (rujuk SDD bila ada)

- Kalibrasi 2026-12-07: Tier 2, CodeGraph ya, ORM Prisma, mulai dari SDD + ADR lalu R0.

## Jebakan yang diketahui

- `node ~/.claude/bin/project-init.js` tidak punya `--help`: argumen apa pun tetap menjalankan init.
