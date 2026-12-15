import { Controller, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { DataAccessService } from '../access/access.service.js';
import { DataEndpoint } from '../access/data-endpoint.js';
import type { DataEnvelope } from '../query/request.js';
import { PublicationsService } from './publications.service.js';

@Controller()
export class PublicationsController {
  constructor(
    @Inject(DataAccessService) private readonly access: DataAccessService,
    @Inject(PublicationsService) private readonly publications: PublicationsService,
  ) {}

  /** API-01 `GET /api/v1/publications` (SDD §7.3). */
  @DataEndpoint('listPublications')
  async list(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DataEnvelope> {
    const context = await this.access.authorize(req, res, 'listPublications');
    return this.publications.list(context, req, res);
  }
}
