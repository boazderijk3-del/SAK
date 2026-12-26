import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { communicatie, inloggen, maakAccount, mkMenu, python } from './helpers';

// Herindeling stap 3 (Boaz 25/26-12-2026): vier groepen in de kop, één vaste kolom
// Communicatie, Einde dienst in de meldkamer zelf, een Meer-menu bij de melding en
// een vaste rol per scherm, met de noodbalk op elk scherm.

function feest(): string {
  return python(`
import sys, uuid
from sak_api.db import pool
oid, pid = uuid.uuid4(), uuid.uuid4()
with pool().connection() as c:
    c.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'Indelingclub', %s, 'beheer')", (oid, 'in-' + oid.hex[:8]))
    c.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, %s)", (pid, oid, 'p-' + pid.hex[:8], sys.argv[1]))
print(pid)`, `Indelingfeest ${Date.now()}`);
}
async function melding(page: Page, pid: string, tekst: string, plek: string): Promise<{ id: string; nummer: string }> {
  const d = await (await page.request.get(`/api/sak/dashboard/${pid}`)).json();
  const id = randomUUID();
  const r = await page.request.post('/api/sak/registraties', { data: { id, project: pid, categorie: d.categorieen[0].sleutel, locatie: plek, tekst, afgehandeld: false } });
  expect(r.ok(), await r.text()).toBe(true);
  // Een eigen opdrachtgever kent alleen "onveilige situatie" als soort; hier een gewone melding.
  python(`
import sys
from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.melding set type = 'Overlast', categorie = null where id = %s", (sys.argv[1],))`, id);
  return { id, nummer: (await (await page.request.get(`/api/sak/meldingen/${id}`)).json()).nummer };
}
const maakRood = (id: string) => python(`
import sys
from sak_api.db import pool
with pool().connection() as c:
    c.execute("update sak.melding set soort = 'hulp-rood', type = 'Assistentie', prioriteit = 'P1' where id = %s", (sys.argv[1],))
    c.execute("select pg_notify('melding', json_build_object('id', %s::text)::text)", (sys.argv[1],))`, id);
