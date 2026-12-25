import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno, meldingTab } from './helpers';

// Auditpunten voor de generale repetitie (Boaz, 10-12-2026).

const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};

function personeel(naam: string, rol: string, post: string) {
  const a = maakAccount(naam, 'personeel');
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", sys.argv[2], sys.argv[3]))`, a.email, rol, post);
  return a;
}

async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}

/** Zoals de wachtrij van de telefoon: getikt `wacht_s` geleden, nu pas verstuurd. */
const uitWachtrij = (wacht_s: number) => {
  const nu = Date.now();
  return { 'X-Getikt': new Date(nu - wacht_s * 1000).toISOString(), 'X-Verstuurd': new Date(nu).toISOString() };
};

test('1, 9, 14 · tiktijd met seconden, één alarmbalk per persoon met oppakken, geluid, snel uitzetten', async ({ page, browser }) => {
  test.setTimeout(120_000);
  // Open hulpvragen van eerdere tests eerst dicht: er staan hooguit drie balken.
  python(`
from sak_api.db import pool
with pool().connection() as con:
    con.execute("update sak.melding set status = 'Opgelost' where soort like 'hulp-%' and status <> 'Opgelost'")`);
  const k = randomUUID().slice(0, 4);
  const BAS = `Bas Kelder ${k}`, KEES = `Kees Deur ${k}`;
  const bas = personeel(BAS, 'Beveiliger', 'Hoofdingang');
  personeel(KEES, 'Beveiliger', 'Hoofdingang');

  await page.addInitScript(() => { (window as unknown as { __sakGeluid: string[] }).__sakGeluid = []; });
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);
  await page.goto(`/sak/meldkamer?project=${pid}`);
  // Een browser laat pas geluid toe na een klik.
  await page.locator('header').click({ position: { x: 600, y: 20 } });
  await expect(page.getByRole('button', { name: 'Geluid uitzetten' })).toContainText('Geluid aan');
  await page.waitForTimeout(400);

  // Bas drukt in de kelder op rood; het komt 3 minuten later binnen. Daarna ook EHBO.
  const tel = await toestel(browser, bas);
  const rood = randomUUID();
  expect((await tel.request.post('/api/mobiel/hulp', { data: { id: rood, knop: 'rood' }, headers: uitWachtrij(180) })).status()).toBe(200);
  const balk = page.locator(`[data-nood-persoon="${BAS}"]`);
  await expect(balk).toContainText('Spoed: hulp nodig');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sakGeluid: string[] }).__sakGeluid)).toContain('spoed');
  expect((await tel.request.post('/api/mobiel/hulp', { data: { id: randomUUID(), knop: 'ehbo' } })).status()).toBe(200);
  await expect(balk).toContainText('Spoed en EHBO');
  await expect(balk).toContainText('2× gedrukt');
  await expect(page.locator('[data-nood-persoon]', { hasText: BAS })).toHaveCount(1);
  await shot(page, 'meldkamer-noodbalk-persoon');

  // Eén klik pakt alles van Bas op; de balk blijft, rustig, met de naam erop.
  await balk.getByRole('button', { name: 'Oppakken' }).click();
  await expect(balk).toContainText('Opgepakt · Sam Centralist');

  // Tiktijd met seconden, apart van binnen.
  await page.goto(`/sak/meldkamer?project=${pid}&m=${rood}`);
  await expect(page.locator('[data-getikt]')).toContainText(/Getikt \d\d:\d\d:\d\d · binnen \d\d:\d\d:\d\d/);
  await meldingTab(page, 'Verloop');
  await expect(page.locator('[data-tik]').first()).toContainText(/getikt \d\d:\d\d:\d\d · binnen/);
  await meldingTab(page, 'Sturen');

  // Snel uitzetten: één klik naar wie op dezelfde post staat.
  const snel = page.getByRole('group', { name: 'Snel uitzetten' });
  await expect(snel).toContainText("op Hoofdingang");
  await expect(snel).toContainText(KEES);
  await expect(snel).not.toContainText(BAS);
  await shot(page, 'meldkamer-getikt-snel');
  await snel.getByRole('button', { name: new RegExp(`op Hoofdingang`) }).click();
  await expect(page.locator('[data-opdracht]')).toContainText(KEES);

  // Geluid uit: geen geluid meer bij een nieuwe publieke melding.
  await page.getByRole('button', { name: 'Geluid uitzetten' }).click();
  await expect(page.getByRole('button', { name: 'Geluid aanzetten' })).toContainText('Geluid uit');
  const voor = await page.evaluate(() => (window as unknown as { __sakGeluid: string[] }).__sakGeluid.length);
  await page.request.post('/api/publiek/minerva/sine-regno/melding', {
    data: { id: randomUUID(), sub: 'Overlast', plaats: 'club', locatie: 'Bar', tekst: 'harde muziek', contact: { anon: true } },
    headers: { 'x-forwarded-for': `10.8.${Math.floor(Math.random() * 250)}.1` } });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as unknown as { __sakGeluid: string[] }).__sakGeluid.length)).toBe(voor);
  python(`
from sak_api.db import pool
with pool().connection() as con:
    con.execute("update sak.melding set status = 'Opgelost' where soort like 'hulp-%' and status <> 'Opgelost'")`);
});

