import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno } from './helpers';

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
  await expect(page.locator('[data-tik]').first()).toContainText(/getikt \d\d:\d\d:\d\d · binnen/);

  // Snel uitzetten: één klik naar wie op dezelfde post staat.
  const snel = page.getByRole('group', { name: 'Snel uitzetten' });
  await expect(snel).toContainText("Op Hoofdingang:");
  await expect(snel).toContainText(KEES);
  await expect(snel).not.toContainText(BAS);
  await shot(page, 'meldkamer-getikt-snel');
  await snel.getByRole('button', { name: new RegExp(`Op Hoofdingang`) }).click();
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
