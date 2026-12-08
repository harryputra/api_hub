import { Controller, Get } from '@nestjs/common';

@Controller('api/health')
export class HealthController {
  /** Data dibangkitkan saat start, jadi layanan siap begitu menerima request. */
  @Get()
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
