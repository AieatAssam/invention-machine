// Toast placement on phones: the service worker's first-install "Ready to work offline." toast (and every other
// toast) must not cover the machine drawing or the lab's bottom tab bar, must dismiss itself, and must have a
// keyboard-reachable dismiss button inside an always-mounted role=status live region.
import type { Locator, Page } from '@playwright/test';
import { test, expect, expectClean, waitForBoot } from './helpers';

/** Mirrors TOAST_MS in src/app/state/uiStore.ts. */
const TOAST_MS = 4000;

type Box = { x: number; y: number; width: number; height: number };
const intersects = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Bounding boxes of the visible elements the toast must stay clear of. */
async function keepClear(page: Page): Promise<{ name: string; box: Box }[]> {
  const out: { name: string; box: Box }[] = [];
  const add = async (name: string, loc: Locator) => {
    if (!(await loc.isVisible())) return;
    const box = await loc.boundingBox();
    if (box && box.width > 0 && box.height > 0) out.push({ name, box });
  };
  await add('viewport sheet', page.locator('.lab__view .sheet').first());
  await add('viewport canvas', page.locator('.lab__view canvas').first());
  await add('bottom tab bar', page.locator('.mtabs').first());
  await add('lab header', page.locator('.labbar').first());
  return out;
}

async function expectToastClear(page: Page, toast: Locator) {
  const tb = await toast.boundingBox();
  expect(tb, 'toast has a box').not.toBeNull();
  const regions = await keepClear(page);
  expect(regions.map((r) => r.name)).toEqual(expect.arrayContaining(['viewport sheet']));
  for (const r of regions) expect(intersects(tb!, r.box), `toast ${JSON.stringify(tb)} overlaps the ${r.name} ${JSON.stringify(r.box)}`).toBe(false);
  // stays inside the screen
  const vp = page.viewportSize()!;
  expect(tb!.x).toBeGreaterThanOrEqual(0);
  expect(tb!.x + tb!.width).toBeLessThanOrEqual(vp.width + 0.5);
  expect(tb!.y + tb!.height).toBeLessThanOrEqual(vp.height + 0.5);
}

test.describe('toast', () => {
  test('offline-ready toast stays clear of the drawing and tab bar, auto-dismisses, and can be dismissed by keyboard', async ({ page, issues }) => {
    await page.goto('./#/lab');
    await waitForBoot(page);
    const host = page.locator('.toast-host');
    const toast = page.locator('.toast');

    // 1. the first service-worker install announces offline readiness
    await expect(toast).toContainText('Ready to work offline', { timeout: 30_000 });
    await expect(host).toHaveAttribute('role', 'status');
    await expectToastClear(page, toast);
    await expect(page.getByRole('button', { name: 'Dismiss notification' })).toBeVisible();
    // …and goes away by itself (nothing hovers or focuses it here)
    await expect(toast).toBeHidden({ timeout: TOAST_MS + 3000 });
    await expect(host, 'the live region stays mounted for the next message').toBeAttached();

    // 2. any other toast: same placement; the dismiss button works from the keyboard
    await page.goto('./#/lab?challenge=__no_such_challenge__');
    await expect(toast).toContainText('Unknown challenge', { timeout: 15_000 });
    await expectToastClear(page, toast);
    const dismiss = page.getByRole('button', { name: 'Dismiss notification' });
    await dismiss.focus();
    await page.waitForTimeout(TOAST_MS + 500); // focus holds the toast open past its timeout
    await expect(toast).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(toast).toBeHidden({ timeout: 1000 });
    await expect(page.locator('#main')).toBeFocused();

    expectClean(issues);
  });
});
