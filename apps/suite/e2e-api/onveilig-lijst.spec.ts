import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno } from './helpers';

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

  // 2. De meldkamer registreert er een die via de portofoon binnenkwam.
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  bewaak(page);
  const pid = await sineRegno(page);
  const r = await page.request.post('/api/sak/registraties', { data: {
    id: randomUUID(), project: pid, categorie: 'p-Onveilige situatie', locatie: `Nooduitgang ${k}`,
    tekst: `kratten voor de deur ${k}`, kanaal: 'portofoon' } });
  expect(r.ok(), await r.text()).toBe(true);

  // 3. De lijst, vanuit de meldkamer te openen.
  await page.goto(`/sak/meldkamer?project=${pid}`);
  await page.locator('[data-link-onveilig]').click();
  await expect(page).toHaveURL(/\/sak\/onveilig\?project=/);
  const glas = page.locator('[data-situatie]', { hasText: `Kapot glas op de trap ${k}` });
  const porto = page.locator('[data-situatie]', { hasText: `kratten voor de deur ${k}` });
  await expect(glas).toContainText('Schoonmaak (app)');
  await expect(glas).not.toContainText('[Onveilige situatie]');
  await expect(glas.locator('[data-status]')).toContainText('Open, nog niet opgepakt');
  await expect(porto).toContainText('Beveiliging (portofoon)');
  await expect(page.getByRole('button', { name: /Nog open/ })).toBeVisible();
  await shot(page, 'onveilig-lijst', true);

  // 4. Jan vinkt de glasscherven af op zijn telefoon.
  const tel2 = await toestel(browser, jan);
  const kaart2 = tel2.locator('[data-onveilig]', { hasText: `Kapot glas op de trap ${k}` });
  await expect(kaart2).toBeVisible();
  await shot(tel2, 'mobiel-onveilig-afvinken');
  await kaart2.getByRole('button', { name: /opgelost/ }).click();
  await expect(kaart2).toHaveCount(0);
  await tel2.close();

  // 5. In de meldkamer: opgelost, en weg onder "Nog open".
  await page.reload();
  await expect(glas.locator('[data-status]')).toContainText('Opgelost');
  await page.getByRole('button', { name: /Nog open/ }).click();
  await expect(glas).toHaveCount(0);
  await expect(porto).toBeVisible();
  expect(fouten).toEqual([]);
});
