import { MigrationInterface, QueryRunner } from 'typeorm';

export class NormalizeEmails1796600000000 implements MigrationInterface {
  name = 'NormalizeEmails1796600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`UPDATE "users" SET "email" = lower(trim("email"))`);
  }

  public async down(): Promise<void> {
  }
}