import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno, totp, WACHTWOORD, eigenAfzender } from './helpers';

// Naar een stabiele pilot (08-12-2026): klant-meekijkers met het klantrapport,
// de generale repetitie, en slecht bereik op de telefoon (wachtrij en offline
// openen). Elke pageerror laat de test falen.

const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};
const fouten: string[] = [];
const bewaak = (p: Page) => p.on('pageerror', e => fouten.push(e.message));
async function nieuwVenster(browser: Browser, telefoon = false) {
  const ctx = await browser.newContext(telefoon ? { viewport: { width: 402, height: 874 } } : { viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  bewaak(p);
  return { ctx, p };
}

test('meekijker van de klant: dashboard zonder namen en het klantrapport', async ({ page, browser }) => {
  test.setTimeout(120_000);
  fouten.length = 0;
  bewaak(page);
  // Een onveilige situatie twee keer op dezelfde plek: dat moet terugkomen als knelpunt.
  const k = randomUUID().slice(0, 4);
  for (const tekst of [`nooduitgang vol kratten ${k}`, `weer kratten ${k}, bel 0612345678`]) {
    const r = await page.request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
      id: randomUUID(), sub: 'Onveilige situatie', plaats: 'club', locatie: `Trap ${k}`, tekst,
      contact: { anon: false, naam: 'Lotte Melder', telefoon: '0687654321' } } });
    expect(r.ok()).toBeTruthy();
  }

  await inloggen(page, maakAccount('Boaz Beheer', 'beheerder'), '/sak/opdrachten');
  const minerva = page.getByRole('region', { name: 'L.S.V. Minerva' });
  await minerva.getByRole('button', { name: /Meekijkers/ }).click();
  const groep = page.getByRole('group', { name: 'Meekijkers L.S.V. Minerva' });
  const email = `bestuur-${k}@voorbeeld.nl`;
  await groep.getByLabel('Naam meekijker').fill(`Piet Bestuur ${k}`);
  await groep.getByLabel('E-mail meekijker').fill(email);
  const [antwoord] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/meekijkers') && r.request().method() === 'POST'),
    groep.getByRole('button', { name: 'Toegang geven' }).click(),
  ]);
  const nieuw = (await antwoord.json()).nieuw;
  await expect(groep.locator('[data-wachtwoord]')).toHaveText(nieuw.wachtwoord);
  await expect(groep.locator(`[data-meekijker="${email}"]`)).toContainText(`Piet Bestuur ${k}`);
  await shot(page, 'beheer-meekijkers');

  // De meekijker logt in en komt meteen op Meekijken.
  const { p: klant } = await nieuwVenster(browser);
  await klant.goto('/inloggen');
  await klant.getByLabel('E-mailadres').fill(email);
  await klant.getByLabel('Wachtwoord').fill(nieuw.wachtwoord);
  await klant.getByRole('button', { name: 'Inloggen' }).click();
  await klant.getByPlaceholder('000000').fill(totp(new URL(nieuw.otpauth).searchParams.get('secret')!));
  await klant.getByRole('button', { name: 'Bevestigen' }).click();
  await expect(klant).toHaveURL(/\/klant/);
  await klant.getByLabel('Opdracht').selectOption({ label: 'L.S.V. Minerva · Sine Regno' });
  await expect(klant.getByText('Laatste meldingen')).toBeVisible();
  await expect(klant.locator('body')).not.toContainText('Lotte');
  await expect(klant.locator('body')).not.toContainText('0612345678');
  await shot(klant, 'klant-dashboard');
  // De meldkamer is dicht voor een meekijker.
  expect((await klant.request.get('/api/sak/meldingen')).status()).toBe(403);

  await klant.getByRole('link', { name: 'Klantrapport' }).click();
  const knel = klant.getByRole('region', { name: 'Terugkerende knelpunten' });
  await expect(knel).toContainText(`Trap ${k}`);
  await expect(klant.locator('body')).not.toContainText('Lotte');
  await expect(klant.locator('body')).not.toContainText('0612345678');
  await expect(klant.getByText('[verwijderd]').first()).toBeVisible();
  await shot(klant, 'klantrapport');

  // Intrekken: direct weg.
  await groep.locator(`[data-meekijker="${email}"]`).getByRole('button', { name: 'Intrekken' }).click();
  await expect(groep.locator(`[data-meekijker="${email}"]`)).toContainText('Ingetrokken door');
  expect((await klant.request.get('/api/klant/projecten')).status()).toBe(401);
  expect(fouten).toEqual([]);
});

