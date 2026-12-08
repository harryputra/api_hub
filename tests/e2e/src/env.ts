import { z } from 'zod';

const schema = z.object({
  E2E_GATEWAY_URL: z.url(),
  E2E_TOKEN_URL: z.url().optional(),
  E2E_PORTAL_TOKEN_URL: z.url().optional(),
  E2E_DATA_SERVICE_URL: z.url(),
  E2E_MANAGEMENT_URL: z.url(),
  E2E_CONSUMER_SECRET: z.string().min(1),
  E2E_ADMIN_SECRET: z.string().min(1),
  E2E_REDIS_URL: z.url(),
  E2E_REDIS_USERNAME: z.string().min(1).default('cp'),
  E2E_REDIS_PASSWORD: z.string().min(1),
  E2E_TOXIPROXY_URL: z.url().optional(),
});

export interface E2eEnv {
  readonly gatewayUrl: string;
  readonly tokenUrl: string;
  readonly portalTokenUrl: string;
  readonly dataServiceUrl: string;
  readonly managementUrl: string;
  readonly consumerSecret: string;
  readonly adminSecret: string;
  readonly redisUrl: string;
  readonly redisUsername: string;
  readonly redisPassword: string;
  readonly toxiproxyUrl: string | undefined;
}

const trim = (url: string) => url.replace(/\/+$/, '');

/** Variabel diisi runner `ci` dan workflow CI; nilai secret tidak pernah dicetak. */
export function loadE2eEnv(env: NodeJS.ProcessEnv = process.env): E2eEnv {
  const parsed = schema.safeParse(
    Object.fromEntries(Object.entries(env).filter(([, value]) => value !== '')),
  );
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(
      `Variabel E2E tidak lengkap atau tidak valid: ${keys.join(', ')}. Jalankan lewat ./run.sh ci.`,
    );
  }
  const value = parsed.data;
  const gateway = trim(value.E2E_GATEWAY_URL);
  return {
    gatewayUrl: gateway,
    tokenUrl:
      value.E2E_TOKEN_URL ?? `${gateway}/realms/apihub-clients/protocol/openid-connect/token`,
    portalTokenUrl:
      value.E2E_PORTAL_TOKEN_URL ?? `${gateway}/realms/apihub-portal/protocol/openid-connect/token`,
    dataServiceUrl: trim(value.E2E_DATA_SERVICE_URL),
    managementUrl: trim(value.E2E_MANAGEMENT_URL),
    consumerSecret: value.E2E_CONSUMER_SECRET,
    adminSecret: value.E2E_ADMIN_SECRET,
    redisUrl: value.E2E_REDIS_URL,
    redisUsername: value.E2E_REDIS_USERNAME,
    redisPassword: value.E2E_REDIS_PASSWORD,
    toxiproxyUrl: value.E2E_TOXIPROXY_URL ? trim(value.E2E_TOXIPROXY_URL) : undefined,
  };
}
