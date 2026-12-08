import { DATA_ENDPOINTS, type DataOperationId } from '@apihub/contracts';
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
