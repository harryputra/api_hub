import { defineConfig } from 'prisma/config';

// Migrasi dan seed dijalankan role pemilik skema `apihub_owner` (SDD §6.4, §13.1): DATABASE_URL
// untuk perintah Prisma CLI menunjuk role itu, bukan role layanan. `prisma generate` tidak
// membutuhkan URL sehingga build berjalan tanpa basis data.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: process.env['DATABASE_URL'],
    shadowDatabaseUrl: process.env['SHADOW_DATABASE_URL'],
  },
});
