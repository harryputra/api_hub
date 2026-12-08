import type { ActorContext } from '@apihub/db';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { requestIdOf, type ApiRequest } from './auth.guard.js';
import type { Principal } from './principal.js';

/** Pelaku request: principal dari `AuthGuard` plus metadata korelasi untuk audit. */
export interface RequestActor {
  readonly principal: Principal;
  readonly requestId?: string;
  readonly sourceIp?: string;
}

export function actorContext(actor: RequestActor): ActorContext {
  return {
    userId: actor.principal.userId,
    ...(actor.requestId ? { requestId: actor.requestId } : {}),
    ...(actor.sourceIp ? { sourceIp: actor.sourceIp } : {}),
  };
}

/** Hanya untuk endpoint dengan kebijakan selain `public`; tanpa principal berarti salah rakit. */
export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestActor => {
    const request = context.switchToHttp().getRequest<ApiRequest>();
    const principal = request.principal;
    if (!principal)
      throw new Error('Principal tidak tersedia: endpoint ini tidak melewati AuthGuard.');
    const requestId = requestIdOf(request);
    return {
      principal,
      ...(requestId ? { requestId } : {}),
      ...(request.ip ? { sourceIp: request.ip } : {}),
    };
  },
);
