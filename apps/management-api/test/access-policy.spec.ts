import { Controller, Get, Module, Post } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { Authenticated, Public, RequireRoles } from '../src/auth/access-policy.decorator.js';
import { AccessPolicyAuditor } from '../src/auth/access-policy.auditor.js';

@Controller('declared')
class DeclaredController {
  @Get('open')
  @Public()
  open(): string {
    return 'ok';
  }

  @Get('user')
  @Authenticated()
  user(): string {
    return 'ok';
  }

  @Post('admin')
  @RequireRoles('platform_admin')
  admin(): string {
    return 'ok';
  }

  helper(): string {
    return 'bukan rute';
  }
}

@Controller('class-level')
@Authenticated()
class ClassLevelController {
  @Get()
  list(): string {
    return 'ok';
  }
}

@Controller('missing')
class MissingPolicyController {
  @Get()
  forgotten(): string {
    return 'ok';
  }
}

async function initWith(controllers: (new () => unknown)[]): Promise<void> {
  @Module({ imports: [DiscoveryModule], controllers, providers: [AccessPolicyAuditor] })
  class AuditModule {}
  const moduleRef = await Test.createTestingModule({ imports: [AuditModule] }).compile();
  const app = moduleRef.createNestApplication();
  try {
    await app.init();
  } finally {
    await app.close();
  }
}

describe('AccessPolicyAuditor (tolak secara default)', () => {
  it('aplikasi start bila semua rute punya kebijakan, di handler atau kelas', async () => {
    await expect(initWith([DeclaredController, ClassLevelController])).resolves.toBeUndefined();
  });

  it('aplikasi gagal start bila ada rute tanpa kebijakan', async () => {
    await expect(initWith([DeclaredController, MissingPolicyController])).rejects.toThrow(
      /MissingPolicyController\.forgotten/,
    );
  });
});
