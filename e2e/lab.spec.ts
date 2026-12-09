// Lab user flows. These depend on UI that is still being built (src/app, src/editor);
// they are declared now so the intended coverage is visible, and marked fixme.
// When implementing, prefer role/label selectors (getByRole/getByLabel) over CSS.
import { test, expect, waitForBoot } from './helpers';

test.describe('lab flows (pending UI)', () => {
  test.fixme('pick a challenge, start evolution, see generations advance, pause/cancel', async ({ page }) => {
    // TODO(app): challenge picker + run controls. Expect: generation counter increases,
    // best-fitness readout updates, Pause stops progress, main thread stays responsive.
    await page.goto('./');
    await waitForBoot(page);
    await page.getByRole('button', { name: /start|run|evolve/i }).click();
    await expect(page.getByText(/generation\s*\d+/i)).toBeVisible();
  });

  test.fixme('import a challenge JSON file, edit it, export it, and solve it', async () => {
    // TODO(editor): file input -> validated preview -> edit -> download (assert download event)
  });

  test.fixme('malicious imported challenge cannot execute code', async () => {
    // TODO(challenge/editor): import a JSON with "__proto__", script-like strings and huge arrays;
    // expect a validation error, no pageerror, no CSP violation, no network request.
  });

  test.fixme('save an invention to the gallery, reload, and replay it (IndexedDB persistence)', async () => {
    // TODO(persist/app): save -> reload page -> gallery lists it -> replay plays frames.
  });

  test.fixme('inspect and modify an invention in the workshop, re-evaluate', async () => {
    // TODO(editor): select part -> change parameter -> re-run evaluation -> score changes.
  });

  test.fixme('mobile: controls reachable, viewport usable at Pixel size', async () => {
    // TODO(app): bottom-sheet / tab layout on narrow screens; tap targets >= 44px.
  });
});
