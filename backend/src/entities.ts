import {Check, Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn,} from 'typeorm';

export type Role = 'customer' | 'admin';
export type OrderStatus = 'new' | 'paid' | 'shipped' | 'cancelled';

@Entity('categories')
export class Category {
  @PrimaryGeneratedColumn() id!: number;
  @Column({ unique: true }) name!: string;
  @OneToMany(() => Product, (product) => product.category) products!: Product[];
}

// Ціни зберігаємо в копійках (integer), щоб не було похибок float.
// CHECK на рівні БД не дає залишку піти в мінус, навіть якщо код помилиться.
@Entity('products')
@Check('"stock" >= 0')
@Check('"price_cents" >= 0')
export class Product {
  @PrimaryGeneratedColumn() id!: number;
  @Column() title!: string;
  @Column({ type: 'text', default: '' }) description!: string;
  @Column({ name: 'price_cents', type: 'integer' }) priceCents!: number;
  @Column({ type: 'integer' }) stock!: number;
  @Column({ default: true }) active!: boolean;
  @ManyToOne(() => Category, { nullable: false })
  @JoinColumn({ name: 'category_id' })
  category!: Category;
  @Column({ name: 'category_id' }) categoryId!: number;
  @Column({ name: 'image_url', type: 'varchar', nullable: true }) imageUrl!: string | null;
  @OneToMany(() => OrderItem, (item) => item.product) orderItems!: OrderItem[];
}

@Entity('users')
export class User {
  @PrimaryGeneratedColumn() id!: number;
  @Column({ unique: true }) email!: string;
  @Column({ name: 'password_hash' }) passwordHash!: string;
  @Column({ type: 'varchar', default: 'customer' }) role!: Role;
  @OneToMany(() => Order, (order) => order.user) orders!: Order[];
}

@Entity('promo_codes')
export class PromoCode {
  @PrimaryGeneratedColumn() id!: number;
  @Column({ unique: true }) code!: string;
  @Column({ name: 'percent_off', type: 'integer' }) percentOff!: number;
  @Column({ default: true }) active!: boolean;
  @OneToMany(() => Order, (order) => order.promo) orders!: Order[];
}

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn() id!: number;
  @Column({ name: 'user_id' }) userId!: number;
  @ManyToOne(() => User, { nullable: false })
  @JoinColumn({ name: 'user_id' })
  user!: User;
  @Column({ type: 'varchar', default: 'new' }) status!: OrderStatus;
  @Column({ name: 'total_cents', type: 'integer' }) totalCents!: number;
  @Column({ name: 'discount_cents', type: 'integer', default: 0 }) discountCents!: number;
  @Column({ name: 'promo_code', type: 'varchar', nullable: true }) promoCode!: string | null;
  @ManyToOne(() => PromoCode, (promo) => promo.orders, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'promo_code', referencedColumnName: 'code' })
  promo!: PromoCode | null;
  // Ключ ідемпотентності: повторне надсилання з тим самим ключем не створює друге замовлення
  @Column({ name: 'idempotency_key', type: 'varchar', nullable: true, unique: true })
  idempotencyKey!: string | null;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @OneToMany(() => OrderItem, (i) => i.order, { cascade: true, eager: true })
  items!: OrderItem[];
}

// Позиція зберігає знімок назви і ціни на момент оформлення.
// Зміна ціни товару потім не змінює історію замовлень.
@Entity('order_items')
@Check('"qty" > 0')
export class OrderItem {
  @PrimaryGeneratedColumn() id!: number;
  @ManyToOne(() => Order, (o) => o.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: Order;
  @Column({ name: 'product_id' }) productId!: number;
  @ManyToOne(() => Product, (product) => product.orderItems, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id' })
  product!: Product;
  @Column({ name: 'product_title' }) productTitle!: string;
  @Column({ name: 'unit_price_cents', type: 'integer' }) unitPriceCents!: number;
  @Column({ type: 'integer' }) qty!: number;
}