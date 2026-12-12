// Goal panel: after a challenge is selected in the Lab, its goal (what to achieve, what success
// means, what is scored, the limits) is visible without starting a run. Desktop: the top of the
// side panel, collapsible and remembered. Phone: the Goal tab, opened once per challenge.
import type { Page } from '@playwright/test';
import { test, expect, expectClean, waitForBoot } from './helpers';

const CHALLENGE = 'handling-irregular-lift';
const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) <= 760;

async function openLab(page: Page) {
  await page.goto('./');
  await waitForBoot(page);
  const select = page.getByLabel('Challenge', { exact: true });
  await expect(select.locator(`option[value="${CHALLENGE}"]`)).toBeAttached({ timeout: 20_000 });
  await select.selectOption(CHALLENGE);
  await expect(select).toHaveValue(CHALLENGE);
}

test.describe('goal panel after selecting a challenge', () => {
  test('shows what to achieve and the success conditions with their numbers and units', async ({ page, issues }) => {
    await openLab(page);
    const goal = page.getByRole('region', { name: 'Goal' });
    if (isMobile(page)) {
      // the phone opens the Goal tab by itself the first time a challenge is chosen
      await expect(page.getByRole('tab', { name: 'Goal' })).toHaveAttribute('aria-selected', 'true');
    }
    await expect(goal).toBeVisible();
    await expect(goal.getByRole('heading', { name: 'Goal', level: 2 })).toBeVisible();
    await expect(goal).toContainText('Lift an L-shaped bracket with an off-centre knob into the air and hold it level.');
    await expect(goal.getByRole('heading', { name: 'Success means' })).toBeVisible();
    await expect(goal.getByRole('heading', { name: 'Scored on' })).toBeVisible();
    await expect(goal.getByRole('heading', { name: 'Limits' })).toBeVisible();
    await expect(goal.getByRole('heading', { name: 'Live status' })).toBeVisible();

    const checks = goal.getByRole('list', { name: 'Success conditions' });
    await expect(checks.getByRole('listitem')).toHaveCount(4);
    await expect(checks).toContainText('Final tilt is below 0.25 rad');
    await expect(checks).toContainText('Speed of the L-bracket with knob is below 0.15 m/s');
    await expect(goal).toContainText('for at least 3 s');
    await expect(goal).toContainText('At most 4 motors');

    // no horizontal overflow on any viewport
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    expectClean(issues);
  });

  test('desktop: the goal can be collapsed from the keyboard and the state is remembered', async ({ page }) => {
    test.skip(isMobile(page), 'desktop side panel only');
    await openLab(page);
    const toggle = page.getByRole('button', { name: /^Hide goal$/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: /^Show goal$/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('region', { name: 'Goal' }).getByText('Success means')).toBeHidden();

    await page.reload();
    await waitForBoot(page);
    await expect(page.getByRole('button', { name: /^Show goal$/ })).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('button', { name: /^Show goal$/ }).click();
    await expect(page.getByRole('region', { name: 'Goal' }).getByRole('heading', { name: 'Success means' })).toBeVisible();
  });
});