test('generale repetitie: oefenmeldingen komen op hun tijd binnen', async ({ page }) => {
  test.setTimeout(60_000);
  fouten.length = 0;
  bewaak(page);
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);
  await page.request.post(`/api/sak/beheer/${pid}/oefening/stoppen`);
  await page.goto(`/sak/beheer?project=${pid}&tab=evenement`);
  const paneel = page.getByRole('region', { name: 'Generale repetitie' });
  await paneel.getByLabel('Duur van de oefening').selectOption('15');
  await paneel.getByRole('button', { name: 'Oefening starten' }).click();
  await expect(paneel.locator('[data-oefenstap]')).toHaveCount(7);
  // Tijd vooruit voor de eerste twee; de serverlus (elke 5 s) stuurt ze.
  python(`from sak_api.db import pool
with pool().connection() as c:
    o = c.execute("select id from sak.oefening where gestopt is null order by gestart desc limit 1").fetchone()["id"]
    c.execute("update sak.oefen_stap set tijd = now() - interval '1 second' where id in (select id from sak.oefen_stap where oefening_id = %s order by tijd limit 2)", (o,))`);
  await page.reload();
  await expect(paneel.locator('[data-oefenstap="0"]')).toContainText(/M-\d{4}/, { timeout: 15_000 });
  await expect(paneel.locator('[data-oefenstap="1"]')).toContainText(/M-\d{4}/);
  await shot(page, 'beheer-oefening');
  const lijst = (await (await page.request.get(`/api/sak/meldingen?project=${pid}`)).json()).meldingen;
  expect(lijst.filter((m: { tekst: string }) => m.tekst.includes('OEFENING')).length).toBeGreaterThanOrEqual(2);
  await paneel.getByRole('button', { name: 'Oefening stoppen' }).click();
  await expect(paneel.getByRole('button', { name: 'Oefening starten' })).toBeVisible();
  expect(fouten).toEqual([]);
});

