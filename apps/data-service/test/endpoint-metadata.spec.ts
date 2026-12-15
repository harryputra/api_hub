import { Controller, Get, SetMetadata } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import {
  DATA_ENDPOINT_METADATA,
  DataEndpoint,
  PILOT_ROUTE_MARKER,
  PilotDataEndpoint,
} from '../src/access/data-endpoint.js';
import {
  endpointDefinitionProblems,
  EndpointMetadataValidator,
  pilotDefinitionProblems,
} from '../src/access/endpoint-metadata.validator.js';
import type { PilotSources } from '../src/pilot/pilot-sources.js';
import { PILOT_SOURCES } from '../src/tokens.js';
import { DATA_ENDPOINTS, type DataEndpointDefinition } from '@apihub/contracts';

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

@Controller()
class PilotRouteController {
  @PilotDataEndpoint()
  list(): string {
    return 'ok';
  }
}

@Controller('api/v1')
class MisplacedPilotController {
  @Get('pilot-lain/:descriptor')
  @SetMetadata(DATA_ENDPOINT_METADATA, PILOT_ROUTE_MARKER)
  list(): string {
    return 'x';
  }
}

const PILOT_DEFINITION: DataEndpointDefinition = {
  operationId: 'pilot.students-s4',
  method: 'GET',
  path: '/api/v1/pilot/students-s4',
  product: 'pilot-academic-students',
  version: 'pilot',
  resource: 'students',
  requiredScopes: ['academic.students.read'],
  defaultPageSize: 20,
  maxPageSize: 100,
};

function pilotSources(definitions: readonly DataEndpointDefinition[]): PilotSources {
  return {
    endpoints: definitions.map((definition) => ({
      definition,
      engine: {} as PilotSources['endpoints'][number]['engine'],
      parameters: [],
      outputFields: [],
    })),
    get: () => undefined,
    close: () => Promise.resolve(),
  };
}

async function boot(controller: new () => unknown, pilot?: PilotSources): Promise<void> {
  const moduleRef = await Test.createTestingModule({
    imports: [DiscoveryModule],
    controllers: [controller],
    providers: [
      EndpointMetadataValidator,
      ...(pilot ? [{ provide: PILOT_SOURCES, useValue: pilot }] : []),
    ],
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

  it('rute pilot hanya sah di jalurnya, dengan sumber pilot, dan definisi lengkap', async () => {
    await expect(boot(PilotRouteController, pilotSources([PILOT_DEFINITION]))).resolves.toBe(
      undefined,
    );
    await expect(boot(PilotRouteController)).rejects.toThrow(/tanpa sumber pilot/);
    await expect(boot(MisplacedPilotController, pilotSources([]))).rejects.toThrow(
      /bukan \/api\/v1\/pilot\/:descriptor/,
    );
    await expect(
      boot(PilotRouteController, pilotSources([{ ...PILOT_DEFINITION, requiredScopes: [] }])),
    ).rejects.toThrow(/tanpa scope wajib/);
  });

  it('definisi pilot: awalan operasi, jalur, produk, scope, dan produk pemilik resource katalog', () => {
    expect(pilotDefinitionProblems(PILOT_DEFINITION)).toEqual([]);
    expect(
      pilotDefinitionProblems({
        ...PILOT_DEFINITION,
        operationId: 'students-s4',
        product: '',
        requiredScopes: [],
      }),
    ).toHaveLength(4);
    expect(
      pilotDefinitionProblems({
        ...PILOT_DEFINITION,
        operationId: 'pilot.publications-s2',
        path: '/api/v1/pilot/publications-s2',
        resource: 'publications',
      }),
    ).toEqual(['pilot.publications-s2: resource publications milik produk katalog lain.']);
  });
});
