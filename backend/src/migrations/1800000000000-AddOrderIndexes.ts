import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOrderIndexes1800000000000 implements MigrationInterface {
  name = 'AddOrderIndexes1800000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders (user_id, created_at DESC)`);
    await q.query(`CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders (status, created_at DESC)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS idx_orders_status_created`);
    await q.query(`DROP INDEX IF EXISTS idx_orders_user_created`);
  }
}