test('slecht bereik: een tik zonder verbinding gaat later alsnog, en de app opent offline', async ({ page, browser }) => {
  test.setTimeout(120_000);
  fouten.length = 0;
  bewaak(page);
  const k = randomUUID().slice(0, 4);
  const BAS = `Bas Kelder ${k}`;
  const bas = maakAccount(BAS, 'personeel');
  python(`
import sys
from sak_api import beheer
beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", "Kelder")`, bas.email);
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);

  const { ctx, p: tel } = await nieuwVenster(browser, true);
  await inloggen(tel, bas, '/');
  await expect(tel).toHaveURL(/\/sak\/mobiel/);
  await expect(tel.getByText('ONLINE')).toBeVisible();
  // De offline schil moet geregistreerd zijn voordat het bereik wegvalt.
  await expect.poll(() => tel.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active), { timeout: 15_000 }).toBe(true);

  const mid = randomUUID();
  expect((await page.request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: mid, sub: 'Onwel', plaats: 'club', locatie: 'Kelder', tekst: `onwel ${k}`, contact: { anon: true } } })).ok()).toBeTruthy();
  const oid = randomUUID();
  const basId = (await (await tel.request.get('/api/mobiel/ik')).json()).id;
  expect((await page.request.post(`/api/sak/meldingen/${mid}/opdrachten`, { data: { id: oid, titel: `Kijk in de kelder ${k}`, toegewezen: [basId] } })).ok()).toBeTruthy();
  const dlg = tel.getByRole('alertdialog', { name: 'Nieuwe opdracht' });
  await expect(dlg).toBeVisible({ timeout: 8000 });
  await dlg.getByRole('button', { name: 'Alleen ontvangen, ik kan nog niet weg' }).click();

  // ---- de kelder in: geen bereik
  await ctx.setOffline(true);
  // De grote knop is de volgende stap: na Ontvangen is dat Onderweg.
  await tel.getByRole('button', { name: 'Onderweg' }).click();
  await expect(tel.locator('[data-wachtrij]')).toContainText('1 actie wacht op verbinding');
  await expect(tel.locator(`[data-opdracht="${oid}"] [data-status]`)).toHaveText('Onderweg');
  await tel.getByRole('button', { name: /Berichten/ }).click();
  await tel.getByLabel('Bericht aan de meldkamer').fill(`kelder is rustig ${k}`);
  await tel.getByRole('button', { name: 'Verstuur' }).click();
  await expect(tel.locator('[data-wachtrij]')).toContainText('2 acties wachten');
  await shot(tel, 'mobiel-wachtrij');
  const status = async () => (await (await page.request.get(`/api/sak/meldingen/${mid}`)).json()).opdrachten.find((o: { id: string }) => o.id === oid).status;
  expect(await status()).toBe('Ontvangen');

  // Ook herladen zonder bereik: de app opent, met de laatst bekende stand en de wachtrij.
  await tel.reload();
  await expect(tel.getByText('OFFLINE')).toBeVisible({ timeout: 10_000 });
  await expect(tel.locator('[data-wachtrij]')).toContainText('2 acties wachten');
  await tel.getByRole('button', { name: /Taken/ }).click();
  await expect(tel.getByText(`Kijk in de kelder ${k}`).first()).toBeVisible();
  await shot(tel, 'mobiel-offline-geopend');

  // ---- weer boven: alles gaat vanzelf, in volgorde
  await ctx.setOffline(false);
  await expect(tel.locator('[data-wachtrij]')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(status).toBe('Onderweg');
  const ber = (await (await page.request.get(`/api/sak/berichten?project=${pid}`)).json()).berichten;
  expect(ber.some((b: { tekst: string }) => b.tekst === `kelder is rustig ${k}`)).toBeTruthy();
  // Beheer ziet of de telefoon verbonden is.
  await page.goto(`/sak/beheer?project=${pid}`);
  await expect(page.locator('tr', { hasText: BAS }).locator('[data-telefoon]')).toHaveAttribute('data-telefoon', 'online');
  expect(fouten).toEqual([]);
  void WACHTWOORD;
});

test('nieuwe versie live gezet: een open scherm ziet het en ververst', async ({ browser }) => {
  const { ctx, p } = await nieuwVenster(browser, true);
  // De echte server noemt de bundel die de pagina draait: geen balk.
  const echt = await (await p.request.get('/api/versie')).json();
  await p.goto('/inloggen');
  expect(echt.bundel).toMatch(/\.js$/);
  await p.waitForTimeout(500);
  await expect(p.locator('[data-nieuwe-versie]')).toHaveCount(0);
  // Nu "deployt" er een nieuwe: de server noemt een andere bundel.
  await p.route('**/api/versie', r => r.fulfill({ json: { bundel: 'index-NIEUW.js' } }));
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(p.locator('[data-nieuwe-versie]')).toContainText('nieuwe versie');
  await shot(p, 'mobiel-nieuwe-versie');
  await p.unroute('**/api/versie');
  await p.getByRole('button', { name: 'Verversen' }).click();
  await p.waitForLoadState('load');
  await p.waitForTimeout(500);
  await expect(p.locator('[data-nieuwe-versie]')).toHaveCount(0);
  expect(fouten).toEqual([]);
  await ctx.close();
});
