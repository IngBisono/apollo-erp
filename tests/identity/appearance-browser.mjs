import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { appearanceCases, appearanceCoverage, appearanceThemes, appearanceWidths } from './appearance-coverage.mjs';

export function identityAppearance({ page, root, audit, expect }) {
  const parent = resolve(root, 'apps/backoffice/test-results-identity');
  mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(join(parent, 'appearance-'));
  const coverage = appearanceCoverage();
  let writes = 0;
  const observe = request => { if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method())) writes++; };
  page.on('request', observe);
  const pending = new Set(['pending-login', 'pending-logout', 'context-loading', 'administration-loading']);
  return {
    async capture(name, masks = []) {
      if (!Object.hasOwn(appearanceCases, name)) return;
      const state = appearanceCases[name];
      if (coverage.has(state)) return;
      const viewport = page.viewportSize();
      const original = await page.evaluate(() => ({
        scheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
        x: scrollX, y: scrollY,
      }));
      await expect(page.getByRole('combobox', { name: 'Tema de la interfaz' })).toHaveValue('system');
      const status = pending.has(name) ? await page.getByRole('status').innerText() : undefined;
      const before = writes;
      try {
        // Exercise the actual system-preference listener without moving focus,
        // writing preference storage, or extending any production request timeout.
        for (const theme of appearanceThemes) {
          await page.emulateMedia({ colorScheme: theme });
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          for (const width of appearanceWidths) {
            await page.setViewportSize({ width, height: 900 });
            if (status !== undefined) await expect(page.getByRole('status')).toHaveText(status);
            await audit();
            await page.screenshot({ path: join(directory, `${state}-${theme}-${width}.png`), fullPage: true,
              mask: [...masks, page.locator('input:not([type="checkbox"]):not([type="radio"]), textarea, code'),
                page.getByRole('list', { name: 'Códigos de recuperación MFA' })] });
            if (status !== undefined) await expect(page.getByRole('status')).toHaveText(status);
            coverage.record(state, theme, width);
          }
        }
      } finally {
        await page.emulateMedia({ colorScheme: original.scheme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', original.scheme);
        await page.setViewportSize(viewport);
        await page.evaluate(({ x, y }) => scrollTo(x, y), original);
      }
      assert.equal(writes, before, 'Appearance changes cannot dispatch a business mutation');
    },
    complete() {
      assert.ok(writes > 0, 'The request observer must witness real Identity mutations before certifying their absence during appearance changes');
      const result = coverage.complete();
      writeFileSync(join(directory, 'coverage.json'), JSON.stringify({ schemaVersion: 1, ...result }, null, 2) + '\n', { flag: 'wx' });
      page.off('request', observe);
      console.log(`Apollo identity appearance matrix verified: states=${result.states.length}, variants=${result.variants}`);
    },
  };
}
