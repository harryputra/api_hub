import { readFileSync } from 'node:fs';
import type { z } from 'zod';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * Memuat konfigurasi dari variabel environment yang divalidasi skema saat start (SDD §10.5).
 * Untuk setiap kunci `X`, berkas yang ditunjuk `X_FILE` (Docker secret) diutamakan daripada `X`.
 * Pesan galat hanya menyebut nama kunci, tidak pernah nilainya.
 */
export function loadConfig<T extends z.ZodObject>(
  schema: T,
  env: Environment = process.env,
): z.infer<T> {
  const source: Record<string, string | undefined> = {};
  for (const key of Object.keys(schema.shape)) {
    const filePath = env[`${key}_FILE`];
    if (filePath) {
      try {
        source[key] = readFileSync(filePath, 'utf8').replace(/\r?\n$/, '');
      } catch {
        throw new ConfigError(`Berkas secret untuk ${key} tidak dapat dibaca (${key}_FILE).`);
      }
    } else {
      // Compose menulis `X: ${X:-}` sebagai string kosong; kosong berarti tidak diisi.
      const value = env[key];
      source[key] = value === '' ? undefined : value;
    }
  }
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => {
      const key = issue.path.length > 0 ? String(issue.path[0]) : '(root)';
      return `${key}: ${issue.message}`;
    });
    throw new ConfigError(`Konfigurasi tidak valid. ${problems.join('; ')}`);
  }
  return parsed.data;
}
