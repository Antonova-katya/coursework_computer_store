import 'dotenv/config';
import { DataSource, DataSourceOptions } from 'typeorm';
import { Category, Order, OrderItem, Product, PromoCode, User } from './entities';

// Єдина конфігурація БД для застосунку, seed і CLI міграцій.
// Схему створюють лише міграції.
export const dataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USER ?? 'shop',
  password: process.env.DB_PASSWORD ?? 'shop',
  database: process.env.DB_NAME ?? 'shop',
  entities: [Category, Product, User, PromoCode, Order, OrderItem],
  migrations: [`${__dirname}/migrations/*.{ts,js}`],
  synchronize: false,
};

// Експорт за замовчуванням потрібен для TypeORM CLI .
export default new DataSource(dataSourceOptions);