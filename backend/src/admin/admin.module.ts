import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Category, Order, Product } from '../entities';
import { AdminController } from './admin.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Product, Order, Category]), AuthModule],
  controllers: [AdminController],
})
export class AdminModule {}