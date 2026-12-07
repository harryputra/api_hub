import { BadRequestException, Controller, Get, Inject, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { Dataset } from './dataset.js';
import {
  parseSourceQuery,
  querySource,
  SourceQueryError,
  type SourcePage,
} from './source-query.js';

export const DATASET = Symbol('DATASET');

export interface SourcePageResponse extends SourcePage {
  /** Waktu data dibaca; Data Service meneruskannya sebagai `meta.data_as_of`. */
  readonly as_of: string;
}

@Controller('publications')
export class PublicationsController {
  constructor(@Inject(DATASET) private readonly dataset: Dataset) {}

  @Get()
  list(@Req() req: Request): SourcePageResponse {
    let query;
    try {
      query = parseSourceQuery(req.query as Record<string, unknown>);
    } catch (error) {
      if (error instanceof SourceQueryError) {
        throw new BadRequestException({ error: 'invalid_parameter', parameter: error.parameter });
      }
      throw error;
    }
    return { ...querySource(this.dataset.publications, query), as_of: new Date().toISOString() };
  }
}
