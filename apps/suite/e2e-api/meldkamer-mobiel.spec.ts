import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { eigenAfzender, inloggen, maakAccount, python, sineRegno } from './helpers';

// Mobiele meldkamer (Boaz 13-12-2026): uitgekleed, voor nood, op een telefoonscherm.
// Hulpvraag oppakken, een melding oppakken, uitzetten, voortgang zien, notitie,
// afsluiten en een bericht sturen; alles op 402 breed zonder dat iets uitsteekt,
// en een dode stroom is geen lege lijst.

const TELEFOON = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true };
const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};
async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext(TELEFOON);
  const p = await ctx.newPage();
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}
const steektUit = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);

test('mobiele meldkamer: hulp oppakken, uitzetten, afsluiten, bericht; past op een telefoon', async ({ browser }) => {
  test.setTimeout(120_000);
  const fouten: string[] = [];
  const k = randomUUID().slice(0, 4);
  const BAS = `Bas Mobiel ${k}`;
  const bas = maakAccount(BAS, 'personeel');
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", "Hoofdingang"))`, bas.email);

  const ctx = await browser.newContext(TELEFOON);
  const mk = await ctx.newPage();
  mk.on('pageerror', e => fouten.push(e.message));
  await inloggen(mk, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer/mobiel');
  await expect(mk).toHaveURL(/\/sak\/meldkamer\/mobiel/);
  const pid = await sineRegno(mk);
  await mk.goto(`/sak/meldkamer/mobiel?project=${pid}`);
  await expect(mk.locator('[data-verbinding="ok"]')).toBeVisible({ timeout: 15_000 });

  // ---- hulpknop rood: balk bovenaan, oppakken in één tik
  const tel = await toestel(browser, bas);
  await tel.locator('[data-knop="rood"]').click();
  await tel.getByRole('dialog', { name: 'Spoed' }).getByRole('button', { name: 'Versturen' }).click();
  const balk = mk.locator('[data-nood]', { hasText: BAS });
  await expect(balk).toContainText('Spoed: hulp nodig', { timeout: 5000 });
  await shot(mk, 'mk-mobiel-noodbalk');
  await balk.getByRole('button', { name: 'Oppakken' }).click();
  await expect(balk).toContainText('Opgepakt · Sam Centralist');
  await expect(mk.locator('[data-mobiel-detail]')).toContainText('In behandeling');
  await expect(tel.locator('[data-hulpvraag="rood"]')).toContainText('Opgepakt door Sam Centralist');
  // Afsluiten, zodat de balk weg is en de telefoon vrij.
  await mk.getByRole('button', { name: 'Afsluiten…' }).click();
  await mk.getByRole('group', { name: 'Hoe liep het af' }).getByRole('button', { name: 'Zonder afloop sluiten' }).click();
  await expect(balk).toHaveCount(0);
  await mk.getByRole('button', { name: 'Meldingen', exact: true }).first().click();

  // ---- publieke melding: live in de lijst
  const kenmerk = 'e2e mobiel ' + randomUUID().slice(0, 6);
  const r = await mk.request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: randomUUID(), sub: 'Ruzie of agressie', plaats: 'club', locatie: 'Biljartzaal', tekst: kenmerk, contact: { anon: true } } });
  expect(r.ok(), await r.text()).toBe(true);
  const rij = mk.getByRole('button', { name: new RegExp(kenmerk) });
  await expect(rij).toBeVisible({ timeout: 5000 });
  await shot(mk, 'mk-mobiel-lijst');
  expect(await steektUit(mk)).toBe(false);
  await rij.click();
  const detail = mk.locator('[data-mobiel-detail]');
  await expect(detail.getByText('Anonieme melding: melder is niet te bereiken')).toBeVisible();
  await detail.getByRole('button', { name: 'In behandeling nemen' }).click();
  await expect(detail.getByRole('button', { name: 'In behandeling nemen' })).toHaveCount(0);

  // ---- uitzetten naar Bas, die ontvangt; de meldkamer ziet het zonder verversen
  await detail.getByRole('button', { name: 'Zelf kiezen wie' }).click();
  await detail.locator('[data-uitzetten] label', { hasText: BAS }).click();
  await detail.getByRole('button', { name: 'Uitzetten naar 1' }).click();
  const opdracht = detail.locator('[data-opdracht]', { hasText: BAS });
  await expect(opdracht).toContainText(/Wacht op ontvangst · nog 2:5\d/);
  const dlg = tel.getByRole('alertdialog', { name: 'Nieuwe opdracht' });
  await expect(dlg).toBeVisible({ timeout: 5000 });
  await dlg.getByRole('button', { name: 'Ontvangen, ik ga' }).click();
  await expect(opdracht).toContainText('Onderweg', { timeout: 5000 });
  expect(await steektUit(mk)).toBe(false);
  await shot(mk, 'mk-mobiel-uitgezet');

  // ---- notitie, met herkomst
  await detail.getByLabel('Hoe kwam dit binnen').selectOption('Telefoon');
  await detail.getByRole('textbox', { name: 'Notitie' }).fill('Portier belde: twee man, rustig nu');
  await detail.getByRole('button', { name: 'Notitie toevoegen' }).click();
  await expect(detail.getByText(/Notitie: Portier belde: twee man, rustig nu/)).toBeVisible();

  // ---- afsluiten met een afloop
  await detail.getByRole('button', { name: 'Afsluiten…' }).click();
  await detail.getByRole('textbox', { name: 'Afhandeling' }).fill('Gesproken, ze zijn vertrokken.');
  await detail.getByRole('group', { name: 'Hoe liep het af' }).getByRole('button', { name: /^Afgehandeld/ }).click();
  await expect(detail).toContainText('Opgelost door Sam Centralist');
  await expect(detail).toContainText('Gesproken, ze zijn vertrokken.');
  // Terug: de melding staat niet meer bij Open, wel bij Alle.
  await mk.goBack();
  await expect(mk.getByRole('button', { name: new RegExp(kenmerk) })).toHaveCount(0);
  await mk.getByRole('button', { name: /^Alle/ }).click();
  await expect(mk.getByRole('button', { name: new RegExp(kenmerk) })).toBeVisible();

  // ---- bericht aan Bas
  await mk.getByRole('navigation', { name: 'Meldkamer mobiel' }).getByRole('button', { name: /Berichten/ }).click();
  await mk.getByLabel('Aan').selectOption({ label: `${BAS} (Beveiliger)` });
  const tekst = 'Kom even naar de centrale hal ' + k;
  await mk.getByRole('textbox', { name: 'Bericht' }).fill(tekst);
  await mk.getByRole('group', { name: 'Prioriteit' }).getByRole('button', { name: 'P2' }).click();
  await mk.getByRole('button', { name: 'Versturen' }).click();
  await expect(mk.locator('[data-bericht]', { hasText: tekst })).toContainText(`→ ${BAS}`);
  await expect(tel.getByText(tekst).first()).toBeVisible({ timeout: 8000 });
  expect(await steektUit(mk)).toBe(false);
  await shot(mk, 'mk-mobiel-berichten');

  // ---- + Melding: het registreerformulier past ook
  await mk.getByRole('navigation', { name: 'Meldkamer mobiel' }).getByRole('button', { name: /Melding$/ }).click();
  await expect(mk.getByText(/Alleen registreren/).first()).toBeVisible();
  expect(await steektUit(mk)).toBe(false);
  await shot(mk, 'mk-mobiel-melden');

  // ---- dode stroom: de banner, niet een lege lijst
  await mk.route('**/api/sak/stroom', route => route.abort());
  await mk.route('**/api/sak/meldingen**', route => route.abort());
  await mk.goto(`/sak/meldkamer/mobiel?project=${pid}`);
  await expect(mk.getByRole('alert').filter({ hasText: 'Verbinding kwijt' })).toBeVisible({ timeout: 30_000 });
  await expect(mk.getByText(/Dit is geen lege lijst/)).toBeVisible();
  await expect(mk.locator('[data-verbinding="kwijt"]')).toBeVisible();
  expect(fouten).toEqual([]);
});

