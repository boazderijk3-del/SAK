import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python } from './helpers';

// Incidenten, uitvraag, deur, gevonden voorwerpen en berichten als draad
// (Boaz, 08-12-2026). Elke pageerror laat de test falen: een zwart scherm is
// geen "zichtbaar".

const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};
const fouten: string[] = [];
const bewaak = (p: Page) => p.on('pageerror', e => fouten.push(e.message));

async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  bewaak(p);
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}
// Een echte png van 2x2 pixels.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');

test('incident, verslag gevraagd, deur, gevonden voorwerp en draad met foto', async ({ page, browser }) => {
  test.setTimeout(180_000);
  fouten.length = 0;
  bewaak(page);
  const k = randomUUID().slice(0, 4);
  const [TOM, BAS, LID] = [`Tom Teamleider ${k}`, `Bas Beveiliger ${k}`, `Lid${k}`];
  const tl = maakAccount(TOM, 'personeel');
  const bas = maakAccount(BAS, 'personeel');
  python(`
import sys, uuid
from sak_api import beheer
from sak_api.db import pool
beheer.personeel(sys.argv[1], "minerva/sine-regno", "Teamleider", "Centrale Hal")
beheer.personeel(sys.argv[2], "minerva/sine-regno", "Beveiliger", "Hoofdingang")
with pool().connection() as c:
    pid = c.execute("select p.id from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id where o.slug='minerva' and p.slug='sine-regno'").fetchone()["id"]
    gid = uuid.uuid4()
    c.execute("insert into sak.groep (id, project_id, naam) values (%s, %s, %s)", (gid, pid, "Ploeg " + sys.argv[3]))
    c.execute("update sak.personeel set groep_id = %s where gebruiker_id in (select id from auth.gebruiker where email in (%s, %s))", (gid, sys.argv[1], sys.argv[2]))`,
    tl.email, bas.email, k);

  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = (await (await page.request.get('/api/sak/projecten')).json()).opdrachtgevers
    .flatMap((o: { projecten: { id: string; naam: string }[] }) => o.projecten).find((p: { naam: string }) => p.naam === 'Sine Regno').id;

  // ---- incident met een dader, en een ontzegging van 3 dagen
  const iid = randomUUID();
  let r = await page.request.post('/api/sak/incidenten', { data: { id: iid, project: pid, titel: `Vechtpartij foyer ${k}`, hoofd: 'OPSEC', sub: 'Uitzetting', toedracht: 'Twee leden op de vuist bij de bar.' } });
  expect(r.ok()).toBeTruthy();
  r = await page.request.post(`/api/sak/incidenten/${iid}/personen`, { data: { nieuw: { voornaam: 'Pieter', achternaam: LID, vereniging: 'Minerva', lidnummer: `M${k}` }, rollen: ['dader'] } });
  expect(r.ok()).toBeTruthy();
  const persoon = (await r.json()).personen[0].id;
  r = await page.request.post(`/api/sak/personen/${persoon}/sancties`, { data: { id: randomUUID(), soort: 'Ontzegging', dagen: 3, reden: 'Vechten in de foyer', incident: iid, project: pid } });
  expect(r.ok()).toBeTruthy();

  await page.goto(`/sak/incidenten?project=${pid}&id=${iid}`);
  await expect(page.getByText(`Vechtpartij foyer ${k}`).first()).toBeVisible();
  await expect(page.getByText('Niet binnen').first()).toBeVisible();
  await shot(page, 'meldkamer-incident');
  await page.goto(`/sak/sancties?project=${pid}`);
  await expect(page.getByText(`Pieter ${LID}`).first()).toBeVisible();
  await shot(page, 'meldkamer-sancties');

  // ---- teamleider vraagt om een verslag
  const tom = await toestel(browser, tl);
  await tom.getByRole('button', { name: /Incidenten/ }).click();
  await tom.locator(`[data-incident="${iid}"]`).click();
  await expect(tom.getByText('Twee leden op de vuist bij de bar.')).toBeVisible();
  await tom.getByRole('button', { name: '+ Verslag vragen aan mijn team' }).click();
  await tom.getByRole('button', { name: BAS }).click();
  await tom.getByLabel('Vraag').fill('Wat zag je bij de bar?');
  await tom.getByRole('button', { name: 'Vraag om verslag' }).click();
  await expect(tom.getByText('Wacht')).toBeVisible();
  await shot(tom, 'mobiel-incident-teamleider');

  // ---- de beveiliger krijgt hem goud bovenaan Taken
  const tel = await toestel(browser, bas);
  const kaart = tel.locator('[data-uitvraag]').first();
  await expect(kaart).toContainText(`Vechtpartij foyer ${k}`);
  await expect(kaart).toContainText('Wat zag je bij de bar?');
  await shot(tel, 'mobiel-verslag-gevraagd');
  await kaart.getByRole('button', { name: 'Verslag schrijven' }).click();
  await tel.getByLabel('Wat heb je gezien?').fill('Pieter sloeg als eerste.');
  await tel.getByLabel('Wat heb je gedaan?').fill('Uit elkaar gehaald en naar buiten begeleid.');
  await tel.getByRole('button', { name: 'Verslag versturen' }).click();
  await expect(tel.getByText(/Verslag verstuurd/)).toBeVisible();
  const inc = await (await page.request.get(`/api/sak/incidenten/${iid}`)).json();
  expect(inc.uitvragen[0].antwoord.gezien).toBe('Pieter sloeg als eerste.');
  // De teamleider ziet het binnenkomen (stroom 'opdracht').
  await expect(tom.getByText('Ontvangen')).toBeVisible();

  // ---- de deur: zoeken op lidnummer
  await tel.getByRole('button', { name: /Deur/ }).click();
  await tel.getByLabel('Zoek op naam of lidnummer').fill(`M${k}`);
  const deur = tel.locator(`[data-deur="${persoon}"]`);
  await expect(tel.locator('[data-deur]')).toHaveCount(1);
  await expect(deur).toContainText('Niet binnen');
  await expect(deur).toContainText('Ontzegging · t/m');
  await expect(deur).not.toContainText('Vechten');      // geen reden aan de deur
  await shot(tel, 'mobiel-deur');
  await tel.getByLabel('Zoek op naam of lidnummer').fill(`Niemand${k}`);
  await expect(tel.getByText(/Geen treffer betekent/)).toBeVisible();

  // ---- gevonden voorwerp vanaf de telefoon
  await tel.getByRole('button', { name: /Taken/ }).click();
  await tel.getByRole('button', { name: 'Gevonden voorwerp melden' }).click();
  await tel.getByRole('button', { name: 'Telefoon', exact: true }).click();
  await tel.getByLabel('Omschrijving').fill(`Zwarte iPhone ${k}`);
  await shot(tel, 'mobiel-gevonden');
  await tel.getByRole('button', { name: 'Opslaan' }).click();
  await expect(tel.getByText(/staat in het register/)).toBeVisible();
  await page.goto(`/sak/gevonden?project=${pid}`);
  await expect(page.getByText(`Zwarte iPhone ${k}`)).toBeVisible();
  await shot(page, 'meldkamer-gevonden');

  // ---- draad: meldkamer stuurt een foto, de beveiliger reageert eronder
  const up = await page.request.post('/api/berichten/media', { data: PNG, headers: { 'Content-Type': 'image/png' } });
  expect(up.ok()).toBeTruthy();
  const media = (await up.json()).id;
  const basId = (await (await tel.request.get('/api/mobiel/ik')).json()).id;
  const kopId = randomUUID();
  r = await page.request.post('/api/sak/berichten', { data: { id: kopId, project: pid, aan: 'persoon', aanId: basId, tekst: `Is dit hem? ${k}`, media: [media] } });
  expect(r.ok()).toBeTruthy();
  await tel.getByRole('button', { name: /Berichten/ }).click();
  const draad = tel.locator(`[data-draad="${kopId}"]`);
  await expect(draad).toContainText(`Is dit hem? ${k}`);
  const img = draad.locator('img[data-media="foto"]');
  await expect(img).toBeVisible();
  expect(await img.evaluate(e => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await draad.getByRole('button', { name: /Reageer/ }).click();
  await tel.getByRole('textbox', { name: 'Reactie' }).fill('Ja, dat is hem');
  await tel.getByRole('button', { name: 'Reactie versturen' }).click();
  await expect(draad).toContainText('Ja, dat is hem');
  await expect(draad).toContainText('1 reactie');
  await shot(tel, 'mobiel-draad');

  await page.evaluate(() => localStorage.setItem('sak-berichten-open', '1'));
  await page.goto(`/sak/meldkamer?project=${pid}`);
  const mk = page.locator(`[data-draad="${kopId}"]`);
  await expect(mk).toContainText('Ja, dat is hem');
  await expect(mk.locator('img[data-media="foto"]')).toBeVisible();
  await shot(page, 'meldkamer-draad');
  const lijst = (await (await page.request.get(`/api/sak/berichten?project=${pid}`)).json()).berichten;
  expect(lijst.find((b: { tekst: string }) => b.tekst === 'Ja, dat is hem').antwoordOp).toBe(kopId);

  // ---- opdrachten-pagina (beheerder) laadt zonder fouten
  const bctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const bp = await bctx.newPage();
  bewaak(bp);
  await inloggen(bp, maakAccount('Boaz Beheer', 'beheerder'), '/sak/opdrachten');
  await expect(bp.getByText('Minerva').first()).toBeVisible();
  await shot(bp, 'beheer-opdrachten');

  expect(fouten).toEqual([]);
});
