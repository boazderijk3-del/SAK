import { test, expect } from '@playwright/test';
import { inloggen, maakAccount, python, meldingTab } from './helpers';

// Herindeling stap 2 (Boaz 25-12-2026): "1 gestroomlijnd proces met een logische lay out
// en makkelijke stappen". Aannemen op de rij in Binnen; de melding toont waar je bent
// (Aannemen, Sturen, Volgen, Afronden) met één hoofdknop, en de rest in tabs.

function feest(): { pid: string; pad: string; ids: string[] } {
  const [pid, pad, ...ids] = python(`
import sys, uuid
from sak_api.db import pool
oid, pid, kid = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
ids = [uuid.uuid4() for _ in range(2)]
with pool().connection() as c:
    c.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'Stappenclub', %s, 'beheer')", (oid, 'st-' + oid.hex[:8]))
    c.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, %s)", (pid, oid, 'p-' + pid.hex[:8], sys.argv[1]))
    c.execute("insert into sak.porto_project (project_id, aan) values (%s, true)", (pid,))
    c.execute("insert into sak.porto_kastje (id, project_id, naam, sleutel_hash) values (%s, %s, 'Kanaal 1', %s)", (kid, pid, uuid.uuid4().hex))
    for i, t in enumerate(["Ruzie bij de garderobe, twee man.", "Unit 5: ze lopen richting de uitgang."]):
        c.execute("insert into sak.porto_uitzending (id, project_id, kastje_id, kanaal, begin_op, duur_ms, ontvangen_op, mime, audio, tekst, tekst_stand, roepnamen)"
                  " values (%s, %s, %s, '1', now() - make_interval(secs => %s), 2000, now() - make_interval(secs => %s), 'audio/wav', 'RIFF', %s, 'klaar', '[]')",
                  (ids[i], pid, kid, 40 - 10 * i, 38 - 10 * i, t))
print(pid)
print('st-' + oid.hex[:8] + '/p-' + pid.hex[:8])
for i in ids: print(i)`, `Stappenfeest ${Date.now()}`).split('\n');
  return { pid, pad, ids };
}

