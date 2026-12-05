import * as dotenv from 'dotenv';

// Виконується перед кожним тестовим файлом. Тести ніколи не пишуть у базу розробки:
// використовується TEST_DB_NAME (за замовчуванням shop_test). 
dotenv.config();
process.env.DB_NAME = process.env.TEST_DB_NAME ?? 'shop_test';
