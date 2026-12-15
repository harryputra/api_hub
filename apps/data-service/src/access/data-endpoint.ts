import { DATA_ENDPOINTS, PILOT_PATH_PREFIX, type DataOperationId } from '@apihub/contracts';
import { applyDecorators, Get, SetMetadata } from '@nestjs/common';

export const DATA_ENDPOINT_METADATA = 'apihub:data-endpoint';

/**
 * Satu-satunya cara mendaftarkan endpoint data: jalur dan metadata (produk, resource, scope)
 * diambil dari katalog `DATA_ENDPOINTS`, sehingga rute tidak bisa terpisah dari perlindungannya.
 */
export function DataEndpoint(operationId: DataOperationId): MethodDecorator {
  return applyDecorators(
    Get(DATA_ENDPOINTS[operationId].path),
    SetMetadata(DATA_ENDPOINT_METADATA, operationId),
  );
}

/** Nilai metadata rute pilot; bukan `operationId` katalog sehingga tidak dapat tertukar. */
export const PILOT_ROUTE_MARKER = 'apihub:pilot-route';
export const PILOT_ROUTE_PATH = `${PILOT_PATH_PREFIX}/:descriptor`;

/**
 * Rute endpoint percobaan pilot ADR-015. Produk, resource, dan scope tiap deskriptor berasal dari
 * `PILOT_ENDPOINTS` dan deskriptor; validator metadata memeriksanya saat start.
 */
export function PilotDataEndpoint(): MethodDecorator {
  return applyDecorators(
    Get(PILOT_ROUTE_PATH),
    SetMetadata(DATA_ENDPOINT_METADATA, PILOT_ROUTE_MARKER),
  );
}
