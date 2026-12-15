import { Controller, Inject, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { DataAccessService } from '../access/access.service.js';
import { PilotDataEndpoint } from '../access/data-endpoint.js';
import type { DataEnvelope } from '../query/request.js';
import { PilotService } from './pilot.service.js';

/** Endpoint percobaan pilot ADR-015; hanya terdaftar bila `SOURCE_DESCRIPTORS_DIR` diisi. */
@Controller()
export class PilotController {
  constructor(
    @Inject(DataAccessService) private readonly access: DataAccessService,
    @Inject(PilotService) private readonly pilot: PilotService,
  ) {}

  @PilotDataEndpoint()
  async list(
    @Param('descriptor') descriptorId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DataEnvelope> {
    const endpoint = this.pilot.endpoint(descriptorId);
    const context = await this.access.authorize(req, res, endpoint.definition);
    return this.pilot.list(context, endpoint, req, res);
  }
}
