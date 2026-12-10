// The custom-challenge loop in the real app, with the real engine (no mocks):
// import a user-authored challenge JSON file -> save it -> open it in the Lab -> evolve it for a few
// generations -> stop -> export it again and check the downloaded JSON round-trips.
// A hostile file must be rejected visibly and must never reach "My challenges".
import { readFile, writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { test, expect, waitForBoot } from './helpers';

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) <= 760;

const NEW_ID = 'dash-lite-e2e';
const NEW_TITLE = 'Dash Lite (e2e)';
const NEW_THRESHOLD = 12; // the shipped sprint.json asks for 20 m

/** Loads docs/examples/sprint.json and turns it into a genuinely new challenge: new id, title, text and a 12 m goal. */
async function makeUserChallenge(): Promise<Record<string, unknown>> {
  const raw = await readFile(`${process.cwd()}/docs/examples/sprint.json`, 'utf8');
  const spec = JSON.parse(raw) as Record<string, any>;
  spec.id = NEW_ID;
  spec.title = NEW_TITLE;
  spec.summary = 'Reach 12 m across flat ground in 20 seconds (a shorter dash than the shipped Sprint).';
  spec.description = 'A user-authored variant of Sprint: the same track, but the goal is 12 m instead of 20 m.';
  spec.author = 'e2e';
  spec.success.args[1] = NEW_THRESHOLD;
  return spec;
}

/** Hand a file to the editor's "Import a challenge file" input (a hidden <input type=file>). */
async function importFile(page: Page, path: string) {
  await page.locator('.estart__card--import input[type=file]').setInputFiles(path);
}

/**
 * Opens the editor on a fresh page: no challenge is open yet, so the start screen (the "My challenges"
 * list) is the landing. `.estart` is the start screen itself; the "Challenge editor" heading alone is not
 * enough, because the lazy-loading fallback shows the same heading before the screen is mounted.
 */
async function openEditorList(page: Page) {
  await page.goto('./#/editor');
  await waitForBoot(page);
  await expect(page.locator('.estart')).toBeVisible({ timeout: 20_000 });
}

/**
 * Plain navigation back to the editor after the Lab (the nav's "Editor" route). The editor session
 * keeps the open challenge, so its workspace is the landing; the list is reached from the header.
 */
async function returnToEditor(page: Page) {
  await page.goto('./#/editor');
  await expect(page.locator('.ed__title strong')).toHaveText(NEW_TITLE, { timeout: 20_000 });
  await page.getByRole('button', { name: 'Back to challenge list' }).click();
  await expect(page.locator('.estart')).toBeVisible({ timeout: 20_000 });
}

/** Desktop: the Share tab is a side-panel tab; on a phone the bottom sheet must be expanded first. */
async function openEditorPanel(page: Page, name: string) {
  await page.getByRole('tab', { name, exact: true }).click();
  const grab = page.locator('.ed__grab');
  if (await grab.isVisible() && (await grab.getAttribute('aria-expanded')) !== 'true') await grab.click();
  await expect(page.locator('.ed__panel')).toBeVisible();
}

function labPanel(page: Page, name: 'Candidate' | 'Setup') {
  return isMobile(page)
    ? page.getByRole('tablist', { name: 'Lab panels' }).getByRole('tab', { name: name === 'Candidate' ? 'Candidate' : 'Setup' })
    : page.getByRole('tablist', { name: 'Side panel' }).getByRole('tab', { name });
}

const statusBox = (page: Page) => page.locator('.labbar [role=status]');

async function generation(page: Page): Promise<number> {
  const m = /gen\s+(\d+)/.exec((await statusBox(page).textContent()) ?? '');
  return m ? Number(m[1]) : -1;
}