test('de grote meldkamer wijst op een klein scherm de mobiele aan', async ({ browser }) => {
  const ctx = await browser.newContext(TELEFOON);
  const p = await ctx.newPage();
  await inloggen(p, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(p).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(p);
  await p.goto(`/sak/meldkamer?project=${pid}`);
  await p.getByRole('link', { name: /Klein scherm: open de mobiele meldkamer/ }).click();
  await expect(p).toHaveURL(new RegExp(`/sak/meldkamer/mobiel\\?project=${pid}`));
  await expect(p.getByRole('navigation', { name: 'Meldkamer mobiel' })).toBeVisible();
  // En breed niet: daar is de grote meldkamer gewoon de grote.
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(`/sak/meldkamer?project=${pid}`);
  await expect(p.getByRole('link', { name: /Klein scherm/ })).toHaveCount(0);
});

// Boaz 13-12-2026: als beheerder kwam hij in de app voor beveiligers uit (de Android-app opent
// /sak/mobiel) met "Je staat in geen enkel project als personeel", zonder weg naar de meldkamer.
test('beheerder zonder plek als personeel krijgt in de beveiligersapp de weg naar de mobiele meldkamer', async ({ browser }) => {
  const ctx = await browser.newContext(TELEFOON);
  const p = await ctx.newPage();
  await inloggen(p, maakAccount('Bo Beheerder', 'beheerder'), '/sak/mobiel');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  await expect(p.getByText('Dit is de app voor beveiligers')).toBeVisible();
  await expect(p.getByText(/Vast account toevoegen/)).toBeVisible();
  await shot(p, 'mk-mobiel-vanuit-app');
  await p.getByRole('link', { name: 'Open de mobiele meldkamer' }).click();
  await expect(p).toHaveURL(/\/sak\/meldkamer\/mobiel/);
  await expect(p.getByRole('navigation', { name: 'Meldkamer mobiel' })).toBeVisible();
  await expect(p.locator('[data-verbinding="ok"]')).toBeVisible({ timeout: 15_000 });
});

// Boaz 17-12-2026: "De mobiele meldkamer moet ook whatsapp gesprekken binnen krijgen en
// pushmeldingen met geluid kunnen sturen en kunnen communiceren." Hier het gesprek via de
// meldpagina (WhatsApp gaat door hetzelfde paneel; de push daarvan staat in test_push_meldkamer).
test('mobiele meldkamer: nieuw gesprek valt op, antwoorden, gesprekken-tab, reageren op personeel, push-knop', async ({ browser }) => {
  test.setTimeout(120_000);
  const fouten: string[] = [];
  const k = randomUUID().slice(0, 4);
  const BAS = `Bas Gesprek ${k}`;
  const bas = maakAccount(BAS, 'personeel');
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", "Hoofdingang"))`, bas.email);

  const ctx = await browser.newContext(TELEFOON);
  const mk = await ctx.newPage();
  mk.on('pageerror', e => fouten.push(e.message));
  await mk.addInitScript(() => { (window as unknown as { __sakGeluid: string[] }).__sakGeluid = []; });
  await inloggen(mk, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer/mobiel');
  await expect(mk).toHaveURL(/\/sak\/meldkamer\/mobiel/);
  const pid = await sineRegno(mk);
  await mk.goto(`/sak/meldkamer/mobiel?project=${pid}`);
  await expect(mk.locator('[data-verbinding="ok"]')).toBeVisible({ timeout: 15_000 });
  await mk.locator('header').click({ position: { x: 200, y: 10 } });   // een tik: daarna mag de browser geluid maken
  // Pushmeldingen: per evenement aan te zetten, bovenaan de lijst.
  await expect(mk.locator('[data-mk-push]')).toBeVisible();
  await mk.waitForTimeout(800);
  const geluiden = () => mk.evaluate(() => (window as unknown as { __sakGeluid: string[] }).__sakGeluid.filter(s => s === 'bericht').length);

  // ---- melder schrijft via de meldpagina: geluid en een goud strookje
  const mid = randomUUID();
  const j = await (await mk.request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: mid, sub: 'Lastiggevallen', plaats: 'club', locatie: 'Dansvloer', wanneer: 'nu', tekst: `mobiel gesprek ${k}`, contact: { anon: true } } })).json();
  const schrijf = await mk.request.post('/api/publiek/gesprek', { headers: { 'x-gesprek': j.gesprek, ...eigenAfzender() },
    data: { id: randomUUID(), tekst: `Hij staat nu bij de bar ${k}` } });
  expect(schrijf.ok(), await schrijf.text()).toBe(true);
  const strook = mk.locator('[data-nieuw-gesprek]').filter({ hasText: `bij de bar ${k}` });
  await expect(strook).toContainText('Nieuw bericht van een melder', { timeout: 15_000 });
  await expect.poll(geluiden).toBeGreaterThan(0);
  await expect(mk.locator('[data-teller="gesprekken"]')).toBeVisible();
  expect(await steektUit(mk)).toBe(false);
  await shot(mk, 'mk-mobiel-nieuw-gesprek');

  // ---- openen: de melding, met het gesprek; antwoorden vanaf de telefoon
  await strook.getByRole('button', { name: 'Openen' }).click();
  const detail = mk.locator(`[data-mobiel-detail="${j.nummer}"]`);
  const blok = detail.locator('[data-mobiel-gesprek]');
  await expect(blok).toContainText(`Hij staat nu bij de bar ${k}`);
  await blok.getByLabel('Antwoord aan de melder').fill(`We komen eraan ${k}`);
  await blok.getByRole('button', { name: 'Stuur' }).click();
  await expect(blok.locator('[data-richting="uit"]').last()).toContainText(`We komen eraan ${k}`);
  await expect(mk.locator('[data-nieuw-gesprek]').filter({ hasText: `bij de bar ${k}` })).toHaveCount(0);   // gelezen
  const melder = await (await mk.request.get('/api/publiek/gesprek', { headers: { 'x-gesprek': j.gesprek } })).json();
  expect(melder.berichten.map((b: { tekst: string }) => b.tekst).join('|')).toContain(`We komen eraan ${k}`);
  expect(await steektUit(mk)).toBe(false);
  await blok.scrollIntoViewIfNeeded();
  await shot(mk, 'mk-mobiel-gesprek-in-melding');

  // ---- het tabblad Gesprekken: hetzelfde paneel als de grote meldkamer, past op 402
  await mk.getByRole('navigation', { name: 'Meldkamer mobiel' }).getByRole('button', { name: /Gesprekken/ }).click();
  const paneel = mk.getByRole('complementary', { name: 'Gesprekken' });
  await expect(paneel.locator('[data-gesprek-rij]').first()).toBeVisible({ timeout: 10_000 });
  expect(await steektUit(mk)).toBe(false);
  await shot(mk, 'mk-mobiel-gesprekken');
  await paneel.getByRole('button', { name: 'Sluit gesprekken' }).click();
  await expect(mk.locator('[data-mk-push]')).toBeVisible();

  // ---- personeel stuurt de meldkamer een bericht: geluid, en reageren in dezelfde draad
  const voor = await geluiden();
  const ctxTel = await browser.newContext(TELEFOON);
  const tel = await ctxTel.newPage();
  await inloggen(tel, bas, '/');
  await expect(tel).toHaveURL(/\/sak\/mobiel/);
  const vraag = `Mag ik pauze nemen ${k}`;
  const r = await tel.request.post('/api/mobiel/berichten', { data: { id: randomUUID(), tekst: vraag } });
  expect(r.ok(), await r.text()).toBe(true);
  await expect.poll(geluiden, { timeout: 15_000 }).toBeGreaterThan(voor);
  await mk.getByRole('navigation', { name: 'Meldkamer mobiel' }).getByRole('button', { name: /Berichten/ }).click();
  const rij = mk.locator('[data-bericht]', { hasText: vraag });
  await rij.getByRole('button', { name: 'Reageer' }).click();
  await rij.getByRole('textbox', { name: 'Reactie' }).fill(`Ja, tien minuten ${k}`);
  await rij.getByRole('button', { name: 'Reactie versturen' }).click();
  await expect(mk.locator('[data-bericht]', { hasText: `Ja, tien minuten ${k}` })).toContainText(`→ ${BAS}`);
  const bij = await (await tel.request.get('/api/mobiel/berichten')).json();
  expect(JSON.stringify(bij)).toContain(`Ja, tien minuten ${k}`);
  expect(await steektUit(mk)).toBe(false);
  await shot(mk, 'mk-mobiel-reageren');
  expect(fouten).toEqual([]);
});
