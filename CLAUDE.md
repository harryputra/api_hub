# POLMAN API HUB — panduan Claude Code

> File ini dimuat otomatis di setiap sesi. Jaga ≤ 80 baris: hanya fakta yang sering dibutuhkan.
> Aturan global ada di `~/.claude/CLAUDE.md`; SOP hemat token di `~/.claude/rujukan/sop-hemat-token.md`.

@docs/STATUS.md

## Ringkas

- Tujuan: gerbang API resmi Polman Bandung. Aplikasi prodi/unit membaca data sistem sumber
  (publikasi, kepegawaian, akademik, ...) lewat API berizin, bukan koneksi database langsung.
- Tier: 2 production-track · SDD: `docs/SDD.md` (sumber keputusan teknis tunggal; ADR di `docs/adr/`)
- Dokumen dasar: `PRD_SDD_POLMAN_API_HUB.docx` (v1.0), `docs/EVALUASI_PRD_*.md` (temuan EV-xx),
  `docs/RENCANA_PENGEMBANGAN_*.md` (rilis R0–R3, epic EP-xx, ADR-xxx).
- Stack rencana: NestJS + Prisma + PostgreSQL · Redis · Keycloak · Apache APISIX · Prometheus/Grafana/Loki.

## Struktur

- Belum ada kode. Bagian ini diisi setelah scaffold monorepo (lihat `docs/STATUS.md`).

## Perintah

| Tujuan | Perintah |
| --- | --- |
| Jalankan (demo lokal) | `./run.sh demo` (belum dibuat) |
| Test satu file | (diisi setelah scaffold) |
| Test semua | (diisi setelah scaffold) |
| Typecheck / build | (diisi setelah scaffold) |
| Migrasi DB | (diisi setelah scaffold) |

## Konvensi project

- Bahasa dokumen dan komunikasi: Indonesia. Kode, nama field API, scope: Inggris.
- Rujuk ID temuan (EV-xx), epic (EP-xx), FR/NFR, dan ADR di commit body dan dokumen.
- Data sistem sumber asli belum tersedia: dev dan demo memakai data sintetis, jangan salin data produksi.

## Jangan dibaca / jangan disentuh

- `*.docx` (versi biner dokumen; baca versi `.md`-nya).
- `.env*` selain `.env.example`.