test.describe('custom challenge loop', () => {
  test.describe.configure({ timeout: 240_000 });

  test('import a challenge file, evolve it in the Lab, stop, export and round-trip', async ({ page, issues }, testInfo) => {
    // (a) author the file on disk and import it through the app's file input
    const spec = await makeUserChallenge();
    const file = testInfo.outputPath('dash-lite-e2e.challenge.json');
    await writeFile(file, JSON.stringify(spec, null, 2));
    await openEditorList(page);
    await importFile(page, file);
    await expect(page.locator('.ed__title strong')).toHaveText(NEW_TITLE, { timeout: 20_000 });
    await expect(page.locator('.ed__bar .ed__valid')).toHaveText(/^valid/);

    // save it to My challenges
    await page.getByRole('button', { name: 'Save to My challenges' }).first().click();
    await expect(page.locator('.ed__title .badge')).toHaveText('saved');

    // (b) it appears in the list, and is opened in the Lab through "Solve in Lab"
    await page.getByRole('button', { name: 'Back to challenge list' }).click();
    await expect(page.locator('.estart__list')).toContainText(NEW_TITLE);
    await expect(page.locator('.estart__list')).toContainText(NEW_ID);
    await page.locator('.estart__item', { hasText: NEW_TITLE }).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.locator('.ed__title strong')).toHaveText(NEW_TITLE);
    await openEditorPanel(page, 'Save & share');
    await page.getByRole('button', { name: 'Solve in Lab', exact: true }).click();
    // the Lab consumes the ?challenge= query and lands on #/lab with the challenge selected
    await expect(page).toHaveURL(/#\/lab/, { timeout: 20_000 });
    await expect(page.getByLabel('Challenge', { exact: true })).toHaveValue(NEW_ID, { timeout: 20_000 });

    // (c) start real evolution with a small population (the lab spec's pattern) and let it run
    await labPanel(page, 'Setup').click();
    await page.getByLabel('Population size').fill('16');
    await expect(page.getByLabel('Population size')).toHaveValue('16');
    const robust = page.getByRole('switch', { name: 'Robust evaluation' });
    if ((await robust.getAttribute('aria-checked')) === 'true') await robust.click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(statusBox(page)).toHaveAttribute('data-status', 'running', { timeout: 30_000 });
    await expect.poll(() => generation(page), { timeout: 150_000, intervals: [250] }).toBeGreaterThanOrEqual(2);

    await labPanel(page, 'Candidate').click();
    const best = page.locator('.hero-fit .hero-fit__v');
    await expect(page.locator('.hero-fit')).toContainText('Best so far', { timeout: 30_000 });
    // a finite, displayed best-fitness value (fmtFit prints a plain decimal number)
    await expect.poll(async () => (await best.textContent())?.trim() ?? '', { timeout: 60_000, intervals: [300] })
      .toMatch(/^-?\d+(\.\d+)?$/);
    const shown = Number((await best.textContent())!.trim());
    expect(Number.isFinite(shown)).toBe(true);

    // (d) stop
    if (isMobile(page)) await labPanel(page, 'Setup').click();
    await page.getByRole('button', { name: 'Stop', exact: true }).filter({ visible: true }).first().click();
    await expect(statusBox(page)).toHaveAttribute('data-status', 'stopped', { timeout: 30_000 });
    const stoppedAt = await generation(page);
    expect(stoppedAt).toBeGreaterThanOrEqual(2);

    // (e) export it again from the editor and check the JSON round-trips
    await returnToEditor(page);
    await page.locator('.estart__item', { hasText: NEW_TITLE }).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.locator('.ed__title strong')).toHaveText(NEW_TITLE);
    await openEditorPanel(page, 'Save & share');
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export JSON', exact: true }).click(),
    ]);
    const exported = JSON.parse(await readFile((await dl.path())!, 'utf8')) as Record<string, any>;
    expect(exported.id).toBe(NEW_ID);
    expect(exported.title).toBe(NEW_TITLE);
    expect(exported.success.args[1]).toBe(NEW_THRESHOLD);
    // the export is again a valid challenge: re-importing it through the same file input is accepted
    const again = testInfo.outputPath('dash-lite-e2e.roundtrip.json');
    await writeFile(again, JSON.stringify(exported, null, 2));
    await page.getByRole('button', { name: 'Back to challenge list' }).click();
    await importFile(page, again);
    await expect(page.locator('.ed__title strong')).toHaveText(NEW_TITLE, { timeout: 20_000 });
    await expect(page.locator('.ed__bar .ed__valid')).toHaveText(/^valid/);
    await expect(page.getByRole('dialog', { name: 'This file is not a valid challenge' })).toHaveCount(0);

    expect(issues.pageErrors, 'uncaught page errors').toEqual([]);
  });

  test('a hostile challenge file is rejected visibly and never reaches My challenges', async ({ page }, testInfo) => {
    const spec = await makeUserChallenge();
    spec.id = 'hostile-e2e';
    spec.title = 'Hostile<img src=x onerror="window.__pwned=1">';
    // an unknown expression function in an objective (not part of the expression language)
    const objectives = spec.objectives as Array<{ expr: unknown }>;
    objectives[0].expr = { op: 'exec', args: [{ op: 'measure', name: 'minX' }] };
    // a prototype-pollution payload: the JSON text carries a literal "__proto__" key
    const text = JSON.stringify(spec, null, 2).replace(/^\{/, '{\n  "__proto__": { "polluted": "yes" },');
    const file = testInfo.outputPath('hostile.challenge.json');
    await writeFile(file, text);

    await openEditorList(page);
    await importFile(page, file);

    const dlg = page.getByRole('dialog', { name: 'This file is not a valid challenge' });
    await expect(dlg).toBeVisible({ timeout: 20_000 });
    // two "Close" controls (icon + footer button); the footer one is last
    await dlg.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(dlg).toHaveCount(0);

    // nothing from the file was saved or opened
    await expect(page.locator('.estart')).not.toContainText('hostile-e2e');
    await expect(page.locator('.estart')).not.toContainText('Hostile');
    await expect(page.locator('.estart__item')).toHaveCount(0);
    // no injected markup, no prototype pollution, no script effects
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned ?? null)).toBeNull();
    expect(await page.evaluate(() => 'polluted' in Object.prototype)).toBe(false);
    expect(await page.locator('img[src="x"]').count()).toBe(0);
  });
});
