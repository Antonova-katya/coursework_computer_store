import 'dotenv/config';
import * as bcrypt from 'bcryptjs';
import { DataSource } from 'typeorm';
import { dataSourceOptions } from './data-source';
import { Category, Product, PromoCode, User } from './entities';

// Навчальні дані: ціни і наявність умовні. Паролі демо-акаунтів не є секретами, але мають відповідати політиці довжини.
const ds = new DataSource({ ...dataSourceOptions, synchronize: false });

// Шляхи до фото лежать у frontend/public/img. Застосовується при першому заповненні,
// і при повторному запуску seed (тоді оновлює лише фото).
async function applyPhotos(ds: DataSource) {
  const photos: Record<string, string> = {
    'Ноутбук Demo 14"': '/img/laptop-14.jpg',
    'Ноутбук Demo 16"': '/img/laptop-16.jpg',
    'Ноутбук Demo Mini': '/img/laptop-mini.jpg',
    'Відеокарта Demo 8GB': '/img/gpu.jpg',
    'Процесор Demo 6-core': '/img/cpu.jpg',
    'Оперативна пам’ять Demo 16GB': '/img/ram.jpg',
    'Клавіатура Demo': '/img/keyboard.jpg',
    'Миша Demo': '/img/mouse.jpg',
    'Монітор Demo 27"': '/img/monitor.jpg',
  };
  for (const [title, imageUrl] of Object.entries(photos)) {
    await ds.getRepository(Product).update({ title }, { imageUrl });
  }
}

async function main() {
  await ds.initialize();
  await ds.runMigrations();

  if ((await ds.getRepository(User).count()) > 0) {
    await applyPhotos(ds);
    console.log('Дані вже є: фото оновлено');
    await ds.destroy();
    return;
  }

  const [laptops, parts, periph, monitors] = await ds.getRepository(Category).save(
    ['Ноутбуки', 'Комплектуючі', 'Периферія', 'Монітори'].map((name) => ({ name })),
  );

  await ds.getRepository(Product).save([
    { title: 'Ноутбук Demo 14"', description: 'Навчальна модель', priceCents: 2499900, stock: 5, categoryId: laptops.id, active: true },
    { title: 'Ноутбук Demo 16"', description: 'Немає в наявності', priceCents: 3899900, stock: 0, categoryId: laptops.id, active: true },
    { title: 'Ноутбук Demo Mini', description: 'Остання одиниця', priceCents: 1599900, stock: 1, categoryId: laptops.id, active: true },
    { title: 'Відеокарта Demo 8GB', description: 'Навчальна модель', priceCents: 1899900, stock: 3, categoryId: parts.id, active: true },
    { title: 'Процесор Demo 6-core', description: 'Навчальна модель', priceCents: 899900, stock: 10, categoryId: parts.id, active: true },
    { title: 'Оперативна пам’ять Demo 16GB', description: 'Навчальна модель', priceCents: 189900, stock: 20, categoryId: parts.id, active: true },
    { title: 'Клавіатура Demo', description: 'Навчальна модель', priceCents: 129900, stock: 15, categoryId: periph.id, active: true },
    { title: 'Миша Demo', description: 'Навчальна модель', priceCents: 49900, stock: 30, categoryId: periph.id, active: true },
    { title: 'Монітор Demo 27"', description: 'Навчальна модель', priceCents: 779900, stock: 4, categoryId: monitors.id, active: true },
    { title: 'Знятий з продажу Demo', description: 'Неактивний товар', priceCents: 99900, stock: 2, categoryId: periph.id, active: false },
  ]);

  await applyPhotos(ds);

  // Додаткові товари, щоб демонструвати фільтри і сторінкування
  await ds.getRepository(Product).save(
    Array.from({ length: 20 }, (_, i) => ({
      title: `Тестова миша ${i + 1}`,
      description: 'Для демонстрації пагінації',
      priceCents: 10000 + i * 1000,
      stock: i % 4,
      categoryId: periph.id,
      active: true,
    })),
  );

  await ds.getRepository(PromoCode).save([
    { code: 'SALE10', percentOff: 10, active: true },
    { code: 'OLD50', percentOff: 50, active: false },
  ]);

  await ds.getRepository(User).save([
    { email: 'admin@shop.test', passwordHash: await bcrypt.hash('admin-demo-passphrase-2026', 10), role: 'admin' },
    { email: 'customer@shop.test', passwordHash: await bcrypt.hash('customer-demo-passphrase-2026', 10), role: 'customer' },
  ]);

  console.log('Демо-дані створено');
  await ds.destroy();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});