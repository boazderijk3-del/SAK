import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { beheerTab, inloggen, maakAccount, sineRegno } from './helpers';

// Roepnamen (Boaz, 15-12-2026): Beheer wijst ze toe, de beveiliger ziet de zijne bovenaan de app.

test('roepnaam toewijzen in Beheer en zien op de telefoon', async ({ page, browser }) => {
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

  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const tel = await ctx.newPage();
  tel.on('pageerror', e => fouten.push(e.message));
  await tel.goto(`/inchecken/${code}`);
  const naam = 'Roos ' + randomUUID().slice(0, 5);
  await tel.getByLabel('Je naam').fill(naam);
  await tel.getByLabel(/Kies een pincode/).fill('12345');
  await tel.getByLabel('Pincode nog een keer').fill('12345');
  await tel.getByRole('button', { name: 'Aanmelden' }).click();
  await expect(tel.getByText(`Je bent aangemeld, ${naam}`)).toBeVisible();

  await beheerTab(page, 'Personeel');
  const rij = page.locator(`tr[data-persoon="${naam}"]`);
  await expect(rij).toBeVisible({ timeout: 15_000 });
  await rij.getByLabel(`Rol van ${naam}`).selectOption('Beveiliger');
  await expect(rij).toContainText('Actief');

  const roep = 'Unit ' + randomUUID().slice(0, 4).toUpperCase();
  const veld = rij.getByLabel(`Roepnaam van ${naam}`);
  await veld.fill(roep);
  await veld.press('Enter');
  await expect(veld).toHaveAttribute('data-roepnaam', roep);

  // De telefoon: bovenaan, naast naam en rol.
  await tel.reload();
  await expect(tel.locator('[data-roepnaam]')).toContainText(roep, { timeout: 15_000 });
  if (process.env.SCHERMAFDRUK_MAP) {
    await tel.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/mobiel-roepnaam.png' });
    await rij.scrollIntoViewIfNeeded();
    await page.locator('section[aria-label="Personeel"]').screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/beheer-roepnaam.png' });
  }

  // Een roepnaam die al van een ander is: de reden staat in beeld, het veld springt terug.
  const ander = page.locator('[data-roepnaam]:not([data-roepnaam=""])').filter({ hasNot: page.locator(`[data-roepnaam="${roep}"]`) });
  if (await ander.count() > 0) {
    const bezet = (await ander.first().getAttribute('data-roepnaam'))!;
    if (bezet !== roep) {
      await veld.fill(bezet);
      await veld.press('Enter');
      await expect(page.getByRole('alert').filter({ hasText: 'is al van' })).toBeVisible();
      await expect(veld).toHaveValue(roep);
    }
  }
  expect(fouten).toEqual([]);
  await ctx.close();
});
