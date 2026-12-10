import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, eigenAfzender } from './helpers';

// De kernstroom van begin tot eind, met de klikken geteld: melding binnen,
// toewijzen, afhandelen op de telefoon, afsluiten. Dit is de meetlat voor
// het stroomlijnen: de tellingen staan in de testnaam en in stroom-telling.json.

const telling: Record<string, number> = {};
function teller(naam: string) {
  telling[naam] = 0;
  return async (l: Locator) => { telling[naam]++; await l.click(); };
}
const foto = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};

function inProject(email: string, rol: string, post: string) {
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", sys.argv[2], sys.argv[3]))`, email, rol, post);
}
async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}

test('ST · publieke melding: toewijzen, afhandelen op de telefoon, afsluiten', async ({ browser, request }) => {
  test.setTimeout(120_000);
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.personeel set actief = false")`);
  const mk = maakAccount('Sam Centralist', 'centralist');
  const bev = maakAccount('Bram Bakker', 'personeel'); inProject(bev.email, 'Beveiliger', 'Biljartzaal');
  const ehbo = maakAccount('Eva Jansen', 'personeel'); inProject(ehbo.email, 'EHBO', 'Garderobe');

  const kenmerk = 'Twee jongens duwen elkaar bij de bar ' + randomUUID().slice(0, 4);
  const r = await request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: randomUUID(), sub: 'Ruzie of agressie', plaats: 'club', locatie: 'Biljartzaal', tekst: kenmerk, contact: { anon: true } } });
  expect(r.ok(), await r.text()).toBe(true);

  const tel = await toestel(browser, bev);
  await foto(tel, 'voor-mobiel-rust');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const mkP = await ctx.newPage();
  await inloggen(mkP, mk, '/sak/meldkamer');
  await expect(mkP.getByRole('button', { name: new RegExp(kenmerk) }).first()).toBeVisible();
  await foto(mkP, 'voor-meldkamer-lijst');

  // Meldkamer: kiezen en toewijzen (snel uitzetten: één klik naar wie op die post staat)
  const mkKlik = teller('meldkamer');
  await mkKlik(mkP.getByRole('button', { name: new RegExp(kenmerk) }).first());
  await foto(mkP, 'voor-meldkamer-detail');
  await mkKlik(mkP.getByRole('group', { name: 'Snel uitzetten' }).getByRole('button', { name: /Bram Bakker/ }));
  await expect(mkP.getByRole('status').filter({ hasText: /Wacht op ontvangst/ })).toBeVisible();

  // Telefoon: ontvangen, onderweg, ter plaatse, verslag met afloop, afronden
  const tKlik = teller('telefoon');
  const dlg = tel.getByRole('alertdialog', { name: 'Nieuwe opdracht' });
  await expect(dlg).toBeVisible({ timeout: 8000 });
  await foto(tel, 'voor-mobiel-nieuw');
  await tKlik(dlg.getByRole('button', { name: 'Ontvangen' }));
  await tKlik(tel.getByRole('button', { name: 'Onderweg' }));
  await tKlik(tel.getByRole('button', { name: 'Ter plaatse' }));
  await foto(tel, 'voor-mobiel-ter-plaatse');
  await tKlik(tel.getByRole('button', { name: /^edit_note\s*Verslag$|^Verslag$/ }));
  await tel.getByRole('textbox', { name: 'Wat is er gebeurd' }).fill('Uit elkaar gehaald, beiden rustig.');
  const afloop = tel.getByRole('group', { name: 'Hoe liep het af' }).getByRole('button').first();
  if (await afloop.count()) await tKlik(afloop);
  else await tel.getByLabel('Hoe liep het af').selectOption({ index: 1 });
  await foto(tel, 'voor-mobiel-verslag');
  await tKlik(tel.getByRole('button', { name: 'Versturen en afronden' }));
  await expect(tel.getByText('Geen acties voor jou. Blijf op je post.')).toBeVisible({ timeout: 8000 });
  await foto(tel, 'voor-mobiel-klaar');

  // Meldkamer: is hij al dicht? Zo niet: afsluiten.
  await expect(mkP.getByText(/Afgerond door Bram Bakker|Afgerond/).first()).toBeVisible({ timeout: 8000 });
  await foto(mkP, 'voor-meldkamer-afgerond');
  if (await mkP.getByRole('button', { name: /Afsluiten: opgelost/ }).isVisible()) {
    await mkKlik(mkP.getByRole('button', { name: /Afsluiten: opgelost/ }));
  }
  await expect(mkP.getByText(/Opgelost door|Afgerond door/).first()).toBeVisible();

  console.log('KLIKTELLING ' + JSON.stringify(telling));
});
