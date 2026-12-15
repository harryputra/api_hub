import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/**
 * `internal` meniru sistem sumber internal (KOM-11, rute `/publications`). `vendor` meniru REST
 * pihak ketiga untuk pilot ADR-015 strategi S2 (rute `/api/v2/publikasi`). Satu proses hanya
 * melayani satu mode agar tiap container berperilaku seperti satu sistem sumber.
 */
export const MOCK_MODES = ['internal', 'vendor'] as const;

const latencyMs = z.coerce.number().int().min(0).max(10_000);

export const mockSourceConfigSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    HOST: z.string().min(1).default('0.0.0.0'),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    MOCK_SEED: z.coerce.number().int().min(0).max(4_294_967_295).default(20_261_207),
    MOCK_MODE: z.enum(MOCK_MODES).default('internal'),
    VENDOR_API_KEY: z.string().min(16).max(256).optional(),
    VENDOR_RATE_LIMIT_PER_SECOND: z.coerce.number().int().min(1).max(1000).default(5),
    VENDOR_LATENCY_MIN_MS: latencyMs.default(20),
    VENDOR_LATENCY_MAX_MS: latencyMs.default(400),
    VENDOR_LATENCY_SPIKE_PERCENT: z.coerce.number().int().min(0).max(100).default(5),
  })
  .superRefine((config, context) => {
    // Kunci tidak diberi nilai bawaan: kunci bawaan yang sama di semua lingkungan sama saja tanpa kunci.
    if (config.MOCK_MODE === 'vendor' && config.VENDOR_API_KEY === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['VENDOR_API_KEY'],
        message: 'Wajib diisi bila MOCK_MODE=vendor.',
      });
    }
    if (config.VENDOR_LATENCY_MIN_MS > config.VENDOR_LATENCY_MAX_MS) {
      context.addIssue({
        code: 'custom',
        path: ['VENDOR_LATENCY_MIN_MS'],
        message: 'Tidak boleh melebihi VENDOR_LATENCY_MAX_MS.',
      });
    }
  });

export type MockSourceConfig = z.infer<typeof mockSourceConfigSchema>;
