import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';

/** Sesi CLI tersimpan. Waktu dalam detik epoch. */
export const storedSessionSchema = z.strictObject({
  issuer: z.string().min(1),
  client_id: z.string().min(1),
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).nullable(),
  expires_at: z.number().int(),
  refresh_expires_at: z.number().int().nullable(),
});

export type StoredSession = z.infer<typeof storedSessionSchema>;

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
  );
}

/**
 * Berkas sesi hanya dapat dibaca pemiliknya (direktori 0700, berkas 0600) dan ditulis secara
 * atomik lewat berkas sementara. Di Windows mode POSIX tidak berlaku; ACL profil pengguna yang
 * melindunginya.
 */
export class TokenStore {
  constructor(readonly path: string) {}

  async read(): Promise<StoredSession | null> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return null;
    }
    const parsed = storedSessionSchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  }

  async write(session: StoredSession): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const temporary = `${this.path}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(session)}\n`, { mode: 0o600 });
    await rename(temporary, this.path);
    await chmod(this.path, 0o600);
  }

  async remove(): Promise<void> {
    await rm(this.path, { force: true });
  }
}
