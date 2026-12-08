import { createPrismaClient } from '../client.js';
import { seedEssential } from './essential.js';

// Pola nilai contoh di .env.example; deploy memperingatkan bila nilai itu belum diganti (SDD §10.3).
const PLACEHOLDER_PATTERN = /change[-_ ]?me|ganti|contoh|example|placeholder|^password$|^admin$/i;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Variabel ${name} wajib diisi.`);
  return value;
}

async function main(): Promise<void> {
  const adminEmail = requireEnv('ADMIN_EMAIL');
  const adminPassword = process.env['ADMIN_PASSWORD'] ?? '';
  if (/@(example\.(com|org|net)|.*\.invalid)$/i.test(adminEmail)) {
    console.warn(
      'PERINGATAN: ADMIN_EMAIL masih alamat contoh; ganti sebelum dipakai di luar demo.',
    );
  }
  if (adminPassword && (adminPassword.length < 12 || PLACEHOLDER_PATTERN.test(adminPassword))) {
    console.warn(
      'PERINGATAN: ADMIN_PASSWORD masih nilai contoh atau terlalu pendek; ganti setelah login pertama.',
    );
  }
  const prisma = createPrismaClient({
    connectionString: requireEnv('DATABASE_URL'),
    applicationName: 'apihub-seed-essential',
    maxConnections: 2,
  });
  try {
    const result = await seedEssential(prisma, {
      adminEmail,
      ...(process.env['ADMIN_DISPLAY_NAME']
        ? { adminDisplayName: process.env['ADMIN_DISPLAY_NAME'] }
        : {}),
    });
    if (!result.adminActive) {
      console.warn(
        'PERINGATAN: akun admin ada tetapi berstatus nonaktif; seed tidak mengaktifkannya.',
      );
    }
    console.log(
      `Seed esensial selesai: admin ${result.adminCreated ? 'dibuat' : 'sudah ada'}, ` +
        `peran platform_admin ${result.adminRoleGranted ? 'diberikan' : 'sudah ada'}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Seed esensial gagal:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
