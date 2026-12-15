# Architecture Decision Records — POLMAN API HUB

Setiap keputusan arsitektur yang perlu uraian panjang disimpan sebagai satu berkas bernomor di folder ini. Ringkasan semua keputusan, termasuk yang tidak punya berkas sendiri, ada di `docs/SDD.md` §3.

## Daftar

| ADR | Judul | Status | Tenggat keputusan |
| --- | --- | --- | --- |
| [ADR-001](ADR-001-api-gateway.md) | Apache APISIX mode standalone sebagai gateway tipis | Diusulkan; PoC lulus ([hasil](../poc/ADR-001-hasil-poc.md)), menunggu Gate 0 | Minggu ke-6 (Gate 0) |
| [ADR-002](ADR-002-pemisahan-deployable.md) | Data Service, Management API, Worker, dan Portal sebagai deployable terpisah | Diusulkan | Minggu ke-6 (Gate 0) |
| [ADR-003](ADR-003-revocation.md) | Distribusi kebijakan dan revocation lewat snapshot Redis dengan invalidasi | Diusulkan | Minggu ke-6 (Gate 0) |
| ADR-004 sampai ADR-014 | Diuraikan di `docs/SDD.md` §3.3–§3.5 | Lihat SDD | Lihat SDD |
| [ADR-015](ADR-015-strategi-integrasi-sumber.md) | Strategi integrasi sumber: deskriptor deklaratif per resource, adapter tulisan tangan sebagai jalan keluar | Diusulkan; pilot berjalan ([rencana](../poc/ADR-015-rencana-pilot.md)) | Sebelum adapter Employee R1 |

## Status

| Status | Arti |
| --- | --- |
| Diusulkan | Rancangan dipakai untuk membangun R0, tetapi belum disahkan. |
| Diterima | Disahkan Tech Lead di gate yang tercantum. Perubahan berikutnya memerlukan ADR baru. |
| Digantikan | Diganti ADR lain; berkas tetap disimpan dan menautkan penggantinya. |
| Ditolak | Dipertimbangkan, tidak dipakai; berkas tetap disimpan sebagai catatan. |

## Kaidah penulisan

- Satu keputusan per berkas, nama `ADR-NNN-judul-singkat.md`.
- Bagian wajib: konteks, faktor penentu, opsi yang dipertimbangkan (minimal dua yang ditolak beserta alasannya), keputusan, konsekuensi positif dan negatif, cara validasi, ambang peninjauan ulang, rujukan.
- Rujuk ID temuan evaluasi (EV-xx), kebutuhan (FR/NFR), dan bagian SDD terkait.
- ADR yang sudah diterima tidak diubah isinya. Keputusan baru ditulis sebagai ADR baru yang menyatakan menggantikan ADR lama.
