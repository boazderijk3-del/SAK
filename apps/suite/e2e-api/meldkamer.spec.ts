import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount } from './helpers';

// Meldkamer M1: een publieke melding komt live binnen, wordt aangenomen en
// afgesloten, en een dode verbinding ziet er NIET uit als een lege lijst.
test('M1 · publieke melding live binnen, aannemen, afsluiten; dode stroom is geen leegte', async ({ page, request }) => {
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  await expect(page.getByRole('link', { name: 'SAK Meldkamer' })).toBeVisible();
  await page.waitForTimeout(500);   // de stroom is open ("hallo") voor de melding verstuurd wordt

  const kenmerk = 'e2e ' + randomUUID().slice(0, 6);
  const r = await request.post('/api/publiek/voorbeeld/demo/melding', { data: {
    id: randomUUID(), sub: 'Ruzie of agressie', plaats: 'club', locatie: 'Bar voor', wanneer: 'nu',
    tekst: kenmerk, contact: { anon: true },
  } });
  expect(r.ok(), await r.text()).toBe(true);

  // Binnen 2 s in de lijst, zonder verversen, gemarkeerd als publiek.
  const rij = page.getByRole('button', { name: new RegExp(kenmerk) }).first();
  await expect(rij).toBeVisible({ timeout: 2000 });
  await rij.click();
  await expect(page.getByText('Anonieme melding: melder is niet te bereiken')).toBeVisible();

  // Stap 1 van 4: de hoofdknop zegt wat nu (herindeling 25-12-2026).
  await expect(page.getByRole('list', { name: 'Stappen' }).locator('[aria-current="step"]')).toContainText('Aannemen');
  await page.getByRole('button', { name: 'Aannemen', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Stappen' }).locator('[aria-current="step"]')).toContainText('Sturen');
  // Portofoon staat klaar en Enter slaat op (stroomlijnen 10-12-2026).
  await expect(page.getByLabel('Hoe kwam dit binnen')).toHaveValue('Portofoon');
  await page.getByRole('textbox', { name: 'Notitie' }).fill('Vriendin is bij hem');
  await page.getByRole('textbox', { name: 'Notitie' }).press('Enter');
  await expect(page.getByText(/Sam Centralist · via portofoon: Vriendin is bij hem/)).toBeVisible();
  await expect(page.getByText('In behandeling').first()).toBeVisible();
  // Afsluiten met de toets A: het menu, met toelichting, één klik op de afloop.
  await page.getByRole('textbox', { name: 'Notitie' }).blur();
  await page.keyboard.press('a');
  await page.getByRole('textbox', { name: 'Afhandeling' }).fill('Ter plaatse gesproken, rustig.');
  await page.getByRole('group', { name: 'Hoe liep het af' }).getByRole('button', { name: /^Afgehandeld/ }).click();
  await expect(page.getByText('Ter plaatse gesproken, rustig.').first()).toBeVisible();
  if (process.env.SCHERMAFDRUK) await page.screenshot({ path: process.env.SCHERMAFDRUK });

  // Stroom dood: de banner, niet een lege lijst.
  await page.route('**/api/sak/stroom', route => route.abort());
  await page.route('**/api/sak/meldingen**', route => route.abort());
  await page.reload();
  await expect(page.getByText(/Verbinding kwijt/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Dit is geen lege lijst/)).toBeVisible();

  const breed = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(breed).toBeLessThanOrEqual(1440);
});
