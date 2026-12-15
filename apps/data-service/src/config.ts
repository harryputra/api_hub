import { ENVIRONMENTS } from '@apihub/contracts';
import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
const port = z.coerce.number().int().min(1).max(65_535);
const httpUrl = z.url({ protocol: /^https?$/ });
/** Kunci HMAC dan enkripsi: minimal 32 karakter acak (`openssl rand -base64 48`). */
const secretKey = z.string().min(32).max(512);

export const dataServiceConfigSchema = z
  .object({
    PORT: port.default(3000),
    HOST: z.string().min(1).default('0.0.0.0'),
    METRICS_PORT: port.default(9464),
    METRICS_HOST: z.string().min(1).default('0.0.0.0'),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    SERVICE_ENVIRONMENT: z.enum(ENVIRONMENTS),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    REDIS_USERNAME: z.string().min(1).optional(),
    REDIS_PASSWORD: z.string().min(1).optional(),
    TOKEN_ISSUER: httpUrl,
    TOKEN_AUDIENCE: z.string().min(1).default('api-hub-data'),
    JWKS_URL: httpUrl,
    PUBLICATION_SOURCE_URL: httpUrl,
    PSEUDONYM_KEY_PUBLICATION: secretKey,
    PSEUDONYM_KEY_EMPLOYEE: secretKey,
    /** Domain Akademik (deskriptor pilot ADR-015 mahasiswa); wajib bila deskriptornya dilayani. */
    PSEUDONYM_KEY_ACADEMIC: secretKey.optional(),
    CURSOR_HMAC_KEY: secretKey,
    CURSOR_HMAC_KEY_PREVIOUS: secretKey.optional(),
    PROBLEM_TYPE_BASE_URL: httpUrl.default('https://api.polman-bandung.ac.id/problems'),
    /**
     * Direktori deskriptor sumber ADR-015. Diisi hanya di lingkungan pilot: mengaktifkan endpoint
     * percobaan `/api/v1/pilot/<deskriptor>`; kredensial sumber dibaca dari env `SOURCE_*`.
     */
    SOURCE_DESCRIPTORS_DIR: z.string().min(1).max(4096).optional(),
  })
  .superRefine((config, context) => {
    // Kunci yang sama untuk dua domain membuat pseudonim antar-domain dapat dikorelasikan (ADR-008).
    const keys = [
      config.PSEUDONYM_KEY_PUBLICATION,
      config.PSEUDONYM_KEY_EMPLOYEE,
      ...(config.PSEUDONYM_KEY_ACADEMIC === undefined ? [] : [config.PSEUDONYM_KEY_ACADEMIC]),
      config.CURSOR_HMAC_KEY,
    ];
    if (new Set(keys).size !== keys.length) {
      context.addIssue({
        code: 'custom',
        path: ['CURSOR_HMAC_KEY'],
        message: 'Kunci pseudonim tiap domain dan kunci kursor harus berbeda satu sama lain.',
      });
    }
  });

export type DataServiceConfig = z.infer<typeof dataServiceConfigSchema>;
