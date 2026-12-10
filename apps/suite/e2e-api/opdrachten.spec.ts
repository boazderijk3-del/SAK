import { test, expect, type Browser } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, eigenAfzender } from './helpers';

// Opdracht uitzetten (08-…, PC1–PC5): de meldkamer zet uit, de EHBO'er krijgt
// het scherm Nieuwe opdracht en bevestigt; zonder bevestiging zet de SERVER
// hem na de termijn door naar de teamleider, die hem via de portofoon bevestigt.

function inProject(email: string, rol: string, post: string) {
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", sys.argv[2], sys.argv[3]))`, email, rol, post);
}

async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);   // personeel: zonder programmakeuze naar Mobiel
  return p;
}

test('PC · uitzetten, ontvangen, onderweg; na de termijn naar de teamleider', async ({ page, browser, request }) => {
  test.setTimeout(90_000);
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.personeel set actief = false")`);
  const mk = maakAccount('Sam Centralist', 'centralist');
  const eva = maakAccount('Eva Jansen', 'personeel'); inProject(eva.email, 'EHBO', 'Garderobe');
  const tl = maakAccount('Sanne de Vries', 'personeel'); inProject(tl.email, 'Teamleider', 'Centrale Hal');

  const kenmerk = 'e2e ' + randomUUID().slice(0, 6);
  const r = await request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: randomUUID(), sub: 'Onwel', plaats: 'club', locatie: 'Biljartzaal', tekst: kenmerk, contact: { anon: true } } });
  expect(r.ok(), await r.text()).toBe(true);

  const evaP = await toestel(browser, eva);
  await expect(evaP.getByText('Geen acties voor jou. Blijf op je post.')).toBeVisible();
  const tlP = await toestel(browser, tl);
  await expect(tlP.getByText('Mijn team')).toBeVisible();

  await inloggen(page, mk, '/sak/meldkamer');
  await page.getByRole('button', { name: new RegExp(kenmerk) }).first().click();
  await expect(page.getByText('Nog niemand naar deze melding gestuurd.')).toBeVisible();

  // 1 · uitzetten naar Eva
  await page.getByRole('textbox', { name: 'Opdracht' }).fill('EHBO naar de biljartzaal');
  await page.locator('[data-uitzetten]').getByRole('button', { name: /^Eva Jansen/ }).click();
  await page.getByRole('button', { name: 'Uitzetten', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: /Wacht op ontvangst · nog 2:5\d/ })).toBeVisible();

  // 2 · Eva: het scherm neemt alles over, binnen een paar seconden
  const dialoog = evaP.getByRole('alertdialog', { name: 'Nieuwe opdracht' });
  await expect(dialoog).toBeVisible({ timeout: 5000 });
  await expect(dialoog.getByText('EHBO naar de biljartzaal')).toBeVisible();
  await expect(dialoog).toContainText(/location_on\s*Biljartzaal/);
  if (process.env.SCHERMAFDRUK_MAP) await evaP.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/mobiel-nieuw.png' });
  // Ontvangen en meteen op weg: één druk (stroomlijnen 10-12-2026).
  await dialoog.getByRole('button', { name: 'Ontvangen, ik ga' }).click();
  await expect(dialoog).toBeHidden();
  await expect(evaP.locator('[data-opdracht]').filter({ hasText: 'EHBO naar de biljartzaal' }).locator('[data-status]')).toHaveText('Onderweg');

  // 3 · meldkamer ziet het zonder verversen
  await expect(page.getByText('Ontvangen door Eva Jansen via app')).toBeVisible({ timeout: 5000 });
  await expect(page.getByRole('button', { name: 'Onderweg', pressed: true })).toBeVisible();
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/meldkamer-uitgezet.png' });

  // 4 · tweede opdracht, niet bevestigd: de server zet hem door
  await page.getByRole('textbox', { name: 'Opdracht' }).fill('Deken halen bij de garderobe');
  await page.locator('[data-uitzetten]').getByRole('button', { name: /^Eva Jansen/ }).click();
  await page.getByRole('button', { name: 'Uitzetten', exact: true }).click();
  await expect(evaP.getByRole('alertdialog', { name: 'Nieuwe opdracht' })).toBeVisible({ timeout: 5000 });
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.opdracht set uitgezet_op = now() - interval '181 seconds' where titel = 'Deken halen bij de garderobe' and status = 'Uitgezet'")`);

  await expect(page.getByRole('status').filter({ hasText: /Niet bevestigd na 3:\d\d · doorgezet naar teamleider Sanne de Vries/ }))
    .toBeVisible({ timeout: 8000 });
  await expect(evaP.getByText(/doorgezet naar teamleider Sanne de Vries/)).toBeVisible({ timeout: 5000 });
  // De kaart van DEZE opdracht (eerdere testruns kunnen er ook nog staan).
  const kaart = tlP.locator('div').filter({ has: tlP.getByText('Deken halen bij de garderobe', { exact: true }) })
    .filter({ has: tlP.getByRole('button', { name: 'Overnemen' }) }).last();
  await expect(kaart).toBeVisible({ timeout: 5000 });
  await expect(kaart).toContainText('NIET BEVESTIGD', { ignoreCase: true });
  if (process.env.SCHERMAFDRUK_MAP) await tlP.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/mobiel-teamleider.png' });
  await kaart.getByRole('button', { name: 'Bevestigd via portofoon' }).click();
  await expect(page.getByText('Ontvangen door Sanne de Vries via portofoon (teamleider)')).toBeVisible({ timeout: 5000 });
  await expect(evaP.getByRole('alertdialog')).toBeHidden({ timeout: 5000 });

  // 5 · de teamleider vraagt terugzetten; alleen de centralist doet het (Boaz, 08-12-2026)
  const evaKaart = evaP.locator('[data-opdracht]').filter({ hasText: 'EHBO naar de biljartzaal' });
  await evaKaart.getByRole('button', { name: 'Afronden' }).click();
  await evaKaart.getByRole('group', { name: 'Hoe liep het af' }).getByRole('button', { name: 'Overgedragen aan EHBO of ambulance' }).click();
  const teamkaart = tlP.locator('[data-teamopdracht]').filter({ hasText: 'EHBO naar de biljartzaal' }).first();
  await expect(teamkaart).toContainText('Afgerond', { timeout: 5000 });
  await teamkaart.getByRole('button', { name: 'Terugzetten vragen' }).click();
  await teamkaart.getByRole('button', { name: 'Onderweg' }).click();
  await teamkaart.getByLabel('Reden').fill('patiënt nog niet overgedragen');
  await teamkaart.getByRole('button', { name: 'Vraag de centralist' }).click();
  await expect(teamkaart).toContainText('ligt bij de centralist');
  const verzoek = page.getByRole('alert').filter({ hasText: 'Sanne de Vries vraagt terug te zetten naar Onderweg' });
  await expect(verzoek).toBeVisible({ timeout: 5000 });
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/meldkamer-verzoek.png' });
  await verzoek.getByRole('button', { name: 'Terugzetten naar Onderweg' }).click();
  await expect(verzoek).toBeHidden();
  await expect(page.getByText(/Teruggezet naar Onderweg/)).toBeVisible();
  await expect(evaKaart.locator('[data-status]')).toHaveText('Onderweg', { timeout: 5000 });
});
