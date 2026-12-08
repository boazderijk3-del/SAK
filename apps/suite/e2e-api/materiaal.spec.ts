import { test, expect, type Browser } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, sineRegno, python } from './helpers';

// Materiaal (Boaz, 08-12-2026): uitgeven aan een persoon, kapot melden op de
// telefoon, en een kapot ding gaat niet meer uit, ook niet als het als
// "werkend" wordt ingeleverd.

async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}

test('portofoon uitgeven, kapot melden op de telefoon, niet meer uitgeven tot gerepareerd', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const k = randomUUID().slice(0, 4);
  const BAS = `Bas Beveiliger ${k}`, CODE = `P-${k}`;
  const bas = maakAccount(BAS, 'personeel');
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", ""))`, bas.email);

  await inloggen(page, maakAccount('Boaz Beheer', 'beheerder'), '/sak/materiaal');
  await expect(page).toHaveURL(/\/sak\/materiaal/);
  await page.goto(`/sak/materiaal?project=${await sineRegno(page)}`);
  const toevoegen = page.getByRole('region', { name: 'Materiaal toevoegen' });
  await toevoegen.getByLabel('Nummers').fill(CODE);
  await toevoegen.getByRole('button', { name: 'Toevoegen', exact: true }).click();
  const rij = page.locator(`tr[data-ding="${CODE}"]`);
  await expect(rij).toContainText('In de bak');
  await rij.getByRole('button', { name: 'Uitgeven' }).click();
  await rij.getByLabel('Uitgeven aan').selectOption({ label: `${BAS} · Beveiliger` });
  await rij.getByRole('button', { name: 'Geef' }).click();
  await expect(rij).toContainText(BAS);

  const tel = await toestel(browser, bas);
  const ding = tel.locator(`[data-mijnding="${CODE}"]`);
  await expect(ding).toBeVisible();
  await ding.getByRole('button', { name: 'Kapot melden' }).click();
  await ding.getByLabel('Wat is er kapot').fill('antenne afgebroken');
  await ding.getByRole('button', { name: 'Meld kapot' }).click();
  await expect(ding).toContainText('Kapot gemeld');
  if (process.env.SCHERMAFDRUK_MAP) await tel.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/mobiel-spullen.png' });

  // Stiekem als werkend inleveren: blijft kapot, gaat niet uit.
  await page.reload();
  await rij.getByRole('button', { name: 'Innemen' }).click();
  await rij.getByRole('button', { name: 'Werkend' }).click();
  await expect(rij).toContainText('Defect');
  await expect(rij.getByRole('button', { name: 'Uitgeven' })).toHaveCount(0);
  const defect = page.locator(`[data-defect="${CODE}"]`);
  await expect(defect).toContainText('antenne afgebroken');
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/materiaal.png', fullPage: true });
  await defect.getByRole('button', { name: 'Gerepareerd' }).click();
  await expect(rij).toContainText('Werkend');
  await expect(rij.getByRole('button', { name: 'Uitgeven' })).toBeVisible();
});