test('3, 4 · soort en kanaal, dubbel gemeld samenvoegen en hoger in de lijst', async ({ page }) => {
  test.setTimeout(120_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);
  const k = randomUUID().slice(0, 4);
  const meld = async (sub: string, locatie: string, tekst: string) => {
    const id = randomUUID();
    const r = await page.request.post('/api/publiek/minerva/sine-regno/melding', {
      data: { id, sub, plaats: 'club', locatie, tekst: `${tekst} ${k}`, contact: { anon: true } },
      headers: { 'x-forwarded-for': `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
    expect(r.status()).toBe(200);
    return id;
  };
  // Eerst één losse P2, dan drie keer dezelfde P3: samen gemeld moet die boven de P2 komen.
  const los = await meld('Onveilige situatie', 'Trappen', 'losse traptree');
  const hoofd = await meld('Overlast in de buurt', 'Pantry', 'harde muziek buren');
  const twee = await meld('Overlast in de buurt', 'Pantry', 'muziek te hard');
  const drie = await meld('Overlast in de buurt', 'Pantry', 'nog steeds herrie');

  await page.goto(`/sak/meldkamer?project=${pid}&m=${twee}`);
  // Soort en kanaal staan bij elke melding.
  await expect(page.locator('[data-soort]')).toContainText('via website');
  const voorstel = page.getByRole('group', { name: 'Mogelijk dezelfde' });
  const hoofdNr = (await (await page.request.get(`/api/sak/meldingen/${hoofd}`)).json()).nummer;
  await expect(voorstel.locator(`[data-kandidaat="${hoofdNr}"]`)).toContainText('zelfde plek');
  await page.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP ?? '/tmp'}/meldkamer-mogelijk-dezelfde.png` });
  await voorstel.getByRole('button', { name: `Hoort bij ${hoofdNr}` }).click();
  await expect(page.getByRole('region', { name: 'Erbij gemeld' })).toContainText('2× gemeld');

  await page.goto(`/sak/meldkamer?project=${pid}&m=${drie}`);
  await page.getByRole('group', { name: 'Mogelijk dezelfde' }).getByRole('button', { name: `Hoort bij ${hoofdNr}` }).click();
  await expect(page.getByRole('region', { name: 'Erbij gemeld' })).toContainText('3× gemeld · staat hoger in de lijst');

  // In de lijst: één kaart met 3× gemeld, boven de losse P2; de dubbele staan niet meer open.
  const kaart = page.locator(`[data-melding="${hoofdNr}"]`);
  await expect(kaart.locator('[data-aantal="3"]')).toBeVisible();
  const volgorde = await page.locator('[data-melding]').evaluateAll(els => els.map(e => e.getAttribute('data-melding')));
  const losNr = (await (await page.request.get(`/api/sak/meldingen/${los}`)).json()).nummer;
  expect(volgorde.indexOf(hoofdNr)).toBeLessThan(volgorde.indexOf(losNr));
  const tweeNr = (await (await page.request.get(`/api/sak/meldingen/${twee}`)).json()).nummer;
  expect(volgorde).not.toContain(tweeNr);
  await page.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP ?? '/tmp'}/meldkamer-samengevoegd.png` });

  // Een samengevoegde melding laat zien waar hij bij hoort, en kan los.
  await page.goto(`/sak/meldkamer?project=${pid}&m=${drie}&filter=alle`);
  await expect(page.getByRole('status').filter({ hasText: `Hoort bij ${hoofdNr}` })).toBeVisible();

  // Dashboard: per soort, met het kanaal erbij; dubbel telt niet apart.
  await page.goto(`/sak/dashboard?project=${pid}`);
  await expect(page.locator('[data-kanalen]').filter({ hasText: 'Website' }).first()).toBeVisible();
  await expect(page.getByText(/dubbel gemeld en samengevoegd/)).toBeVisible();
  await page.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP ?? '/tmp'}/dashboard-soort-kanaal.png`, fullPage: true });
  expect(fouten).toEqual([]);
});
