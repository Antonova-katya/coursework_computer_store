import {Controller, Get, NotFoundException, Param, ParseIntPipe, Query, } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { Repository } from 'typeorm';
import { Category, Product } from '../entities';

class ListQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2_147_483_647) category?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(20_000_000) minPrice?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(20_000_000) maxPrice?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean() inStock?: boolean;
  @IsOptional() @IsIn(['price_asc', 'price_desc', 'title']) sort?: 'price_asc' | 'price_desc' | 'title';
}

function escapeLike(v: string): string {
  return v.replace(/[\\%_]/g, (c) => "\\" + c);
}

const SORTS = {
  price_asc: ['p.priceCents', 'ASC'],
  price_desc: ['p.priceCents', 'DESC'],
  title: ['p.title', 'ASC'],
} as const;

@Controller()
export class CatalogController {
  constructor(
    @InjectRepository(Product) private products: Repository<Product>,
    @InjectRepository(Category) private categories: Repository<Category>,
  ) {}

  @Get('categories')
  listCategories() {
    return this.categories.find({ order: { name: 'ASC' } });
  }

  @Get('products')
  async list(@Query() q: ListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 9;
    const qb = this.products
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.category', 'c')
      .where('p.active = :active', { active: true });

    if (q.q) qb.andWhere("(p.title ILIKE :q ESCAPE '\\' OR p.description ILIKE :q ESCAPE '\\')", { q: `%${escapeLike(q.q)}%` });
    if (q.category) qb.andWhere('c.id = :cat', { cat: q.category });
    if (q.minPrice !== undefined) qb.andWhere('p.priceCents >= :min', { min: Math.round(q.minPrice * 100) });
    if (q.maxPrice !== undefined) qb.andWhere('p.priceCents <= :max', { max: Math.round(q.maxPrice * 100) });
    if (q.inStock) qb.andWhere('p.stock > 0');

    const [field, dir] = SORTS[q.sort ?? 'title'];
    const [items, total] = await qb
      .orderBy(field, dir)
      .addOrderBy('p.id', 'ASC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();

    return { items, total, page, pageSize };
  }

  @Get('products/:id')
  async one(@Param('id', ParseIntPipe) id: number) {
    const p = await this.products.findOne({ where: { id, active: true }, relations: { category: true } });
    if (!p) throw new NotFoundException();
    return p;
  }
}