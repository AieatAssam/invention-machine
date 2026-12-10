// Visual Challenge Editor: author a challenge on the canvas, score it with the objectives builder,
// round-trip the JSON source with live validation, save it, test it in the real engine, and share
// it as a link (which opens behind a preview/confirm dialog).
import type { Page } from '@playwright/test';
import { test, expect, waitForBoot } from './helpers';

const canvas = (page: Page) => page.locator('.ed__canvas .cad__svg');

async function pickTool(page: Page, label: string) {
  await page.getByRole('navigation', { name: 'Drawing tools' }).getByRole('button', { name: label, exact: true }).click();
  // on a phone the sheet collapses when a tool is chosen; wait for it before touching the canvas
  const grab = page.locator('.ed__grab');
  if (await grab.isVisible()) {
    await expect(grab).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(async () => (await page.locator('.ed__side').boundingBox())!.height).toBeLessThan(60);
  }
}

/** Drag across the canvas between two points given as fractions of the drawing area. */
async function dragCanvas(page: Page, from: [number, number], to: [number, number]) {
  const b = (await canvas(page).boundingBox())!;
  await page.mouse.move(b.x + b.width * from[0], b.y + b.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * (from[0] + to[0]) / 2, b.y + b.height * (from[1] + to[1]) / 2, { steps: 4 });
  await page.mouse.move(b.x + b.width * to[0], b.y + b.height * to[1], { steps: 4 });
  await page.mouse.up();
}

async function openPanel(page: Page, name: string) {
  await page.getByRole('tab', { name, exact: true }).click();
  const grab = page.locator('.ed__grab');
  if (await grab.isVisible() && (await grab.getAttribute('aria-expanded')) !== 'true') await grab.click();
  await expect(page.locator('.ed__panel')).toBeVisible();
}

const panel = (page: Page) => page.locator('.ed__panel');
const validity = (page: Page) => page.locator('.ed__bar .ed__valid');

test('author, validate, save, test and share a challenge', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('./#/editor?new');
  await waitForBoot(page);
  await expect(page.getByRole('application', { name: 'Challenge world canvas' })).toBeVisible({ timeout: 20_000 });
  await expect(validity(page)).toHaveText(/^valid/);

  // ── canvas: a terrain step and a target region ──
  await pickTool(page, 'Terrain box');
  await dragCanvas(page, [0.62, 0.58], [0.74, 0.66]);
  await expect(page.locator('.etoast')).toContainText('Added terrain');
  await pickTool(page, 'Region: target');
  await dragCanvas(page, [0.8, 0.35], [0.9, 0.5]);
  await expect(page.locator('.etoast')).toContainText('Added target region');
  const goal = /Added target region (\S+)\./.exec((await page.locator('.etoast').textContent()) ?? '')![1];
  // the new region is selected in the inspector
  await openPanel(page, 'Inspect');
  await expect(panel(page)).toContainText(goal);

  // ── scoring: objective from a plain-language template ──
  await openPanel(page, 'Scoring');
  const builder = panel(page).getByRole('group', { name: 'Template builder' }).first();
  await builder.getByLabel('Template', { exact: true }).selectOption({ label: 'Entity reaches region' });
  await builder.getByLabel('Region', { exact: true }).selectOption(goal);
  await builder.getByRole('button', { name: 'Add objective' }).click();
  await expect(panel(page).locator('.olist').first()).toContainText(goal);
  await expect(validity(page)).toHaveText(/^valid/);

  // ── brief ──
  await openPanel(page, 'Brief');
  await panel(page).getByLabel('Title', { exact: true }).fill('E2E Step Run');
  await panel(page).getByLabel('Id', { exact: true }).fill('e2e-step-run');
  await expect(page.locator('.ed__title strong')).toHaveText('E2E Step Run');

  // ── JSON source: live validation both ways ──
  await openPanel(page, 'JSON');
  const src = panel(page).getByLabel('Challenge JSON source');
  await expect(panel(page).locator('.jsonpanel__status')).toContainText('In sync');
  const good = await src.inputValue();
  expect(JSON.parse(good).id).toBe('e2e-step-run');
  await src.fill(good.slice(0, -3));
  await expect(panel(page).locator('.jsonpanel__status')).toContainText('JSON syntax');
  // a semantic error: an objective pointing at a region that does not exist
  const bad = JSON.parse(good);
  bad.objectives[bad.objectives.length - 1].expr.region = 'nowhere';
  await src.fill(JSON.stringify(bad, null, 2));
  await expect(validity(page)).toHaveText(/error/);
  await expect(panel(page).locator('.issues')).toContainText('nowhere');
  // the visual side follows the text: fix it via undo-free text edit
  await src.fill(good);
  await expect(panel(page).locator('.jsonpanel__status')).toContainText('In sync');
  await expect(validity(page)).toHaveText(/^valid/);

  // ── save to My challenges ──
  await page.getByRole('button', { name: 'Save to My challenges' }).first().click();
  await expect(page.locator('.ed__title .badge')).toHaveText('saved');

  // ── test in the real engine: empty machine ──
  await openPanel(page, 'Test');
  await panel(page).locator('.etest').first().getByRole('button', { name: 'Evaluate', exact: true }).click();
  await expect(panel(page).locator('.etest').first().locator('.score__table, .hero-fit__v').first()).toBeVisible({ timeout: 60_000 });
  // the empty-machine baseline is a real score of the world alone, not a disqualification (review M4)
  await expect(panel(page).locator('.etest').first().locator('.hero-fit__v')).not.toHaveText('DQ');
  await expect(panel(page).locator('.etest').first().locator('.notice--bad')).toHaveCount(0);

  // ── share: export JSON and a link ──
  await openPanel(page, 'Save & share');
  const [dl] = await Promise.all([page.waitForEvent('download'), panel(page).getByRole('button', { name: 'Export JSON' }).click()]);
  const exported = JSON.parse(await (await import('node:fs/promises')).readFile((await dl.path())!, 'utf8'));
  expect(exported.id).toBe('e2e-step-run');
  await panel(page).getByRole('button', { name: 'Create link' }).click();
  const link = await panel(page).getByRole('textbox', { name: 'Share link' }).inputValue();
  expect(link).toContain('#/editor?c=');

  // ── back to the list: it is in My challenges ──
  await page.getByRole('button', { name: 'Back to challenge list' }).click();
  await expect(page.getByRole('heading', { name: 'Challenge editor' })).toBeVisible();
  await expect(page.locator('.estart__list')).toContainText('E2E Step Run');

  // ── opening the shared link asks first, then loads the decoded challenge ──
  await page.goto(link);
  const dlg = page.getByRole('dialog', { name: 'Open a shared challenge?' });
  await expect(dlg).toBeVisible({ timeout: 20_000 });
  await expect(dlg).toContainText('E2E Step Run');
  await dlg.getByRole('button', { name: 'Preview in editor' }).click();
  await expect(page.locator('.ed__title strong')).toHaveText('E2E Step Run');
  await expect(validity(page)).toHaveText(/^valid/);
  // the fragment was consumed (no payload left in the address bar)
  expect(page.url()).not.toContain('?c=');
});

test('a tampered share link is rejected safely', async ({ page }) => {
  await page.goto('./#/editor?c=not-a-real-payload');
  await waitForBoot(page);
  await expect(page.getByRole('dialog', { name: /not contain a valid challenge/ })).toBeVisible({ timeout: 20_000 });
});
