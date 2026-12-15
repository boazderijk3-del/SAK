import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno, beheerTab } from './helpers';

// Pilotwensen (Boaz 13-12-2026): standaardtaken klaarzetten en herhalen, de
// hoofd beveiliging en de teamleider als meldkamer, afgehandelde meldingen met
// notities, de service medewerker die incheckt en spullen uitgeeft, en de
// links naar de publieke pagina en de mobiele meldkamer.

const TELEFOON = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};
const steektUit = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
function plaats(email: string, rol: string, post = 'Centrale Hal') {
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", sys.argv[2], sys.argv[3]))`, email, rol, post);
}
async function telefoon(browser: Browser, a: { email: string; geheim: string }, naar = '/') {
  const ctx = await browser.newContext(TELEFOON);
  const p = await ctx.newPage();
  await inloggen(p, a, naar);
  return p;
}

test('standaardtaak klaarzetten in de meldkamer en met één tik in de lijst', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  await expect(page.locator('[data-link-mobiel]')).toBeVisible({ timeout: 10_000 });
  const pid = await sineRegno(page);
  await page.goto(`/sak/meldkamer?project=${pid}`);
  await expect(page.locator('[data-link-mobiel]')).toHaveAttribute('href', /\/sak\/meldkamer\/mobiel/);

  const titel = 'Rondje toiletten ' + randomUUID().slice(0, 4);
  await page.locator('[data-open-standaard]').click();
  const vak = page.getByRole('region', { name: 'Standaardtaken' });
  await vak.getByRole('button', { name: '+ Standaardtaak klaarzetten' }).click();
  const f = vak.getByRole('form', { name: 'Nieuwe standaardtaak' });
  await f.getByLabel('Wat moet er gebeuren').fill(titel);
  await f.getByLabel('Plek').fill('Toiletten 1e');
  await f.getByRole('button', { name: 'Klaarzetten' }).click();
  const rij = vak.locator(`[data-standaardtaak="${titel}"]`);
  await expect(rij).toBeVisible();
  await shot(page, 'meldkamer-standaardtaken');
  await rij.getByRole('button', { name: 'In de lijst' }).click();
  // Een gewone nieuwe melding, met zijn herkomst.
  await expect(page.getByRole('button', { name: new RegExp(titel) }).first()).toBeVisible({ timeout: 5000 });
  await expect(page.locator('[data-uit-standaard]')).toBeVisible();
  await shot(page, 'meldkamer-standaardtaak-gezet');
  expect(fouten).toEqual([]);
});

test('hoofd beveiliging: meldkamer op de telefoon, Beheer voor personeel, afgehandeld met notitie', async ({ browser }) => {
  test.setTimeout(120_000);
  const k = randomUUID().slice(0, 4);
  const hb = maakAccount(`Henk Hoofd ${k}`, 'personeel');
  plaats(hb.email, 'Hoofd beveiliging');

  // Een afgehandelde melding om op terug te kijken.
  const tekst = 'e2e afgehandeld ' + k;
  const plek = 'Garderobe ' + k;
  python(`
import sys, uuid
from sak_api import db
with db.pool().connection() as con:
    p = con.execute("select p.id, p.opdrachtgever_id from ssot.project p where p.slug = 'sine-regno'").fetchone()
    con.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, type, prioriteit, status, locatie, tekst)"
                " values (%s, %s, %s, now(), 'medewerker', 'Overig', 'P3', 'Opgelost', %s, %s)",
                (uuid.uuid4(), p["opdrachtgever_id"], p["id"], sys.argv[2], sys.argv[1]))`, tekst, plek);

  const tel = await telefoon(browser, hb);
  const fouten: string[] = [];
  tel.on('pageerror', e => fouten.push(e.message));
  await expect(tel).toHaveURL(/\/sak\/mobiel/);
  const snel = tel.locator('[data-snelkoppelingen]');
  await expect(snel.locator('[data-snel="meldkamer"]')).toBeVisible();
  await expect(snel.locator('[data-snel="inchecken"]')).toBeVisible();
  await expect(snel.locator('[data-snel="meldpagina"]')).toHaveAttribute('href', /\/minerva\/sine-regno/);
  await shot(tel, 'app-hoofd-snelkoppelingen');
  expect(await steektUit(tel)).toBe(false);

  // Afgehandeld + notitie.
  await tel.getByRole('button', { name: /Afgehandeld/ }).click();
  await tel.getByRole('button', { name: 'Alles' }).click();
  const m = tel.locator('[data-afgehandeld-melding]', { hasText: plek });
  await m.getByRole('button').first().click();
  await m.getByLabel('Notitie').fill('Navraag gedaan bij garderobe, jas teruggevonden.');
  await m.getByRole('button', { name: 'Notitie toevoegen' }).click();
  await expect(m.locator('[data-notitie]', { hasText: 'jas teruggevonden' })).toBeVisible();
  await shot(tel, 'app-afgehandeld-notitie');

  // Mobiele meldkamer van alleen dit evenement.
  await tel.getByRole('button', { name: /Taken/ }).first().click();
  await snel.locator('[data-snel="meldkamer"]').click();
  await expect(tel).toHaveURL(/\/sak\/meldkamer\/mobiel/);
  await expect(tel.locator('[data-verbinding="ok"]')).toBeVisible({ timeout: 15_000 });
  await expect(tel.locator('[data-link-meldpagina]')).toBeVisible();
  await tel.getByRole('button', { name: 'Standaard' }).click();
  await expect(tel.getByRole('region', { name: 'Standaardtaken' })).toBeVisible();
  await shot(tel, 'mk-mobiel-standaard');
  expect(await steektUit(tel)).toBe(false);

  // Beheer: personeel, geen evenementgegevens.
  const pid = await sineRegno(tel);
  await tel.goto(`/sak/beheer?project=${pid}&tab=indeling`);
  await expect(tel.getByRole('region', { name: 'Teamleider als meldkamer' })).toBeVisible({ timeout: 10_000 });
  await expect(tel.getByRole('tab', { name: 'Evenement' })).toHaveCount(0);
  await expect(tel.getByText('Opdrachten', { exact: true })).toHaveCount(0);
  expect(fouten).toEqual([]);
});

