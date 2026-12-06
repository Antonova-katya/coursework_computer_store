import { MigrationInterface, QueryRunner } from "typeorm";

export class AddOrderItemProductAndPromoForeignKeys1800000000001 implements MigrationInterface {
  name = 'AddOrderItemProductAndPromoForeignKeys1800000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Кожна позиція замовлення має посилатися на наявний товар.
    await queryRunner.query(`
      ALTER TABLE "order_items"
      ADD CONSTRAINT "FK_order_items_product_id"
      FOREIGN KEY ("product_id") REFERENCES "products"("id")
      ON DELETE RESTRICT ON UPDATE NO ACTION
    `);

    // Промокод у замовленні посилається на унікальний код довідника промокодів.
    await queryRunner.query(`
      ALTER TABLE "orders"
      ADD CONSTRAINT "FK_orders_promo_code"
      FOREIGN KEY ("promo_code") REFERENCES "promo_codes"("code")
      ON DELETE RESTRICT ON UPDATE NO ACTION
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "orders" DROP CONSTRAINT "FK_orders_promo_code"`);
    await queryRunner.query(`ALTER TABLE "order_items" DROP CONSTRAINT "FK_order_items_product_id"`);
  }
}