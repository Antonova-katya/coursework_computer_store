import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseIntPipe, Patch, Post, Query, UseGuards, } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsString, IsInt, IsOptional, Min, Max, MinLength, MaxLength, IsBoolean, IsIn, } from 'class-validator';
import { Repository, DataSource } from 'typeorm';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { Category, Order, OrderStatus, Product } from '../entities';
import { PageQuery } from '../common/page-query';

const INT_MAX = 2_147_483_647;
const MAX_PRICE_CENTS = 100_000_000;   // 1 млн грн
const MAX_STOCK = 100_000_000;

class ProductCreateDto {
  @IsString() @MinLength(2) @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsInt() @Min(0) @Max(MAX_PRICE_CENTS) priceCents!: number;
  @IsInt() @Min(0) @Max(MAX_STOCK) stock!: number;
  @IsInt() @Min(1) @Max(INT_MAX) categoryId!: number;
}

class ProductUpdateDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_PRICE_CENTS) priceCents?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(INT_MAX) categoryId?: number;
}

class StockAdjustDto {
  @IsInt() @Min(-10_000_000) @Max(10_000_000) delta!: number;
}

class OrderStatusDto {
  @IsIn(['paid', 'shipped']) status!: 'paid' | 'shipped';
}

class OrdersQueryDto extends PageQuery {
  @IsOptional() @IsIn(['new', 'paid', 'shipped', 'cancelled']) status?: OrderStatus;
}

@Controller('admin')
@UseGuards(JwtAuthGuard)
@Roles('admin')
export class AdminController {
  constructor(
    @InjectRepository(Product) private products: Repository<Product>,
    @InjectRepository(Order) private orders: Repository<Order>,
    @InjectRepository(Category) private categories: Repository<Category>,
    private dataSource: DataSource,
  ) {}

  @Get('products')
  allProducts() {
    return this.products.find({ relations: { category: true }, order: { id: 'ASC' } });
  }

  @Post('products')
  async createProduct(@Body() dto: ProductCreateDto) {
    if (!(await this.categories.exist({ where: { id: dto.categoryId } }))) {
      throw new BadRequestException({
        code: 'VALIDATION',
        fieldErrors: [{ field: 'categoryId', message: 'Категорію не знайдено' }],
      });
    }
    return this.products.save(this.products.create(dto));
  }

  @Patch('products/:id')
  async updateProduct(@Param('id', ParseIntPipe) id: number, @Body() dto: ProductUpdateDto) {
    return this.dataSource.transaction(async (m) => {
      const p = await m
        .createQueryBuilder(Product, 'p')
        .setLock('pessimistic_write')
        .where('p.id = :id', { id })
        .getOne();
      if (!p) throw new NotFoundException();
      if (dto.categoryId !== undefined && !(await m.findOne(Category, { where: { id: dto.categoryId } }))) {
        throw new BadRequestException({
          code: 'VALIDATION',
          fieldErrors: [{ field: 'categoryId', message: 'Категорію не знайдено' }],
        });
      }
      return m.save(Object.assign(p, dto));
    });
  }

  @Post('products/:id/stock')
  async adjustStock(@Param('id', ParseIntPipe) id: number, @Body() dto: StockAdjustDto) {
    return this.dataSource.transaction(async (m) => {
      const p = await m
        .createQueryBuilder(Product, 'p')
        .setLock('pessimistic_write')
        .where('p.id = :id', { id })
        .getOne();
      if (!p) throw new NotFoundException();
      const next = p.stock + dto.delta;
      if (next < 0) {
        throw new ConflictException({ code: 'INSUFFICIENT_STOCK', available: p.stock });
      }
      if (next > MAX_STOCK) {
        throw new BadRequestException({ code: 'STOCK_TOO_LARGE', max: MAX_STOCK });
      }
      await m.update(Product, id, { stock: next });
      return { id, stock: next };
    });
  }

  @Get('orders')
  async allOrders(@Query() q: OrdersQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const [items, total] = await this.orders.findAndCount({
      where: q.status ? { status: q.status } : {},
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return { items, total, page, pageSize };
  }

  @Patch('orders/:id/status')
  async setStatus(@Param('id', ParseIntPipe) id: number, @Body() dto: OrderStatusDto) {
    // Перевірка переходу і запис в одній транзакції з блокуванням рядка замовлення.
    // Без блокування скасування, що виконується паралельно, могло б бути перезаписане.
    return this.dataSource.transaction(async (m) => {
      const o = await m
        .createQueryBuilder(Order, 'o')
        .setLock('pessimistic_write')
        .where('o.id = :id', { id })
        .getOne();
      if (!o) throw new NotFoundException();
      const next: Record<OrderStatus, OrderStatus[]> = {
        new: ['paid'],
        paid: ['shipped'],
        shipped: [],
        cancelled: [],
      };
      if (!next[o.status].includes(dto.status)) {
        throw new ConflictException({ code: 'BAD_TRANSITION', from: o.status });
      }
      await m.update(Order, id, { status: dto.status });
      return { id, status: dto.status };
    });
  }
}