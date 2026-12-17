import { test, expect, type Browser } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python } from './helpers';

// Hulpknoppen en berichten (Boaz, 08-12-2026): rood komt als noodbalk bij de
// meldkamer, sanitair krijgt akkoord, en berichten gaan heen en terug.

async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}
const shot = async (p: import('@playwright/test').Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};

test('hulpknop rood, sanitair met akkoord, en berichten heen en terug', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const k = randomUUID().slice(0, 4);
  const BAS = `Bas Beveiliger ${k}`;
  const bas = maakAccount(BAS, 'personeel');
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", "Hoofdingang"))`, bas.email);

  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = (await (await page.request.get('/api/sak/projecten')).json()).opdrachtgevers
    .flatMap((o: { projecten: { id: string; naam: string }[] }) => o.projecten).find((p: { naam: string }) => p.naam === 'Sine Regno').id;
  await page.goto(`/sak/meldkamer?project=${pid}`);
  await page.waitForTimeout(400);   // stroom open

  // ---- rood
  const tel = await toestel(browser, bas);
  for (const n of ['Spoed', 'Assistentie', 'Hulp', 'Sanitair', 'EHBO'])
    await expect(tel.getByRole('button', { name: new RegExp('^' + n) })).toBeVisible();
  await shot(tel, 'mobiel-hulpknoppen');
  await tel.locator('[data-knop="rood"]').click();
  const dlg = tel.getByRole('dialog', { name: 'Spoed' });
  await expect(dlg).toContainText('Je positie: Hoofdingang');
  await shot(tel, 'mobiel-hulp-bevestigen');
  await dlg.getByRole('button', { name: 'Versturen' }).click();
  const rood = tel.locator('[data-hulpvraag="rood"]');
  await expect(rood).toContainText('wacht tot de meldkamer hem oppakt');
  // Rood sluit de meldkamer, niet de medewerker.
  await expect(rood.getByRole('button')).toHaveCount(0);

  const balk = page.locator('[data-nood]', { hasText: BAS });
  await expect(balk).toContainText('Spoed: hulp nodig');
  await expect(balk).toContainText('Hoofdingang');
  await shot(page, 'meldkamer-noodbalk');
  // Oppakken in één klik vanaf de balk (audit punt 14); de balk blijft, rustig, met wie hem heeft.
  await balk.getByRole('button', { name: 'Oppakken' }).click();
  await expect(page.getByText('Hulpknop rood (spoed)')).toBeVisible();
  await expect(balk).toContainText('Opgepakt · Sam Centralist');
  await expect(balk.getByRole('button', { name: 'Oppakken' })).toHaveCount(0);
  await expect(rood).toContainText('Opgepakt door Sam Centralist');

  // ---- sanitair
  await tel.locator('[data-knop="sanitair"]').click();
  const san = tel.getByRole('dialog', { name: 'Sanitair' });
  await expect(san.getByRole('button', { name: 'Versturen' })).toBeDisabled();
  await san.getByRole('button', { name: 'Eten' }).click();
  await san.getByRole('button', { name: 'Versturen' }).click();
  const eten = tel.locator('[data-hulpvraag="sanitair"]');
  await expect(eten).toContainText('Wacht op akkoord');

  const lijst = (await (await page.request.get(`/api/sak/meldingen?project=${pid}`)).json()).meldingen;
  const sid = lijst.find((m: { soort: string; door: string }) => m.soort === 'hulp-sanitair' && m.door === BAS).id;
  await page.goto(`/sak/meldkamer?project=${pid}&m=${sid}`);
  await page.getByLabel('Toelichting bij het antwoord').fill('kwartier');
  await page.getByRole('button', { name: 'Akkoord' }).click();
  await expect(page.getByText('Akkoord gegeven')).toBeVisible();
  await expect(eten).toContainText('Akkoord van Sam Centralist: kwartier');
  // Het antwoord komt ook als bericht binnen.
  await expect(tel.locator('[data-nieuwbericht]')).toContainText('Eten: akkoord');
  await shot(tel, 'mobiel-sanitair-akkoord');
  await eten.getByRole('button', { name: 'Ik ben terug' }).click();
  await expect(eten).toHaveCount(0);

  // ---- berichten
  await page.getByRole('button', { name: 'Berichten' }).click();
  const paneel = page.getByRole('region', { name: 'Berichten', exact: true });
  await paneel.getByRole('button', { name: 'P1' }).click();
  await paneel.getByLabel('Bericht', { exact: true }).fill(`Alle eenheden naar de foyer ${k}`);
  await paneel.getByRole('button', { name: 'Verstuur' }).click();
  await expect(paneel).toContainText(`Alle eenheden naar de foyer ${k}`);

  const strook = tel.locator('[data-nieuwbericht]');
  await expect(strook).toContainText(`Alle eenheden naar de foyer ${k}`);
  await strook.click();
  await expect(tel.getByText(`Alle eenheden naar de foyer ${k}`)).toBeVisible();
  await tel.getByRole('button', { name: 'Op post' }).click();
  await shot(tel, 'mobiel-berichten');
  await expect(paneel).toContainText(`${BAS} → meldkamer`);
  await expect(paneel).toContainText('Op post · Hoofdingang');
  await shot(page, 'meldkamer-berichten');
  // Gelezen op de tab Berichten: geen teller meer.
  await expect(tel.getByLabel(/nieuw$/)).toHaveCount(0);
});
