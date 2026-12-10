// M2 regression (docs/reviews/SECURITY_DEPLOYMENT_REVIEW.md): a crafted backup whose invention has
// `summary: {}` used to blank the whole app on #/gallery (TypeError, no error boundary), also after
// reload. Now the import rebuilds the summary field by field, the Gallery sanitises what it reads,
// and a crash in one screen is contained by a per-route error boundary.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect, expectClean, waitForBoot } from './helpers';

const CRAFTED = fileURLToPath(new URL('../src/persist/fixtures/crafted-backup-empty-summary.json', import.meta.url));

test('the crafted backup imports and the Gallery renders it — also after a reload', async ({ page, issues }) => {
  await page.goto('./#/settings');
  await waitForBoot(page);
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible({ timeout: 20_000 });
  await page.locator('input[type=file][accept*="json"]').setInputFiles(CRAFTED);
  await expect(page.locator('.toast')).toContainText('Imported 1 inventions', { timeout: 10_000 });

  await page.goto('./#/gallery');
  const card = page.locator('li.gal');
  await expect(card).toHaveCount(1, { timeout: 20_000 });
  await expect(card.getByLabel('Invention name')).toHaveValue('evil');
  await expect(card.locator('.gal__stats')).toContainText('Parts');
  await page.reload();
  await expect(page.locator('li.gal')).toHaveCount(1, { timeout: 20_000 });
  // the app shell is still there (the tree was not unmounted): the navigation on desktop, its
  // drawer button on mobile, plus the screen's own heading
  await expect(page.getByRole('navigation', { name: 'Main' }).or(page.getByRole('button', { name: 'Open navigation' })).first()).toBeAttached();
  await expect(page.getByRole('heading', { name: 'Gallery', level: 1 })).toBeVisible();
  expect(issues.pageErrors).toEqual([]);
  expectClean(issues);
});

test('records written straight into IndexedDB (bypassing import) cannot blank the Gallery', async ({ page, issues }) => {
  await page.goto('./#/gallery');
  await waitForBoot(page);
  await expect(page.getByRole('heading', { name: 'Gallery', level: 1 })).toBeVisible({ timeout: 20_000 });
  const crafted = JSON.parse(readFileSync(CRAFTED, 'utf8'));
  const good = crafted.inventions[0];
  // what an older build, devtools or another page of a shared *.github.io origin could store
  const rows = [
    { ...good, id: 'raw-1', summary: {} },
    { ...good, id: 'raw-2', summary: { fitness: { o: 1 }, physical: 'x', success: 'yes', objectives: { a: { nested: 1 } } }, lineage: 'no', tags: [{}], createdAt: 'never' },
    { ...good, id: 'raw-3', summary: undefined, name: { evil: true } },
    { id: 'raw-4', genome: { junk: true } },
  ];
  await page.evaluate(async (records) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('invention-machine');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('inventions', 'readwrite');
      for (const rec of records) tx.objectStore('inventions').put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, rows);
  await page.reload();
  await expect(page.locator('li.gal')).toHaveCount(3, { timeout: 20_000 });
  await expect(page.getByText('1 stored record is unreadable')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('[object Object]');
  expectClean(issues);
});