test('teamleider wordt meldkamer als Beheer het aanzet', async ({ browser, page }) => {
  test.setTimeout(90_000);
  const k = randomUUID().slice(0, 4);
  const tl = maakAccount(`Tina Leider ${k}`, 'personeel');
  plaats(tl.email, 'Teamleider');
  await inloggen(page, maakAccount('Bea Beheer', 'beheerder'), '/sak/beheer');
  await expect(page).toHaveURL(/\/sak\/beheer/);
  const pid = await sineRegno(page);

  const zet = async (aan: boolean) => {
    const r = await page.request.put(`/api/sak/beheer/${pid}/veldmeldkamer`, { data: { teamleiders: aan } });
    expect(r.ok(), await r.text()).toBe(true);
  };
  await zet(false);
  const tel = await telefoon(browser, tl);
  await expect(tel.locator('[data-snelkoppelingen]')).toBeVisible();
  await expect(tel.locator('[data-snel="meldkamer"]')).toHaveCount(0);

  await page.goto(`/sak/beheer?project=${pid}&tab=indeling`);
  const veld = page.getByRole('region', { name: 'Teamleider als meldkamer' });
  await veld.getByRole('button', { name: 'Teamleiders mogen meldkamer zijn' }).click();
  await expect(veld.locator('[data-veldmeldkamer="aan"]')).toBeVisible();
  await shot(page, 'beheer-teamleider-meldkamer');
  await beheerTab(page, 'Personeel');
  // De telefoon kolom toont het puntje (uit, zonder pushabonnement).
  await expect(page.locator('[data-meldingen]').first()).toBeVisible();

  await tel.reload();
  await expect(tel.locator('[data-snel="meldkamer"]')).toBeVisible();
  await zet(false);
});

test('service medewerker: in- en uitchecken en spullen uitgeven, verder niets', async ({ browser }) => {
  const k = randomUUID().slice(0, 4);
  const s = maakAccount(`Sanne Service ${k}`, 'personeel');
  plaats(s.email, 'Service medewerker', 'Garderobe');
  const tel = await telefoon(browser, s);
  const fouten: string[] = [];
  tel.on('pageerror', e => fouten.push(e.message));
  const snel = tel.locator('[data-snelkoppelingen]');
  await expect(snel.locator('[data-snel="spullen"]')).toBeVisible();
  await expect(snel.locator('[data-snel="meldkamer"]')).toHaveCount(0);
  const pid = await sineRegno(tel);
  await tel.goto(`/sak/beheer?project=${pid}`);
  await expect(tel.getByRole('link', { name: /Spullen uitgeven/ })).toBeVisible({ timeout: 10_000 });
  await shot(tel, 'beheer-service');
  await tel.goto(`/sak/materiaal?project=${pid}`);
  await expect(tel.getByRole('region', { name: 'Voorraad' })).toBeVisible({ timeout: 10_000 });
  await expect(tel.getByRole('region', { name: 'Materiaal toevoegen' })).toHaveCount(0);
  // De meldkamer blijft dicht.
  expect((await tel.request.get('/api/sak/meldingen')).status()).toBe(403);
  expect(fouten).toEqual([]);
});
