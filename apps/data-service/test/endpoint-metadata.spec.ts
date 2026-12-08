import { Controller, Get, SetMetadata } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { DATA_ENDPOINT_METADATA, DataEndpoint } from '../src/access/data-endpoint.js';
import {
  endpointDefinitionProblems,
  EndpointMetadataValidator,
} from '../src/access/endpoint-metadata.validator.js';
import { DATA_ENDPOINTS } from '@apihub/contracts';

@Controller('api/v1')
class UnprotectedController {
  @Get('publications-tanpa-metadata')
  list(): string {
    return 'bocor';
  }
}

@Controller('/api/')
class MismatchedController {
  @Get('v1/lain')
  @SetMetadata(DATA_ENDPOINT_METADATA, 'listPublications')
  wrongPath(): string {
    return 'x';
  }

  @Get('v1/tak-dikenal')
  @SetMetadata(DATA_ENDPOINT_METADATA, 'operasiFiktif')
  unknownOperation(): string {
    return 'x';
  }
}

@Controller()
class ProtectedController {
  @DataEndpoint('listPublications')
  list(): string {
    return 'ok';
  }

  @Get('api/health')
  health(): string {
    return 'ok';
  }
}

async function boot(controller: new () => unknown): Promise<void> {
  const moduleRef = await Test.createTestingModule({
    imports: [DiscoveryModule],
    controllers: [controller],
    providers: [EndpointMetadataValidator],
  }).compile();
  await moduleRef.init();
  await moduleRef.close();
}

describe('EndpointMetadataValidator (fail fast SDD §5.1)', () => {
  it('menggagalkan start bila rute /api/v1 tanpa @DataEndpoint', async () => {
    await expect(boot(UnprotectedController)).rejects.toThrow(/tanpa @DataEndpoint/);
  });

  it('menerima rute data bermetadata katalog dan rute non-data', async () => {
    await expect(boot(ProtectedController)).resolves.toBeUndefined();
  });

  it('menolak jalur yang beda dari katalog dan operasi yang tidak dikenal', async () => {
    const failure = boot(MismatchedController);
    await expect(failure).rejects.toThrow(/beda dari katalog/);
    await expect(boot(MismatchedController)).rejects.toThrow(
      /v1\/tak-dikenal\) tanpa @DataEndpoint/,
    );
  });

  it('definisi katalog tanpa produk, resource, atau scope dilaporkan', () => {
    const broken = {
      ...DATA_ENDPOINTS.listPublications,
      product: 'fiktif',
      resource: 'fiktif',
      requiredScopes: [],
    };
    expect(endpointDefinitionProblems(broken, '/api/v1/lain')).toHaveLength(4);
    expect(
      endpointDefinitionProblems(DATA_ENDPOINTS.listPublications, '/api/v1/publications'),
    ).toEqual([]);
  });
});
