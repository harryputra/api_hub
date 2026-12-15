import {
  findPilotEndpoint,
  findResource,
  pilotEndpointPath,
  type DataEndpointDefinition,
} from '@apihub/contracts';
import { filterParameters, type FilterParameter, type ResourceEngine } from '@apihub/source-engine';

/** Satu endpoint percobaan pilot ADR-015 yang siap dilayani. */
export interface PilotEndpoint {
  readonly definition: DataEndpointDefinition;
  readonly engine: ResourceEngine;
  readonly parameters: readonly FilterParameter[];
  /**
   * Dasar proyeksi: field katalog bila resource terdaftar di katalog kontrak, selain itu field
   * keluaran deskriptor. Field di luar daftar ini tidak pernah keluar walau ada di grant.
   */
  readonly outputFields: readonly string[];
}

export interface PilotSources {
  readonly endpoints: readonly PilotEndpoint[];
  get(descriptorId: string): PilotEndpoint | undefined;
  close(): Promise<void>;
}

/** Definisi endpoint dari deskriptor dan `PILOT_ENDPOINTS`; deskriptor tak terdaftar gagal start. */
export function pilotEndpoint(engine: ResourceEngine): PilotEndpoint {
  const { descriptor } = engine;
  const binding = findPilotEndpoint(descriptor.id);
  if (!binding) throw new Error(`Deskriptor ${descriptor.id} tidak terdaftar di PILOT_ENDPOINTS.`);
  const catalog = findResource(descriptor.resource);
  return {
    definition: {
      operationId: `pilot.${descriptor.id}`,
      method: 'GET',
      path: pilotEndpointPath(descriptor.id),
      product: binding.product,
      version: 'pilot',
      resource: descriptor.resource,
      requiredScopes: binding.requiredScopes,
      defaultPageSize: descriptor.limits.page_size_default,
      maxPageSize: descriptor.limits.page_size_max,
    },
    engine,
    parameters: filterParameters(descriptor),
    outputFields: catalog
      ? catalog.fields.map((field) => field.name)
      : Object.keys(descriptor.fields),
  };
}

export function createPilotSources(
  engines: readonly ResourceEngine[],
  close: () => Promise<void>,
): PilotSources {
  const endpoints = engines.map(pilotEndpoint);
  const byId = new Map(endpoints.map((endpoint) => [endpoint.engine.descriptor.id, endpoint]));
  return { endpoints, get: (descriptorId) => byId.get(descriptorId), close };
}
