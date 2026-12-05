import {BadRequestException, ConflictException, Injectable, NotFoundException,} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { AuthUser } from '../auth/guards';
import { Order, OrderItem, Product, PromoCode } from '../entities';
import { CheckoutDto } from './dto';

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order) private orders: Repository<Order>,
    private dataSource: DataSource,
  ) {}

  async checkout(userId: number, dto: CheckoutDto, idempotencyKey?: string): Promise<Order> {
    if (idempotencyKey) {
      const prev = await this.orders.findOne({ where: { idempotencyKey } });
      if (prev) return this.ownOrConflict(prev, userId); // повторне надсилання
    }
    try {
      return await this.dataSource.transaction((m) => this.createOrder(m, userId, dto, idempotencyKey));
    } catch (e: any) {
      // два однакові запити з одним ключем одночасно: переможець уже створив замовлення
      if (e?.code === '23505' && idempotencyKey) {
        const winner = await this.orders.findOne({ where: { idempotencyKey } });
        if (winner) return this.ownOrConflict(winner, userId);
      }
      if (e?.code === '23514') throw new ConflictException({ code: 'INSUFFICIENT_STOCK' });
      throw e;
    }
  }

  // Ключ, що належить іншому користувачу, не розкриває чужого замовлення і не повертає його.
  private ownOrConflict(order: Order, userId: number): Order {
    if (order.userId !== userId) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_CONFLICT' });
    return order;
  }

  private async createOrder(
    m: EntityManager,
    userId: number,
    dto: CheckoutDto,
    idempotencyKey?: string,
  ): Promise<Order> {
    // 1. Зводимо дубльовані позиції і беремо в порядку зростання id (щоб уникнути deadlock).
    // Для кожного товару зберігаємо всі ціни з кошика: якщо два рядки мають різні ціни, перевіряємо обидві.
    const wanted = new Map<number, { qty: number; seenPrices: Set<number> }>();
    for (const it of dto.items) {
      const cur = wanted.get(it.productId);
      const seenPrices = cur?.seenPrices ?? new Set<number>();
      seenPrices.add(it.seenPriceCents);
      wanted.set(it.productId, { qty: (cur?.qty ?? 0) + it.qty, seenPrices });
    }
    const ids = [...wanted.keys()].sort((a, b) => a - b);

    // 2. Блокуємо рядки товарів. Другий покупець на останню одиницю чекає тут.
    const products = await m.find(Product, {
      where: { id: In(ids) },
      lock: { mode: 'pessimistic_write' },
      order: { id: 'ASC' },
    });
    const byId = new Map(products.map((p) => [p.id, p]));

        // 3a. Доступність і ціни: збираємо всі зміни, жодних змін у БД ще немає
    const priceChanges: { productId: number; currentPriceCents: number }[] = [];
    for (const id of ids) {
      const w = wanted.get(id)!;
      const p = byId.get(id);
      if (!p || !p.active) throw new ConflictException({ code: 'PRODUCT_UNAVAILABLE', productId: id });
      if ([...w.seenPrices].some((seen) => seen !== p.priceCents)) {
        priceChanges.push({ productId: id, currentPriceCents: p.priceCents });
      }
    }
    if (priceChanges.length > 0) {
      throw new ConflictException({ code: 'PRICE_CHANGED', changes: priceChanges });
    }

    // 3b. Залишок і сума, рахуємо з ціни БД, а не з браузера
    let subtotal = 0;
    const lines: OrderItem[] = [];
    for (const id of ids) {
      const w = wanted.get(id)!;
      const p = byId.get(id)!;
      if (p.stock < w.qty) {
        throw new ConflictException({ code: 'INSUFFICIENT_STOCK', productId: id, available: p.stock });
      }
      subtotal += p.priceCents * w.qty;
      p.stock -= w.qty;
      lines.push(
        m.create(OrderItem, {
          productId: p.id,
          productTitle: p.title,
          unitPriceCents: p.priceCents, // знімок ціни
          qty: w.qty,
        }),
      );
    }
    await m.save(products);

    // 4. Промокод: перевіряємо на сервері
    let discount = 0;
    let promoCode: string | null = null;
    if (dto.promoCode) {
      const code = dto.promoCode.trim().toUpperCase();
      const promo = await m.findOne(PromoCode, { where: { code, active: true } });
      if (!promo) throw new BadRequestException({ code: 'PROMO_INVALID' });
      discount = Math.floor((subtotal * promo.percentOff) / 100);
      promoCode = promo.code;
    }

    const order = m.create(Order, {
      userId,
      status: 'new',
      totalCents: subtotal - discount,
      discountCents: discount,
      promoCode,
      idempotencyKey: idempotencyKey ?? null,
      items: lines,
    });
    return m.save(order);
  }

  // Скасування: покупець — лише новий заказ; адмін — новий або оплачений. Залишок повертається.
  async cancel(orderId: number, actor: AuthUser) {
    return this.dataSource.transaction(async (m) => {
      const order = await m
        .createQueryBuilder(Order, 'o')
        .setLock('pessimistic_write')
        .where('o.id = :id', { id: orderId })
        .getOne();
      if (!order || (actor.role !== 'admin' && order.userId !== actor.id)) {
        throw new NotFoundException();
      }
      const allowed = actor.role === 'admin' ? ['new', 'paid'] : ['new'];
      if (!allowed.includes(order.status)) {
        throw new ConflictException({ code: 'NOT_CANCELLABLE', status: order.status });
      }

      const items = await m.find(OrderItem, { where: { order: { id: orderId } } });
      const products = await m.find(Product, {
        where: { id: In(items.map((i) => i.productId)) },
        lock: { mode: 'pessimistic_write' },
        order: { id: 'ASC' },
      });
      for (const p of products) {
        p.stock += items.filter((i) => i.productId === p.id).reduce((s, i) => s + i.qty, 0);
      }
      await m.save(products);
      await m.update(Order, orderId, { status: 'cancelled' });
      return { id: orderId, status: 'cancelled' as const };
    });
  }

  async listMine(userId: number, page = 1, pageSize = 20) {
    const [items, total] = await this.orders.findAndCount({
      where: { userId },
      order: { createdAt: 'DESC', id: 'DESC' },   // стабільний порядок
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return { items, total, page, pageSize };
  }

  async getMine(userId: number, id: number) {
    const o = await this.orders.findOne({ where: { id, userId } });
    if (!o) throw new NotFoundException();
    return o;
  }
}