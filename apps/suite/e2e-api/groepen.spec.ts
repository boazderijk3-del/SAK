import { test, expect, type Browser } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, sineRegno, python, beheerTab } from './helpers';

// Groepen (Boaz, 08-12-2026): de teamleider zet uit binnen zijn eigen groep.

function inProject(email: string, rol: string) {
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", sys.argv[2], ""))`, email, rol);
}

async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}

test('groep indelen in beheer; de teamleider zet een taak uit binnen zijn groep', async ({ page, browser }) => {
  test.setTimeout(90_000);
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.personeel set actief = false")`);
  const k = randomUUID().slice(0, 4);   // eerdere runs staan nog (ingetrokken) in de lijst
  const [TOM, BAS, ANOUK] = [`Tom Teamleider ${k}`, `Bas Beveiliger ${k}`, `Anouk Anders ${k}`];
  const tl = maakAccount(TOM, 'personeel'); inProject(tl.email, 'Teamleider');
  const bev = maakAccount(BAS, 'personeel'); inProject(bev.email, 'Beveiliger');
  const ander = maakAccount(ANOUK, 'personeel'); inProject(ander.email, 'Beveiliger');

  await inloggen(page, maakAccount('Boaz Beheer', 'beheerder'), '/sak/beheer');
  await expect(page).toHaveURL(/\/sak\/beheer/);
  const sr = await sineRegno(page);
  await page.goto(`/sak/beheer?project=${sr}&tab=indeling`);
  const groepen = page.getByRole('region', { name: 'Groepen' });
  const naam = 'Team Ingang ' + randomUUID().slice(0, 4);
  await groepen.getByLabel('Nieuwe groep').fill(naam);
  await groepen.getByRole('button', { name: 'Toevoegen' }).click();
  await expect(groepen.locator(`[data-groep="${naam}"]`)).toContainText('Nog geen teamleider');
  await beheerTab(page, 'Personeel');
  for (const wie of [TOM, BAS]) {
    await page.locator(`tr[data-persoon="${wie}"]`).getByLabel(`Groep van ${wie}`).selectOption({ label: naam });
  }
  await beheerTab(page, 'Groepen en posities');
  await expect(groepen.locator(`[data-groep="${naam}"]`)).toContainText(`Teamleider: ${TOM}`);

  const bevP = await toestel(browser, bev);
  const tlP = await toestel(browser, tl);
  await expect(tlP.getByText(`Mijn team · ${naam}`)).toBeVisible();
  await tlP.getByRole('button', { name: '+ Taak uitzetten' }).click();
  const form = tlP.getByRole('form', { name: 'Taak uitzetten' });
  await expect(form.getByRole('button', { name: ANOUK })).toHaveCount(0);   // andere groep
  await form.getByLabel('Taak').fill('Rij buiten rechtzetten');
  await form.getByLabel('Waar').fill('Hoofdingang');
  await form.getByRole('button', { name: BAS }).click();
  if (process.env.SCHERMAFDRUK_MAP) await tlP.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/mobiel-taak.png' });
  await form.getByRole('button', { name: 'Uitzetten' }).click();

  const dialoog = bevP.getByRole('alertdialog', { name: 'Nieuwe opdracht' });
  await expect(dialoog).toBeVisible({ timeout: 5000 });
  await expect(dialoog.getByText('Rij buiten rechtzetten')).toBeVisible();
  await dialoog.getByRole('button', { name: 'Alleen ontvangen, ik kan nog niet weg' }).click();

  // De meldkamer ziet de taak, grijs, in behandeling bij de teamleider.
  await page.goto(`/sak/meldkamer?project=${sr}`);
  await expect(page.getByRole('button', { name: /Rij buiten rechtzetten/ }).first()).toBeVisible({ timeout: 5000 });
});
