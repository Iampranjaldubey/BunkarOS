// SPEC-M19: the public landing page at `/`. Routing, language, links, the demo screens and layout at every width.
import { test, expect } from '@playwright/test';
import { setupAndLogin, logout, isDesktop } from './fixtures';

const WA = /^https:\/\/wa\.me\/918604550510\?text=/;

test.describe('landing page', () => {
  test('a visitor sees the English page with one h1, and the demo button opens WhatsApp', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('landing')).toBeVisible();
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveText(/one register, not five notebooks/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const demo = page.getByTestId('demo-link').first();
    await expect(demo).toHaveAttribute('href', WA);
    await expect(demo).toHaveAttribute('target', '_blank');
    await expect(demo).toHaveAttribute('rel', /noopener/);
    expect(decodeURIComponent((await demo.getAttribute('href'))!.split('text=')[1])).toBe('Hello, I would like to know more about 1ERP for my unit.');
    // Log in asks which trade (SPEC-M20), then opens that trade's login (which sends a device with no unit on to setup).
    await page.getByTestId('login-link').click();
    await page.getByTestId('choose-carpet').click();
    await expect(page).toHaveURL(/\/(login|setup)\?industry=carpet$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi'); // leaving the front page: the app is Hindi-first again
  });

  test('language switch: Hindi and Hinglish apply at once, the choice is kept, and the app stays Hindi-first', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('radio', { name: 'हिंदी' }).click();
    await expect(page.locator('h1')).toContainText('पाँच कॉपियों');
    await expect(page.getByTestId('demo-link').first()).toHaveText('संपर्क करें');
    expect(decodeURIComponent((await page.getByTestId('demo-link').first().getAttribute('href'))!.split('text=')[1])).toContain('और जानना है');
    await page.getByRole('radio', { name: 'Hinglish' }).click();
    await expect(page.locator('h1')).toContainText('paanch copy');
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi-Latn');
    await page.reload();
    await expect(page.locator('h1')).toContainText('paanch copy'); // remembered on this device
    await page.getByRole('radio', { name: 'EN' }).click();
    await expect(page.locator('h1')).toContainText('five notebooks');
  });

  test('a device that never chose a language gets Hindi in the app, English on the landing page', async ({ page }) => {
    await page.goto('/login'); // not the landing page: Hindi-first as before
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(await page.evaluate(() => localStorage.getItem('bunkar.lang'))).toBeNull(); // the default is not saved
  });

  test('a logged-in device, and an installed app, skip the landing page', async ({ page, browser }) => {
    await setupAndLogin(page);
    await expect(page).toHaveURL(/\/home$/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId('landing')).toHaveCount(0);
    // Opening the front address must not leave the app in English: Hindi stays the app default for a munshi.
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await expect(page.getByTestId(isDesktop(page) ? 'side-nav' : 'bottom-nav')).toContainText('होम');
    // After logout the front page is reachable again.
    await logout(page);
    await page.goto('/');
    await expect(page.getByTestId('landing')).toBeVisible();
    // An installed app (home-screen icon) always goes to the app.
    const ctx = await browser.newContext();
    const installed = await ctx.newPage();
    await installed.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
    await installed.goto('/');
    await expect(installed).toHaveURL(/\/(setup|login|home)/);
    await expect(installed.getByTestId('landing')).toHaveCount(0);
    await ctx.close();
  });

  test('demo screens carry the Demo data badge and follow the language', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('landing')).toBeVisible();
    const mocks = page.locator('[data-testid^="mock-"]'); // boxed demo screens and the hero's floating demo cards
    expect(await mocks.count()).toBeGreaterThanOrEqual(3); // hero pay card, month step screen, munshi switches
    for (const m of await mocks.all()) await expect(m).toContainText('Demo data');
    await page.getByRole('radio', { name: 'हिंदी' }).click();
    for (const m of await mocks.all()) await expect(m).toContainText('डेमो डेटा');
  });

  test('a month in 1ERP: steps change the screen, arrow keys move between them', async ({ page }) => {
    await page.goto('/');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByTestId('month-tab-s1')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('mock-attendance').first()).toBeVisible();
    await page.getByTestId('month-tab-s3').click();
    const override = page.locator('#month-panel').getByTestId('mock-override');
    await expect(override).toContainText('Changed by the owner');
    await expect(override).toContainText('₹1,350');
    await expect(override).toContainText('₹10,150'); // 10,800 + 1,350 - 2,000 advance
    await page.getByTestId('month-tab-s3').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('month-tab-s4')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#month-panel').getByTestId('mock-slip')).toContainText('Month locked');
    await expect(page.locator('#month-panel').getByTestId('mock-slip')).toContainText('₹10,150'); // the same month as step 3
    await page.keyboard.press('Home');
    await expect(page.getByTestId('month-tab-s1')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(page.getByTestId('month-tab-s4')).toHaveAttribute('aria-selected', 'true');
  });

  test('FAQ: answers are in the page before they are opened, and open on tap', async ({ page }) => {
    await page.goto('/');
    const q5 = page.getByTestId('faq-q5');
    await expect(q5).toContainText('does not do invoicing, GST');
    await expect(q5.locator('p')).toBeHidden();
    await q5.locator('summary').click();
    await expect(q5.locator('p')).toBeVisible();
    await expect(page.getByTestId('faq-q7')).toContainText('not published');
  });

  test('no sideways scroll, text of 12px or more, and tap targets of 44px at every width, light and dark, in all languages', async ({ page }) => {
    test.setTimeout(120_000);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const width of [320, 390, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        for (const lang of ['en', 'hi', 'hin']) {
          await page.addInitScript((l) => localStorage.setItem('bunkar.lang', l), lang);
          await page.goto('/');
          await page.waitForSelector('h1');
          const r = await page.evaluate(() => {
            const vw = document.documentElement.clientWidth;
            const small: string[] = []; const tap: string[] = [];
            for (const el of document.querySelectorAll('main *, header *, footer *')) {
              if (el.children.length === 0 && el.textContent?.trim() && !el.closest('figure[data-testid^="mock-"]')) {
                if (parseFloat(getComputedStyle(el).fontSize) < 12) small.push(el.textContent.trim().slice(0, 30));
              }
            }
            for (const el of document.querySelectorAll('a, button, summary, [role=tab]')) {
              const b = el.getBoundingClientRect(); const cs = getComputedStyle(el);
              if (!b.width || cs.display === 'none' || el.classList.contains('visually-hidden')) continue;
              if (b.height < 44 || b.width < 44) tap.push(`${(el.textContent ?? '').trim().slice(0, 20)} ${Math.round(b.width)}x${Math.round(b.height)}`);
            }
            return { sw: document.documentElement.scrollWidth, vw, small, tap };
          });
          expect(r.sw, `${scheme} ${width} ${lang}: sideways scroll`).toBeLessThanOrEqual(r.vw);
          expect(r.small, `${scheme} ${width} ${lang}: small text`).toEqual([]);
          expect(r.tap, `${scheme} ${width} ${lang}: small tap targets`).toEqual([]);
        }
      }
    }
  });

  test('the design options panel is gone', async ({ page }) => {
    await page.goto('/?variants=1');
    await expect(page.getByTestId('landing')).toBeVisible();
    await expect(page.getByTestId('variant-panel')).toHaveCount(0);
  });

  test('photos: every one has alt text from the dictionary, loads, and is credited with its licence', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('landing')).toBeVisible();
    const imgs = page.locator('img[data-photo]');
    expect(await imgs.count()).toBeGreaterThan(8);
    for (const img of await imgs.all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
      const alt = await img.getAttribute('alt');
      expect(alt === '' || (alt && !alt.startsWith('land.'))).toBeTruthy();
    }
    const credits = page.getByTestId('photo-credits');
    await credits.locator('summary').click();
    await expect(credits).toContainText('not 1ERP customers');
    await expect(credits).toContainText('Yann Forget');
    await expect(credits.getByRole('link', { name: 'CC BY-SA 4.0' }).first()).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
  });

  test('the page has no raw dictionary keys, one h1 and ordered headings', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('landing')).toBeVisible();
    expect(await page.evaluate(() => document.body.innerText.match(/land\.[a-z0-9.]+/g))).toBeNull();
    const levels = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4')].map((h) => +h.tagName[1]));
    expect(levels[0]).toBe(1);
    for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1], `heading order at ${i}`).toBeLessThanOrEqual(1);
  });
});
