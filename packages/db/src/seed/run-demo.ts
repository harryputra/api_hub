import { createPrismaClient } from '../client.js';
import { seedDemo } from './demo.js';

async function main(): Promise<void> {
  const databaseUrl = process.env['DATABASE_URL']?.trim();
  if (!databaseUrl) throw new Error('Variabel DATABASE_URL wajib diisi.');
  const prisma = createPrismaClient({
    connectionString: databaseUrl,
    applicationName: 'apihub-seed-demo',
    maxConnections: 2,
  });
  try {
    const result = await seedDemo(prisma);
    console.log(
      `Seed demo selesai: ${result.units} unit sintetis, ${result.users} akun contoh, ` +
        `${result.grantsCreated.length} grant baru (${result.grantsSuspended.length} ditangguhkan), ` +
        `${result.applicationsSkipped.length} aplikasi sudah ada.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Seed demo gagal:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
