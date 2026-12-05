import { test, expect } from '@playwright/test';

for (const width of [360, 768, 1280]) {
  test.describe(`ширина ${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, isMobile: width < 768, hasTouch: width < 768 });

    const overflow = () =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth;

    test('каталог без горизонтального скролу', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Каталог' })).toBeVisible();
      expect(await page.evaluate(overflow)).toBeLessThanOrEqual(0);
    });

    test('кошик без горизонтального скролу', async ({ page }) => {
      await page.goto('/');
      await page.getByRole('button', { name: /^Кошик/ }).click();
      expect(await page.evaluate(overflow)).toBeLessThanOrEqual(0);
    });
  });
}