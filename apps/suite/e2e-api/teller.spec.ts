import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno } from './helpers';

// Teller aan de deur (Boaz 09-12-2026): in en uit op één telefoon, of gesplitst
// (de een telt in, de ander uit). Het dashboard werkt vanzelf bij.

const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};
const fouten: string[] = [];
async function telefoon(browser: Browser, naam: string, post: string) {
  const a = maakAccount(naam, 'personeel');
  python(`
import sys
from sak_api import beheer
beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", sys.argv[2])`, a.email, post);
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => fouten.push(e.message));
  await p.addInitScript(() => localStorage.removeItem('sak-teller-v1'));
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}

test('teller: in en uit op één telefoon, gesplitst op twee, dashboard werkt vanzelf bij', async ({ page, browser }) => {
  test.setTimeout(120_000);
  fouten.length = 0;
  page.on('pageerror', e => fouten.push(e.message));
  const k = randomUUID().slice(0, 4);
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);
  const voor = (await (await page.request.get(`/api/sak/dashboard/${pid}`)).json()).telling?.binnen ?? 0;
  await page.goto(`/sak/dashboard?project=${pid}`);

  // Telefoon 1: in en uit, aan de hoofdingang.
  const a = await telefoon(browser, `Ali Deur ${k}`, `Hoofdingang ${k}`);
  await expect(a.getByRole('region', { name: 'Meldingen' })).toContainText('Zet meldingen aan');   // push nog uit: goud
  await a.getByRole('button', { name: /Deur/ }).click();
  const teller = a.getByRole('region', { name: 'Teller' });
  await expect(teller).toContainText(`Teller · Hoofdingang ${k}`);
  for (let i = 0; i < 5; i++) await teller.getByRole('button', { name: 'Eén erin' }).click();
  await teller.getByRole('button', { name: 'Eén eruit' }).click();
  await expect(teller.locator('[data-teller="in"]')).toHaveText('5');
  await expect(teller.locator('[data-teller-status]')).toContainText('Nog niet doorgegeven');
  await teller.getByRole('button', { name: 'Nu doorgeven' }).click();
  await expect(teller.locator('[data-teller-status]')).toContainText('Doorgegeven om');
  // Terug kan niet onder wat al is doorgegeven.
  await teller.getByRole('button', { name: 'Eén in terug' }).click();
  await expect(teller.getByRole('alert')).toContainText('Lager dan wat al is doorgegeven');
  await shot(a, 'mobiel-teller');

  // Telefoon 2 en 3: achteringang gesplitst, de een in, de ander uit; vanzelf na 8 s.
  const b = await telefoon(browser, `Bo In ${k}`, `Achter ${k}`);
  await b.getByRole('button', { name: /Deur/ }).click();
  await b.getByRole('radio', { name: 'Alleen in' }).click();
  const tb = b.getByRole('region', { name: 'Teller' });
  await expect(tb).toContainText(`Achter ${k} (in)`);
  await expect(tb.getByRole('group', { name: 'Tellen uit' })).toHaveCount(0);
  for (let i = 0; i < 3; i++) await tb.getByRole('button', { name: 'Eén erin' }).click();
  const c = await telefoon(browser, `Cas Uit ${k}`, `Achter ${k}`);
  await c.getByRole('button', { name: /Deur/ }).click();
  await c.getByRole('radio', { name: 'Alleen uit' }).click();
  const tc = c.getByRole('region', { name: 'Teller' });
  await tc.getByRole('button', { name: 'Eén eruit' }).click();
  await shot(c, 'mobiel-teller-uit');
  await expect(tb.locator('[data-teller-status]')).toContainText('Doorgegeven om', { timeout: 15_000 });
  await expect(tc.locator('[data-teller-status]')).toContainText('Doorgegeven om', { timeout: 15_000 });

  // Het dashboard: zonder verversen, per teller en samen. 5-1 + 3 - 1 = 6 erbij.
  await expect(page.getByTestId('binnen')).toHaveText(String(voor + 6), { timeout: 10_000 });
  await expect(page.locator(`[data-ingang="Achter ${k} (in)"]`)).toContainText('in 3');
  await expect(page.locator(`[data-ingang="Achter ${k} (uit)"]`)).toContainText('uit 1');
  await shot(page, 'dashboard-tellers');
  expect(fouten).toEqual([]);
});
