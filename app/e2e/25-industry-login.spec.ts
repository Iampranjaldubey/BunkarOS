// SPEC-M20 AC2 and AC3: industry chooser, themed setup and login, the unit's industry wins, and a home page
// for every manufacturing unit.
import { test, expect } from '@playwright/test';
import { createOrg, setupAndLogin, logout } from './fixtures';

/** The card's top band shows the industry's signature; data-industry on the shell says which look is on. */
const look = (page: import('@playwright/test').Page) => page.locator('[data-industry]');

test('a new device: Log in lists carpet and bags, and bags opens the bag-themed setup', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('landing')).toBeVisible();
  await page.getByTestId('login-link').click();
  const chooser = page.getByTestId('industry-chooser');
  await expect(chooser.getByRole('link')).toHaveCount(2);
  await expect(page.getByTestId('choose-carpet')).toHaveAttribute('href', '/login?industry=carpet');
  await page.getByTestId('choose-bags').click();
  await expect(page).toHaveURL(/\/setup\?industry=bags$/);
  await expect(look(page)).toHaveAttribute('data-industry', 'bags');
  await expect(page.getByTestId('stitch-line').first()).toBeVisible();
});

test('the chooser closes with Escape and the final call to action opens it too', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('login-link').click();
  await expect(page.getByTestId('industry-chooser')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('industry-chooser')).toHaveCount(0);
  await page.locator('#contact').getByRole('button', { name: /Log in/ }).click();
  await expect(page.getByTestId('industry-chooser')).toBeVisible();
});

test('no industry known: setup keeps the neutral 1ERP look; an unknown industry is ignored', async ({ page }) => {
  await page.goto('/setup');
  await expect(look(page)).toHaveAttribute('data-industry', 'none');
  await page.goto('/setup?industry=shoes');
  await expect(look(page)).toHaveAttribute('data-industry', 'none');
  await expect(page.getByTestId('stitch-line')).toHaveCount(0);
});

test('a bags invite shows the bag look on the join screen', async ({ page }) => {
  const org = await createOrg(page, { unit: `Invite Bags ${Date.now().toString(36)}`, name: 'Imran', phone: '9811144444', industry: 'bags' });
  await page.goto(`/join/${org.invite.token}`);
  await expect(look(page)).toHaveAttribute('data-industry', 'bags');
  await expect(page.getByTestId('stitch-line').first()).toBeVisible();
});

test("a device that belongs to a carpet unit: Log in skips the chooser, and the unit's industry wins over ?industry=bags", async ({ page }) => {
  await setupAndLogin(page);
  await logout(page);
  await page.goto('/');
  await expect(page.getByTestId('landing')).toBeVisible();
  await page.getByTestId('login-link').click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByTestId('industry-chooser')).toHaveCount(0);
  await expect(look(page)).toHaveAttribute('data-industry', 'carpet');
  await page.goto('/login?industry=bags');
  await expect(look(page)).toHaveAttribute('data-industry', 'carpet');
  await expect(page.getByTestId('stitch-line')).toHaveCount(0);
});

test('the home page speaks to every manufacturing unit and names no trade beyond carpet and bags', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('landing')).toBeVisible();
  await expect(page.getByTestId('landing')).toContainText('any small manufacturing unit');
  const text = await page.locator('main').innerText();
  expect(text).not.toMatch(/\b(garments?|footwear|shoes?|furniture|leather|pharma\w*|hospital|jewell?ery|brassware|pottery)\b/i);
});
