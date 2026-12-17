import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { beheerTab, inloggen, maakAccount, sineRegno } from './helpers';

// Accounts klaarzetten uit een lijst (Boaz, 17-12-2026): Beheer leest een CSV of
// Excel in, de medewerker scant, vult dezelfde naam in en kiest een pincode, en
// ziet meteen zijn rol en roepnaam.

test('lijst inlezen, klaarzetten, en aanmelden met dezelfde naam geeft de roepnaam in de app', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  await inloggen(page, maakAccount('Boaz Beheer', 'beheerder'), '/sak/beheer');
  await expect(page).toHaveURL(/\/sak\/beheer/);
  const sr = await sineRegno(page);
  await page.goto(`/sak/beheer?project=${sr}`);
  await beheerTab(page, 'Aanmelden en accounts');
  const inchecken = page.getByRole('region', { name: 'Inchecken' });
  if (await inchecken.getByRole('button', { name: 'Dienstcode maken' }).isVisible()) await inchecken.getByRole('button', { name: 'Dienstcode maken' }).click();
  if (await inchecken.getByRole('button', { name: 'Aanmelden open' }).isVisible()) await inchecken.getByRole('button', { name: 'Aanmelden open' }).click();
  const code = (await page.locator('[data-dienstcode]').textContent())!.trim();

  const u = randomUUID().slice(0, 4).toUpperCase();
  const naam = `Noor de Wit ${u}`;
  const roep = `Delta ${u}`;
  const csv = `Naam;Functie;Team;Post;Callsign;Telefoon\n${naam};Teamleider;Team ${u};Ingang ${u};${roep};0612345678\n`
    + `Dubbel ${u};Beveiliger;;;;\nDubbel ${u};EHBO;;;;\nVreemd ${u};Kok;;;;\n`;

  const lijst = page.getByRole('region', { name: 'Lijst inlezen' });
  await lijst.getByLabel('Lijst kiezen').setInputFiles({ name: 'rooster.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(lijst.locator('[data-lijst]')).toContainText('3 nieuw');
  await expect(lijst.locator('[data-lijst]')).toContainText('1 niet mogelijk');
  await expect(lijst.locator('[data-lijst]')).toContainText('Overgeslagen: Telefoon');
  await expect(lijst.locator(`tr[data-regel="Vreemd ${u}"]`)).toContainText('kent SAK niet');
  if (process.env.SCHERMAFDRUK_MAP) await lijst.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/beheer-lijst-voorbeeld.png' });
  await lijst.getByRole('button', { name: '3 mensen klaarzetten' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '3 accounts klaargezet' })).toBeVisible();

  await beheerTab(page, 'Personeel');
  const rij = page.locator(`tr[data-persoon="${naam}"]`);
  await expect(rij).toContainText('Klaargezet');
  await expect(rij).toContainText('Uit de lijst, nog niet gescand');
  await expect(rij.getByLabel(`Rol van ${naam}`)).toHaveValue('Teamleider');

  // De telefoon: zelfde naam, eigen pincode.
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const tel = await ctx.newPage();
  tel.on('pageerror', e => fouten.push(e.message));
  await tel.goto(`/inchecken/${code}`);
  await tel.getByLabel('Je naam').fill(naam.toLowerCase());
  await tel.getByLabel(/Kies een pincode/).fill('13579');
  await tel.getByLabel('Pincode nog een keer').fill('13579');
  await tel.getByRole('button', { name: 'Aanmelden' }).click();
  await expect(tel).toHaveURL(/\/sak\/mobiel/);
  await expect(tel.locator('[data-roepnaam]')).toContainText(roep, { timeout: 15_000 });
  await expect(tel.getByText(`Je bent aangemeld, ${naam}`)).toHaveCount(0);
  if (process.env.SCHERMAFDRUK_MAP) await tel.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/mobiel-klaargezet.png' });

  await expect(rij).toContainText('Actief', { timeout: 15_000 });
  if (process.env.SCHERMAFDRUK_MAP) await page.locator('section[aria-label="Personeel"]').screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/beheer-klaargezet.png' });
  await ctx.close();
  expect(fouten).toEqual([]);
});
