import {
  bootstrapGrantRequestSchema,
  grantActionRequestSchema,
  MANAGEMENT_PREFIX,
  type BootstrapGrantResponse,
  type GrantAction,
  type GrantSummary,
} from '@apihub/contracts';
import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { Authenticated, RequireRoles } from '../auth/access-policy.decorator.js';
import { CurrentActor, type RequestActor } from '../auth/current-actor.decorator.js';
import { parseBody, parseUuidParameter } from '../http/validation.js';
import {
  GrantsService,
  type GrantActionResponse,
  type GrantListResponse,
} from './grants.service.js';

/**
 * API-30 (grant bootstrap R0) dan API-26 (daftar, detail, suspend, resume, revoke). Endpoint
 * `@Authenticated` memeriksa peran dan kepemilikan di `GrantsService`.
 */
@Controller(MANAGEMENT_PREFIX)
export class GrantsController {
  constructor(@Inject(GrantsService) private readonly grants: GrantsService) {}

  @Post('admin/bootstrap-grants')
  @HttpCode(201)
  @RequireRoles('platform_admin')
  bootstrap(
    @CurrentActor() actor: RequestActor,
    @Body() body: unknown,
  ): Promise<BootstrapGrantResponse> {
    return this.grants.bootstrap(actor, parseBody(bootstrapGrantRequestSchema, body));
  }

  @Get('applications/:applicationId/grants')
  @Authenticated()
  list(
    @CurrentActor() actor: RequestActor,
    @Param('applicationId') applicationId: string,
  ): Promise<GrantListResponse> {
    return this.grants.list(actor, parseUuidParameter(applicationId, 'applicationId'));
  }

  @Get('grants/:grantId')
  @Authenticated()
  get(
    @CurrentActor() actor: RequestActor,
    @Param('grantId') grantId: string,
  ): Promise<GrantSummary> {
    return this.grants.get(actor, parseUuidParameter(grantId, 'grantId'));
  }

  @Post('grants/:grantId/suspend')
  @HttpCode(200)
  @Authenticated()
  suspend(
    @CurrentActor() actor: RequestActor,
    @Param('grantId') grantId: string,
    @Body() body: unknown,
  ): Promise<GrantActionResponse> {
    return this.act(actor, grantId, 'suspend', body);
  }

  @Post('grants/:grantId/resume')
  @HttpCode(200)
  @Authenticated()
  resume(
    @CurrentActor() actor: RequestActor,
    @Param('grantId') grantId: string,
    @Body() body: unknown,
  ): Promise<GrantActionResponse> {
    return this.act(actor, grantId, 'resume', body);
  }

  @Post('grants/:grantId/revoke')
  @HttpCode(200)
  @Authenticated()
  revoke(
    @CurrentActor() actor: RequestActor,
    @Param('grantId') grantId: string,
    @Body() body: unknown,
  ): Promise<GrantActionResponse> {
    return this.act(actor, grantId, 'revoke', body);
  }

  private act(
    actor: RequestActor,
    grantId: string,
    action: GrantAction,
    body: unknown,
  ): Promise<GrantActionResponse> {
    const id = parseUuidParameter(grantId, 'grantId');
    return this.grants.transition(actor, id, action, parseBody(grantActionRequestSchema, body));
  }
}
