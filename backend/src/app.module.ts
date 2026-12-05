import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { CatalogModule } from './catalog/catalog.module';
import { dataSourceOptions } from './data-source';
import { OrdersModule } from './orders/orders.module';

@Module({
  imports: [
    // Схема — лише через міграції; міграції застосовуються при старті застосунку.
    TypeOrmModule.forRoot({ ...dataSourceOptions, migrationsRun: true, synchronize: false }),
    AuthModule,
    CatalogModule,
    OrdersModule,
    AdminModule,
  ],
})
export class AppModule {}