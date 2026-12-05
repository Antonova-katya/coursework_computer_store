import { INestApplication, ValidationPipe } from '@nestjs/common';

// Спільні налаштування для застосунку і для тестів.
// forbidNonWhitelisted: якщо браузер надішле зайве поле (наприклад, ціну), запит відхиляється з 400.
export function configureApp(app: INestApplication): INestApplication {
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableCors({ origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173' });
  return app;
}