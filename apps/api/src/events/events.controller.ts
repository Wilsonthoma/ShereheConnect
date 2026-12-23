import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { EventsService } from './events.service';
import { EventFilterDto } from './dto/event-filter.dto';

@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=15, stale-while-revalidate=60')
  async list(@Query() filter: EventFilterDto) {
    return this.events.findLive(filter);
  }

  @Get(':slug')
  @Header('Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
  async detail(@Param('slug') slug: string) {
    return this.events.findBySlug(slug);
  }
}