import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno, mkMenu } from './helpers';

// Boaz 15-12-2026: "zorg ook dat als iemand een onveilige situatie doorstuurt dat
// dat dan ook op de lijst komt. Er moet sowieso nog een duidelijke lijst gemaakt
// worden met onveilige situaties."
// Een schoonmaker meldt vanaf de telefoon, de meldkamer registreert er één die via
// de portofoon binnenkwam; beide staan op de lijst. Op de telefoon vinkt de
// beveiliger hem af; in de meldkamer staat hij daarna als opgelost.

function inProject(email: string, rol: string, post: string) {
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", sys.argv[2], sys.argv[3]))`, email, rol, post);
}

const fouten: string[] = [];
const bewaak = (p: Page) => p.on('pageerror', e => fouten.push(e.message));
const shot = async (p: Page, naam: string, volledig = false) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png`, fullPage: volledig });
};

async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  bewaak(p);
  await inloggen(p, a, '/sak/mobiel');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}

test('onveilige situaties · van de telefoon en de portofoon op één lijst, afvinken op de telefoon', async ({ page, browser }) => {
  test.setTimeout(120_000);
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.personeel set actief = false")`);
  const k = randomUUID().slice(0, 4);
  const kim = maakAccount('Kim de Wit', 'personeel'); inProject(kim.email, 'Schoonmaak', 'Toiletten');
  const jan = maakAccount('Jan Beveiliger', 'personeel'); inProject(jan.email, 'Beveiliger', 'Hoofdingang');

  // 1. Kim (schoonmaak) ziet glas en meldt het vanaf de telefoon.
  const tel = await toestel(browser, kim);
  const sectie = tel.getByRole('region', { name: 'Onveilige situaties' });
  await expect(sectie.getByText('Onveilige situaties · afvinken')).toBeVisible();
  await sectie.getByRole('button', { name: 'Onveilige situatie melden' }).click();
  const vorm = tel.getByRole('form', { name: 'Onveilige situatie melden' });
  await expect(vorm.getByLabel('Waar')).toHaveValue('Toiletten');            // de eigen post staat er al
  await vorm.getByLabel('Waar').fill(`Trap naar de kelder ${k}`);
  await vorm.getByLabel('Wat is er onveilig').fill(`Kapot glas op de trap ${k}`);
  await expect(vorm.getByRole('button', { name: 'Naar de meldkamer' })).toBeEnabled();
  await shot(tel, 'mobiel-onveilig-melden');
  await vorm.getByRole('button', { name: 'Naar de meldkamer' }).click();
  await expect(sectie.getByRole('status')).toContainText(/Onveilige situatie M-\d{4} staat bij de meldkamer/);
  const kaart = sectie.locator('[data-onveilig]', { hasText: `Kapot glas op de trap ${k}` });
  await expect(kaart).toContainText(`Trap naar de kelder ${k}`);
  await tel.close();

  // 2. De meldkamer opent de lijst vanuit de zijbalk: een lijst, geen uitdraai (Boaz 16-12-2026).
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  bewaak(page);
  const pid = await sineRegno(page);
  await page.goto(`/sak/meldkamer?project=${pid}`);
  await mkMenu(page, 'Afhandelen');
  await page.locator('[data-link-onveilig]').click();
  await expect(page).toHaveURL(new RegExp(`/sak/onveilig\\?project=${pid}$`));
  await expect(page.getByRole('form', { name: 'Uitdraai maken' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Rapport maken en overdragen' })).toBeVisible();

  // 3. Er komt er een binnen via de portofoon: hier melden.
  // Het meldvak staat er meteen, in de stijl van "+ Melding" in de meldkamer (Boaz 17-12-2026).
  const meld = page.getByRole('group', { name: 'Onveilige situatie melden' });
  await expect(meld.getByRole('button', { name: 'Onveilige situatie', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(meld.getByRole('button', { name: 'Portofoon' })).toHaveAttribute('aria-pressed', 'true');
  await meld.getByLabel('Waar').fill(`Nooduitgang ${k}`);
  await meld.getByLabel('Wat is er onveilig').fill(`kratten voor de deur ${k}`);
  await shot(page, 'onveilig-lijst-melden');
  await meld.getByRole('button', { name: 'Melding openen' }).click();
  await expect(meld.getByRole('status')).toContainText(`Gemeld: Nooduitgang ${k}`);
  await expect(meld.getByLabel('Waar')).toHaveValue('');                     // klaar voor de volgende

  // Beide staan erop (filter "Nog open"), en een klik toont de details.
  const glas = page.locator('[data-situatie]', { hasText: `Kapot glas op de trap ${k}` });
  const porto = page.locator('[data-situatie]', { hasText: `kratten voor de deur ${k}` });
  await expect(glas.locator('[data-status]')).toContainText('Open, nog niet opgepakt');
  await expect(porto).toBeVisible();
  await glas.getByRole('button').first().click();
  const details = glas.getByRole('region', { name: /Details/ });
  await expect(details).toContainText('Schoonmaak (app)');
  await expect(details).not.toContainText('[Onveilige situatie]');
  await expect(details.getByRole('link', { name: /Openen in de meldkamer/ })).toHaveAttribute('href', /m=/);
  await porto.getByRole('button').first().click();
  await expect(porto.getByRole('region', { name: /Details/ })).toContainText('Beveiliging (portofoon)');
  await shot(page, 'onveilig-lijst', true);

  // 4. Jan vinkt de glasscherven af op zijn telefoon.
  const tel2 = await toestel(browser, jan);
  const kaart2 = tel2.locator('[data-onveilig]', { hasText: `Kapot glas op de trap ${k}` });
  await expect(kaart2).toBeVisible();
  await shot(tel2, 'mobiel-onveilig-afvinken');
  await kaart2.getByRole('button', { name: /opgelost/ }).click();
  await expect(kaart2).toHaveCount(0);
  await tel2.close();

  // 4b. Melden mag iedereen (Boaz 17-12-2026), ook extern: alleen melden, geen afvinklijst.
  const agent = maakAccount('Agent Bakker', 'personeel'); inProject(agent.email, 'Politie', '');
  const tel3 = await toestel(browser, agent);
  const sectie3 = tel3.getByRole('region', { name: 'Onveilige situaties' });
  await expect(sectie3.getByText('Onveilige situaties · afvinken')).toHaveCount(0);
  await expect(sectie3.locator('[data-onveilig]')).toHaveCount(0);
  await sectie3.getByRole('button', { name: 'Onveilige situatie melden' }).click();
  const vorm3 = tel3.getByRole('form', { name: 'Onveilige situatie melden' });
  await vorm3.getByLabel('Waar').fill(`Fietsenstalling ${k}`);
  await vorm3.getByLabel('Wat is er onveilig').fill(`losse stoeptegel ${k}`);
  await vorm3.getByRole('button', { name: 'Naar de meldkamer' }).click();
  await expect(sectie3.getByRole('status')).toContainText(/staat bij de meldkamer/);
  await shot(tel3, 'mobiel-onveilig-extern');
  await tel3.close();

  // 5. In de lijst: weg onder "Nog open", opgelost onder "Alles".
  await page.reload();
  await expect(glas).toHaveCount(0);
  await expect(porto).toBeVisible();
  await expect(page.locator('[data-situatie]', { hasText: `losse stoeptegel ${k}` })).toBeVisible();
  await page.getByRole('button', { name: /^Alles/ }).click();
  await expect(glas.locator('[data-status]')).toContainText('Opgelost');
  // De uitdraai blijft een eigen stap.
  await page.getByRole('link', { name: 'Rapport maken en overdragen' }).click();
  await expect(page.getByRole('form', { name: 'Uitdraai maken' })).toBeVisible();
  expect(fouten).toEqual([]);
});
