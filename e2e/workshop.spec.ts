// Invention Workshop: build a 2-wheel cart by hand, validate it, test-run it in the real engine,
// and round-trip it through a genome JSON file.
import type { Page } from '@playwright/test';
import { test, expect, waitForBoot } from './helpers';

async function openWorkshop(page: Page) {
  await page.goto('./#/workshop?challenge=sprint');
  await waitForBoot(page);
  await expect(page.getByRole('application', { name: /Workshop canvas/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('combobox', { name: 'Challenge' })).toHaveValue('sprint');
  // start from an empty design (a draft may have been restored)
  await page.getByRole('button', { name: 'New design' }).click();
}

/** Click a canvas point given as a fraction of the drawing area. */
async function clickCanvas(page: Page, fx: number, fy: number) {
  const box = (await page.locator('.ed__canvas .cad__svg').boundingBox())!;
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}

async function pickPalette(page: Page, label: string) {
  if (await page.locator('#wst-tab-add').isVisible()) {
    await page.getByRole('tab', { name: 'Add' }).click();
    const grab = page.locator('.ed__grab');
    if ((await grab.getAttribute('aria-expanded')) !== 'true') await grab.click();
    await page.locator('.ws__addtab').getByRole('button', { name: label, exact: true }).click();
    // picking a tool collapses the sheet; wait for the slide-down so the canvas is clickable
    await expect(grab).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(async () => (await page.locator('.ed__side').boundingBox())!.height).toBeLessThan(60);
  } else {
    await page.locator('.ws__palette').getByRole('button', { name: label, exact: true }).click();
  }
}

async function setField(page: Page, label: string, value: string) {
  const input = page.locator('.ed__panel').getByLabel(label, { exact: true });
  await input.fill(value);
  await input.blur();
}

async function openPanel(page: Page, name: string) {
  await page.getByRole('tab', { name }).click();
  const grab = page.locator('.ed__grab');
  if (await grab.isVisible() && (await grab.getAttribute('aria-expanded')) !== 'true') await grab.click();
}

async function snapPoint(page: Page, name: string) {
  const c = page.locator(`circle.wsnap[data-snap="${name}"]`);
  await expect(c).toHaveCount(1);
  const b = (await c.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test('build a two-wheel cart, validate, test-run, export / import', async ({ page }) => {
  test.setTimeout(120_000);
  await openWorkshop(page);

  // chassis
  await pickPalette(page, 'Plate phys');
  await clickCanvas(page, 0.5, 0.4);
  await openPanel(page, 'Inspect');
  await setField(page, 'Width m', '1.2');
  await setField(page, 'Height m', '0.2');
  await setField(page, 'Areal density kg/m²', '120');
  // two wheels
  for (const fx of [0.3, 0.7]) {
    await pickPalette(page, 'Wheel phys');
    await clickCanvas(page, fx, 0.75);
    await openPanel(page, 'Inspect');
    await setField(page, 'Radius m', '0.25');
    await setField(page, 'Areal density kg/m²', '120');
  }
  // revolute joints: chassis bottom corners → wheel centres (wheels snap onto the chassis)
  await pickPalette(page, 'Revolute (hinge / axle) phys');
  for (const [corner, wheel] of [['p1·corner-bl', 'p2·centre'], ['p1·corner-br', 'p3·centre']]) {
    const a = await snapPoint(page, corner);
    await page.mouse.click(a.x, a.y);
    const b = await snapPoint(page, wheel);
    await page.mouse.click(b.x, b.y);
  }
  await page.keyboard.press('Escape');
  // motors on both joints
  for (const j of ['j1', 'j2']) {
    await page.locator('.cad').focus();
    await page.keyboard.press('Escape'); // deselect → machine outline
    await openPanel(page, 'Inspect');
    await page.getByRole('list', { name: 'Machine outline' }).getByRole('button', { name: new RegExp(`^${j} `) }).click();
    await expect(page.locator('.einspector__head')).toContainText(j);
    await page.locator('.ed__panel').getByText('Motorised', { exact: true }).click();
  }

  // drive forwards (+x): the shared constant controller commands −1 (clockwise wheels)
  await page.locator('.cad').focus();
  await page.keyboard.press('Escape');
  await openPanel(page, 'Inspect');
  await page.getByRole('button', { name: /controller c1/ }).click();
  await setField(page, 'value', '-1');

  // validation is clean
  await openPanel(page, 'Check');
  await expect(page.locator('.ed__panel')).toContainText('No problems');
  await expect(page.locator('.ed__bar .ed__valid')).toHaveText('valid');

  // test run in the real engine
  await openPanel(page, 'Test & evolve');
  await page.getByRole('button', { name: 'Evaluate score' }).click();
  await expect(page.locator('.ed__panel .hero-fit__v')).toBeVisible({ timeout: 60_000 });
  const fit = Number(await page.locator('.ed__panel .hero-fit__v').first().textContent());
  expect(Number.isFinite(fit), 'the cart is not disqualified').toBe(true);
  // it drove forwards
  await expect(page.locator('.ed__panel .score__table')).toContainText('Distance travelled');

  // export → import round trip
  await openPanel(page, 'Files');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
  const path = await dl.path();
  await page.getByRole('button', { name: 'New design' }).click();
  await page.locator('.ed__panel input[type=file]').setInputFiles(path!);
  await openPanel(page, 'Check');
  await expect(page.locator('.ed__panel')).toContainText('No problems');
  await expect(page.locator('g.wpart')).toHaveCount(3);
});