const shot = (p: Page, naam: string) => process.env.SCHERMAFDRUK_MAP ? p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` }) : null;

test.use({ viewport: { width: 1440, height: 900 } });

test('kop · vier groepen, Communicatie met tabs, dienst openen en sluiten zonder Beheer', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const pid = feest();
  await inloggen(page, maakAccount('Cees Centralist', 'centralist'), `/sak/meldkamer?project=${pid}`);
  await expect(page).toHaveURL(new RegExp(`/sak/meldkamer\\?project=${pid}`));
  await expect(page.locator('[data-dienst-knop]')).toHaveAttribute('data-dienst-knop', 'geen');
  await expect(page.locator('[data-dienst-knop]')).toContainText('Cees Centralist');

  // Menu: één groep tegelijk open; Escape en een klik ernaast sluiten hem.
  const dienst = await mkMenu(page, 'Dienst');
  await expect(dienst.getByRole('link')).toHaveText([/Rapport/, /Materiaal/]);
  const na = await mkMenu(page, 'Afhandelen');
  await expect(dienst).toHaveCount(0);
  await expect(na.getByRole('link')).toHaveCount(4);
  await shot(page, 'mk-menu');
  await page.keyboard.press('Escape');
  await expect(na).toHaveCount(0);

  // Communicatie: altijd in beeld. Een half getypt bericht overleeft het wisselen van tab.
  await expect(page.getByRole('region', { name: 'Communicatie' })).toBeVisible();
  await page.getByRole('region', { name: 'Berichten', exact: true }).getByLabel('Bericht', { exact: true }).fill('Half af');
  await communicatie(page, 'Melders');
  await expect(page.getByRole('complementary', { name: 'Gesprekken' })).toContainText('Geen open gesprekken');
  await expect(page.getByRole('region', { name: 'Berichten', exact: true })).toBeHidden();
  await communicatie(page, 'Team');
  await expect(page.getByRole('region', { name: 'Berichten', exact: true }).getByLabel('Bericht', { exact: true })).toHaveValue('Half af');

  // Niets steekt uit, ook niet op een laptop.
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    // Wat uitsteekt, met naam: dan zegt een rode test meteen waar.
    expect(await page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1).map(e => `${e.tagName} ${e.getAttribute('aria-label') ?? ''} ${e.textContent?.slice(0, 20)}`)), `breedte ${width}`).toEqual([]);
    await shot(page, `mk-${width}`);
    // De kop op één regel, anders springt alles eronder zodra de dienst geladen is.
    if (width >= 1280) expect((await page.locator('header').boundingBox())!.height).toBeLessThan(60);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // Dienst openen, en aan het eind: knop, sluiten, vastleggen (drie klikken). Het rapport gaat meteen open.
  const paneel = page.getByRole('dialog', { name: 'Dienst' });
  await page.locator('[data-dienst-knop]').click();
  await paneel.getByLabel('Naam van de dienst').fill('Vrijdagavond');
  await paneel.getByRole('button', { name: 'Dienst openen' }).click();
  await expect(page.locator('[data-dienst-knop="open"]')).toContainText(/Dienst sinds \d\d:\d\d/);
  await paneel.getByRole('button', { name: 'Dienst dichtklappen' }).click();
  const m = await melding(page, pid, 'Hek staat open', 'Hek 3');
  await page.locator('[data-dienst-knop]').click();
  await paneel.getByRole('button', { name: 'Dienst sluiten' }).click();
  await expect(paneel.locator(`[data-open-melding="${m.nummer}"]`)).toBeVisible();
  await shot(page, 'mk-dienst');
  // Een hulpvraag blijft boven het paneel in beeld.
  maakRood(m.id);
  await expect(page.locator('[data-nood]').getByRole('button', { name: 'Oppakken' })).toBeVisible({ timeout: 8000 });
  await page.locator('[data-nood]').getByRole('button', { name: 'Oppakken' }).click();
  await expect(paneel).toHaveCount(0);                      // de melding gaat voor
  await expect(page).toHaveURL(new RegExp(`m=${m.id}`));
  await page.request.post(`/api/sak/meldingen/${m.id}/oplossen`, { data: { notitie: '', afloop: null } });
  await page.locator('[data-dienst-knop]').click();
  await paneel.getByRole('button', { name: 'Dienst sluiten' }).click();
  await paneel.getByRole('button', { name: /^Alles is langsgelopen/ }).click();
  await expect(page).toHaveURL(/\/sak\/rapport\?dienst=/);
  await expect(page.locator('[data-rapport-dienst]')).toContainText('Vrijdagavond');
  expect(fouten).toEqual([]);
});

test('dienst onbekend is een storing, geen "geen dienst open"', async ({ page }) => {
  const pid = feest();
  await page.route('**/api/sak/beheer/*/diensten', r => r.fulfill({ status: 500, body: '{}' }));
  await inloggen(page, maakAccount('Cees Centralist', 'centralist'), `/sak/meldkamer?project=${pid}`);
  await expect(page.locator('[data-dienst-knop="stuk"]')).toContainText('Dienst onbekend');
});

test('Meer bij de melding: zelf kiezen waarmee je samenvoegt; een mislukking blijft staan', async ({ page }) => {
  const pid = feest();
  await inloggen(page, maakAccount('Cees Centralist', 'centralist'), `/sak/meldkamer?project=${pid}`);
  await expect(page).toHaveURL(new RegExp(`project=${pid}`));
  const a = await melding(page, pid, 'Ruzie bij de bar', 'Bar'), b = await melding(page, pid, 'Twee man vechten', 'Garderobe');
  await page.goto(`/sak/meldkamer?project=${pid}&m=${b.id}`);
  await page.locator('[data-meer]').click();
  const meer = page.getByRole('region', { name: 'Meer bij deze melding' });
  await expect(meer.getByRole('button')).toHaveText([/Omzetten naar incident/, /Samenvoegen met…/]);   // overdragen alleen bij een onveilige situatie
  await shot(page, 'mk-meer');
  await meer.getByRole('button', { name: /Samenvoegen met/ }).click();
  const met = page.getByRole('region', { name: 'Samenvoegen met' });
  await met.getByLabel('Zoek een melding').fill('bestaat niet');
  await expect(met).toContainText('Geen open melding past hierbij.');
  await met.getByLabel('Zoek een melding').fill('bar');
  await shot(page, 'mk-samenvoegen');
  await page.route('**/samenvoegen', r => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail: { fout: 'Deze melding hoort al bij een andere.' } }) }), { times: 1 });
  await met.locator(`[data-samen-met="${a.nummer}"]`).click();
  await expect(page.getByText('Deze melding hoort al bij een andere.')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`m=${b.id}`));
  await met.locator(`[data-samen-met="${a.nummer}"]`).click();
  await expect(page).toHaveURL(new RegExp(`m=${a.id}`));
  await expect(page.getByRole('region', { name: 'Erbij gemeld' })).toContainText(b.nummer);
});

test('schermen: vaste rol per scherm, onthouden, en de noodbalk op elk scherm', async ({ page }) => {
  const pid = feest();
  await inloggen(page, maakAccount('Cees Centralist', 'centralist'), `/sak/meldkamer?project=${pid}`);
  await expect(page).toHaveURL(new RegExp(`project=${pid}`));
  await page.locator('[data-schermen]').click();
  const vak = page.getByRole('region', { name: 'Schermen' });
  await expect(vak.getByLabel('Scherm 2', { exact: true })).toHaveValue('muur');
  await vak.getByLabel('Scherm 5', { exact: true }).selectOption('leeg');
  await expect(vak.getByRole('button', { name: 'Alle schermen openen (4)' })).toBeVisible();
  await shot(page, 'mk-schermen');
  await page.reload();
  await page.locator('[data-schermen]').click();
  await expect(vak.getByLabel('Scherm 5', { exact: true })).toHaveValue('leeg');

  const [porto] = await Promise.all([page.waitForEvent('popup'), vak.getByRole('button', { name: 'Open scherm 3' }).click()]);
  await expect(porto).toHaveURL(new RegExp(`/sak/portoverkeer\\?project=${pid}`));
  await expect(porto.locator('header')).toContainText('Portoverkeer');
  await expect(porto.locator('[data-scherm-nood]')).toHaveCount(0);        // niets aan de hand: geen balk
  const m = await melding(page, pid, 'Hulp bij de uitgang', 'Uitgang');
  maakRood(m.id);
  await expect(porto.locator('[data-nood]')).toContainText('Uitgang', { timeout: 8000 });
  await shot(porto, 'mk-porto-nood');
  // Oppakken op scherm 3: de melding gaat open op de werkplek, het portolog blijft staan.
  await porto.getByRole('button', { name: 'Oppakken' }).click();
  await expect(porto.locator('[data-opgepakt-door]')).toContainText('Cees Centralist');
  await expect(page).toHaveURL(new RegExp(`m=${m.id}`));
  await expect(porto).toHaveURL(/portoverkeer/);
  // Verbinding kwijt: dat staat er, want dan komt een hulpknop hier niet binnen.
  await porto.route('**/api/sak/meldingen?*', r => r.abort());
  await porto.reload();
  await expect(porto.locator('[data-scherm-nood]')).toContainText('Verbinding kwijt');
});

test('schermen: houdt de browser een venster tegen, dan staat dat er', async ({ page }) => {
  const pid = feest();
  await page.addInitScript(() => { window.open = () => null; });
  await inloggen(page, maakAccount('Cees Centralist', 'centralist'), `/sak/meldkamer?project=${pid}`);
  await page.locator('[data-schermen]').click();
  await page.getByRole('button', { name: /^Alle schermen openen/ }).click();
  await expect(page.getByRole('region', { name: 'Schermen' }).getByRole('alert')).toContainText('hield 5 van de 5 vensters tegen');
});
