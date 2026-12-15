import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { beheerTab, inloggen, maakAccount, sineRegno } from './helpers';

// Beheer (besloten met Boaz, 08-12-2026): iemand scant de QR, kiest naam en
// pincode, wacht op een rol; beheer geeft rol en positie; intrekken werkt direct.

test('inchecken met dienstcode, rol en positie geven, en direct intrekken', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const baas = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, baas, '/sak/beheer');
  await expect(page).toHaveURL(/\/sak\/beheer/);
  const sr = await sineRegno(page);
  await page.goto(`/sak/beheer?project=${sr}`);
  await expect(page.getByRole('region', { name: 'Personeel' })).toBeVisible();

  await beheerTab(page, 'Aanmelden en accounts');
  const inchecken = page.getByRole('region', { name: 'Inchecken' });
  if (await inchecken.getByRole('button', { name: 'Dienstcode maken' }).isVisible()) {
    await inchecken.getByRole('button', { name: 'Dienstcode maken' }).click();
  }
  if (await inchecken.getByRole('button', { name: 'Aanmelden open' }).isVisible()) {
    await inchecken.getByRole('button', { name: 'Aanmelden open' }).click();
  }
  const code = (await page.locator('[data-dienstcode]').textContent())!.trim();
  expect(code).toMatch(/^[A-Z0-9]{8}$/);
  await expect(inchecken.getByRole('img', { name: /QR-code/ })).toBeVisible();
  // Een kapot plaatje is ook 'zichtbaar': kijk of hij echt getekend is.
  await expect.poll(() => inchecken.getByRole('img', { name: /QR-code/ }).evaluate(i => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(100);

  // Een plek om iemand neer te zetten.
  await beheerTab(page, 'Groepen en posities');
  const posities = page.getByRole('region', { name: 'Posities' });
  const post = 'Achterdeur ' + randomUUID().slice(0, 4);
  await posities.getByLabel('Nieuwe positie').fill(post);
  await posities.getByRole('button', { name: 'Toevoegen' }).click();
  await expect(posities.getByText(post)).toBeVisible();

  // De telefoon: scannen = deze URL openen.
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const tel = await ctx.newPage();
  await tel.goto(`/inchecken/${code}`);
  await expect(tel.getByText('Sine Regno')).toBeVisible();
  const naam = 'Kees ' + randomUUID().slice(0, 5);
  await tel.getByLabel('Je naam').fill(naam);
  await tel.getByLabel(/Kies een pincode/).fill('1a2b3c4d5');   // letters vallen weg, cijfers blijven
  await expect(tel.getByLabel(/Kies een pincode/)).toHaveValue('12345');
  await tel.getByLabel('Pincode nog een keer').fill('12345');
  await tel.getByRole('button', { name: 'Aanmelden' }).click();
  await expect(tel).toHaveURL(/\/sak\/mobiel/);
  await expect(tel.getByText(`Je bent aangemeld, ${naam}`)).toBeVisible();
  if (process.env.SCHERMAFDRUK_MAP) await tel.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/inchecken-wacht.png' });

  // Beheer ziet hem binnen 10 s, als "Wacht op rol".
  await beheerTab(page, 'Aanmelden en accounts');
  await expect(page.getByRole('region', { name: 'Scanlog' })).toContainText(naam, { timeout: 15_000 });
  await beheerTab(page, 'Personeel');
  // Wie op een rol wacht, telt mee op het tabblad Personeel (goud: hier moet een mens naar kijken).
  await expect(page.getByRole('tab', { name: /^Personeel \d+$/ })).toBeVisible();
  const rij = page.locator(`tr[data-persoon="${naam}"]`);
  await expect(rij).toBeVisible({ timeout: 15_000 });
  await expect(rij).toContainText('Wacht op rol');
  await rij.getByLabel(`Rol van ${naam}`).selectOption('Evenementen Beveiliger');
  await expect(rij).toContainText('Actief');
  await rij.getByLabel(`Positie van ${naam}`).selectOption({ label: post });
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/beheer.png', fullPage: true });

  // De telefoon gaat vanzelf verder.
  await expect(tel.getByText('Geen acties voor jou. Blijf op je post.')).toBeVisible({ timeout: 15_000 });
  await expect(tel.locator('header')).toContainText('Evenementen Beveiliger');
  await expect(tel.locator('header')).toContainText(post);

  // Intrekken: de telefoon ziet het binnen een hartslag.
  await rij.getByRole('button', { name: 'Intrekken' }).click();
  await rij.getByLabel('Reden').fill('naar huis');
  await rij.getByRole('button', { name: 'Nu intrekken' }).click();
  await expect(rij).toContainText('Ingetrokken');
  await expect(tel.getByText('Geen toegang')).toBeVisible({ timeout: 15_000 });

  // En hij kan niet meer terug met zijn pincode.
  await tel.goto(`/inchecken/${code}`);
  await tel.getByRole('tab', { name: 'Al aangemeld' }).click();
  await tel.getByLabel('Je naam').fill(naam);
  await tel.getByLabel('Je pincode').fill('12345');
  await tel.getByRole('button', { name: 'Inloggen' }).click();
  await expect(tel.getByRole('alert')).toContainText('ingetrokken');
  await ctx.close();
});
