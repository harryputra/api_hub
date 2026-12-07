import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export const mockSourceConfigSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  MOCK_SEED: z.coerce.number().int().min(0).max(4_294_967_295).default(20_261_207),
});

export type MockSourceConfig = z.infer<typeof mockSourceConfigSchema>;