test('melding · aannemen op de rij, stappen met één hoofdknop, tabs Porto, Beeld en Verloop', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const { pid, pad, ids } = feest();
  await inloggen(page, maakAccount('Cees Centralist', 'centralist'), `/sak/meldkamer?project=${pid}`);
  await expect(page).toHaveURL(new RegExp(`/sak/meldkamer\\?project=${pid}`));

  // Een melding uit de eerste porto-regel; hij komt binnen als Nieuw.
  const d = await (await page.request.get(`/api/sak/dashboard/${pid}`)).json();
  const r = await page.request.post(`/api/sak/porto/${pid}/melding`, { data: {
    uitzendingen: [ids[0]], soort: d.categorieen[0].sleutel, prioriteit: null, plek: 'Garderobe', tekst: 'Ruzie bij de garderobe, twee man.' } });
  expect(r.ok(), await r.text()).toBe(true);
  const nummer = (await r.json()).nummer as string;

  // Binnen: Aannemen op de rij zelf. Eén klik, de melding gaat open op Sturen.
  await page.locator(`[data-aannemen="${nummer}"]`).click();
  await expect(page.locator(`[data-aannemen="${nummer}"]`)).toHaveCount(0);
  const stappen = page.getByRole('list', { name: 'Stappen' });
  await expect(stappen.locator('[aria-current="step"]')).toContainText('Sturen');
  await expect(page.getByRole('tab', { name: /^Sturen/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-laatst]')).toContainText('In behandeling genomen');
  // Niemand in het team: de hoofdknop brengt je naar het uitzetvak.
  await expect(page.locator('[data-hoofdknop]')).toHaveText('Uitzetten…');
  await page.locator('[data-hoofdknop]').click();
  await expect(page.locator('[data-uitzetten] input')).toBeFocused();
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/melding-sturen.png' });

  // Porto: de regel van de melding staat erbij; die van daarna zet je er met één klik bij.
  await meldingTab(page, 'Porto');
  await expect(page).toHaveURL(/[?&]tab=porto/);
  await expect(page.locator(`[data-porto-regel="${ids[0]}"]`)).toHaveAttribute('data-gekoppeld', 'true');
  const tweede = page.locator(`[data-porto-regel="${ids[1]}"]`);
  await expect(tweede).toHaveAttribute('data-gekoppeld', 'false');
  await tweede.getByRole('button', { name: 'Koppel' }).click();
  await expect(tweede).toHaveAttribute('data-gekoppeld', 'true');
  await expect(page.getByRole('tab', { name: /^Porto/ }).locator('[data-teller]')).toHaveText('2');
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/melding-porto.png' });

  // De tab blijft bij herladen (hij staat in de adresbalk).
  await page.reload();
  await expect(page.getByRole('tab', { name: /^Porto/ })).toHaveAttribute('aria-selected', 'true');

  // Beeld staat uit voor dit evenement: dat staat er, met de weg naar Bediening.
  await meldingTab(page, 'Beeld');
  const uit = page.locator('[data-tab-beeld="uit"]');
  await expect(uit).toContainText('Beeld staat uit voor dit evenement');
  await expect(uit.getByRole('link', { name: 'Bediening › Beeld' })).toHaveAttribute('href', `/sak/bediening?project=${pid}&deel=beeld&van=meldkamer`);

  // Beeld aan zonder werkende mediadienst: "Onbekend", nooit "Geen beeld" (een storing is geen leegte).
  python(`
import sys, uuid
from sak_api.db import pool
with pool().connection() as c:
    c.execute("insert into sak.beeld_project (project_id, aan) values (%s, true) on conflict (project_id) do update set aan = true", (sys.argv[1],))
    b = uuid.uuid4()
    c.execute("insert into sak.beeld_bron (id, project_id, naam, soort, pad, sleutel_hash) values (%s, %s, 'Cam garderobe', 'vast', %s, %s)", (b, sys.argv[1], 'st-' + b.hex[:12], b.hex))`, pid);
  await page.route(`**/api/sak/beeld/${pid}`, async route => {
    const x = await (await route.fetch()).json();
    await route.fulfill({ json: { ...x, mediadienst: { stand: 'kwijt', adres: '', sinds: null, uitleg: '' } } });
  });
  const cam = page.locator('[data-beeld-bron="Cam garderobe"]');
  await expect(cam).toContainText('Onbekend', { timeout: 10_000 });
  await expect(page.getByRole('tabpanel').getByRole('alert')).toContainText('De mediadienst antwoordt niet');
  await page.unroute(`**/api/sak/beeld/${pid}`);
  await page.route(`**/api/sak/beeld/${pid}`, route => route.abort());
  await expect(page.getByRole('tabpanel').getByRole('alert')).toContainText('Beeld ververst niet', { timeout: 10_000 });
  await expect(cam).toContainText('Onbekend');
  await page.unroute(`**/api/sak/beeld/${pid}`);

  // Verloop: de hele tijdlijn, met beide portolog-regels.
  await meldingTab(page, 'Verloop');
  await expect(page.locator('[data-tijdlijn]')).toContainText('Melding gedaan');
  await expect(page.locator('[data-tijdlijn]')).toContainText(/Uit de portolog: 1 uitzending\(en\)[\s\S]*Uit de portolog: 1 uitzending\(en\)/);

  // Afronden via het menu; dan is de hoofdknop Heropenen.
  await page.getByRole('button', { name: 'Afsluiten' }).click();
  await page.getByRole('group', { name: 'Hoe liep het af' }).getByRole('button').first().click();
  await expect(stappen).toHaveAttribute('data-stap', '4');
  await expect(page.locator('[data-hoofdknop]')).toHaveText('Heropenen');

  // Met iemand op de plek van de melding: de hoofdknop stuurt die persoon in één klik.
  const ali = maakAccount('Ali Garderobe', 'personeel');
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], sys.argv[2], "Beveiliger", "Garderobe"))`, ali.email, pad);
  const r2 = await page.request.post(`/api/sak/porto/${pid}/melding`, { data: {
    uitzendingen: [ids[1]], soort: d.categorieen[0].sleutel, prioriteit: null, plek: 'Garderobe', tekst: 'Ze lopen richting de uitgang.' } });
  expect(r2.ok(), await r2.text()).toBe(true);
  const nummer2 = (await r2.json()).nummer as string;
  await page.locator(`[data-aannemen="${nummer2}"]`).click();
  await expect(stappen.locator('[aria-current="step"]')).toContainText('Sturen');
  // Een andere melding begint weer op Sturen, ook al stond de vorige op Verloop.
  await expect(page.getByRole('tab', { name: /^Sturen/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-hoofdknop]')).toHaveText('Stuur Ali Garderobe');
  await expect(page.getByText('Op Garderobe. Of kies hieronder iemand anders.')).toBeVisible();
  // Eén knop, niet twee: Uitzetten… staat in deze stap niet nog eens in de actiebalk.
  await expect(page.getByRole('button', { name: 'Uitzetten…' })).toHaveCount(0);
  await page.locator('[data-hoofdknop]').click();
  await expect(stappen.locator('[aria-current="step"]')).toContainText('Volgen');
  await expect(page.locator('[data-hoofdknop]')).toHaveCount(0);
  await expect(page.getByText(/Klaar\? Afsluiten rechtsboven/)).toBeVisible();
  await expect(page.locator('[data-opdracht]')).toContainText('Ali Garderobe');
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/melding-volgen.png' });
  expect(fouten).toEqual([]);
});
