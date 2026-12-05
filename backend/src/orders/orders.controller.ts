import {Query, BadRequestException, Body, Controller, Get, Headers, Param, ParseIntPipe, Post, Req, UseGuards,} from '@nestjs/common';
import { AuthUser, JwtAuthGuard, Roles } from '../auth/guards';
import { CheckoutDto } from './dto';
import { OrdersService } from './orders.service';
import { PageQuery } from '../common/page-query';

@Controller('orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  constructor(private orders: OrdersService) {}

  @Post('checkout')
  @Roles('customer')
  checkout(
    @Req() req: { user: AuthUser },
    @Body() dto: CheckoutDto,
    @Headers('idempotency-key') key?: string,
  ) {
    if (key !== undefined && (key.length === 0 || key.length > 64)) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_INVALID' });
    }
    return this.orders.checkout(req.user.id, dto, key);
  }

  @Get(':id')
  one(@Req() req: { user: AuthUser }, @Param('id', ParseIntPipe) id: number) {
    return this.orders.getMine(req.user.id, id);
  }

  @Post(':id/cancel')
  cancel(@Req() req: { user: AuthUser }, @Param('id', ParseIntPipe) id: number) {
    return this.orders.cancel(id, req.user);
  }

  @Get()
  list(@Req() req: { user: AuthUser }, @Query() q: PageQuery) {
    return this.orders.listMine(req.user.id, q.page, q.pageSize);
  }
}