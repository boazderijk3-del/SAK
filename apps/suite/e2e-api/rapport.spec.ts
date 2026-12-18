import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, eigenAfzender } from './helpers';

// Evenementgegevens aanpassen, groepen samenvoegen in de chat, een onveilige
// situatie overdragen, en het beveiligingsrapport (Boaz, 08-12-2026).

const shot = async (p: import('@playwright/test').Page, naam: string, fullPage = false) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png`, fullPage });
};

test('gegevens aanpassen, groepen samenvoegen, overdragen en het rapport', async ({ page, request }) => {
  test.setTimeout(120_000);
  const k = randomUUID().slice(0, 4);
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = (await (await page.request.get('/api/sak/projecten')).json()).opdrachtgevers
    .flatMap((o: { projecten: { id: string; naam: string }[] }) => o.projecten).find((p: { naam: string }) => p.naam === 'Sine Regno').id;

  // Een fout in een scherm is een rode test, geen leeg scherm.
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));

  // ---- evenementgegevens
  // Invoeren in Beheer, het dashboard toont het alleen.
  await page.goto(`/sak/beheer?project=${pid}&tab=evenement`);
  const inv = page.getByRole('region', { name: 'Evenementgegevens' });
  await inv.getByLabel('Datum').fill('2027-02-11');
  await inv.getByLabel('Tot en met').fill('2027-02-14');
  await inv.getByLabel('Open').fill('22:00');
  await inv.getByLabel('Dicht').fill('04:00');
  await inv.getByRole('button', { name: 'Opslaan' }).click();
  await expect(inv.getByRole('status')).toContainText('Opgeslagen');
  await page.goto(`/sak/dashboard?project=${pid}`);
  const ev = page.getByRole('region', { name: 'Evenement' });
  await expect(ev).toContainText('donderdag 11 februari 2027');
  await expect(ev).toContainText('22:00');

  // ---- groepen samenvoegen
  const mensen = [`Ali Deur ${k}`, `Bo Zaal ${k}`];
  const ids: string[] = [];
  for (const n of mensen) {
    const a = maakAccount(n, 'personeel');
    python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", ""))`, a.email);
    ids.push(a.id);
  }
  const groepen: string[] = [];
  for (const [i, n] of [`Deur ${k}`, `Zaal ${k}`].entries()) {
    const d = await (await page.request.post(`/api/sak/beheer/${pid}/groepen`, { data: { naam: n } })).json();
    const gid = d.groepen.find((x: { naam: string }) => x.naam === n).id;
    groepen.push(gid);
    await page.request.put(`/api/sak/beheer/${pid}/personeel/${ids[i]}`, { data: { rol: 'Beveiliger', positieId: null, groepId: gid } });
  }
  await page.goto(`/sak/meldkamer?project=${pid}`);
  const nav = page.getByRole('button', { name: /^Berichten/ });
  if ((await nav.getAttribute('aria-pressed')) !== 'true') await nav.click();
  const paneel = page.getByRole('region', { name: 'Berichten', exact: true });
  await paneel.getByRole('button', { name: 'Groepen samenvoegen' }).click();
  const voeg = paneel.getByRole('group', { name: 'Groepen samenvoegen' });
  await voeg.getByRole('button', { name: `Deur ${k}` }).click();
  await voeg.getByRole('button', { name: `Zaal ${k}` }).click();
  await voeg.getByLabel('Waarvoor').fill('vechtpartij foyer');
  await voeg.getByRole('button', { name: 'Samenvoegen' }).click();
  const samen = paneel.locator('[data-samen]', { hasText: `Deur ${k} + Zaal ${k}` });
  await expect(samen).toBeVisible();
  await paneel.getByLabel('Aan').selectOption({ label: `Deur ${k} + Zaal ${k} (vechtpartij foyer)` });
  await paneel.getByLabel('Bericht', { exact: true }).fill(`Samen naar de foyer ${k}`);
  await paneel.getByRole('button', { name: 'Verstuur' }).click();
  await expect(paneel).toContainText(`Samen naar de foyer ${k}`);
  await shot(page, 'meldkamer-samenvoegen');
  await samen.getByRole('button', { name: 'Splitsen' }).click();
  await expect(samen).toHaveCount(0);
  await expect(paneel).toContainText('Weer gesplitst. Berichten gaan weer per groep.');

  // ---- onveilige situatie overdragen
  const mid = randomUUID();
  expect((await request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: mid, sub: 'Onveilige situatie', plaats: 'club', locatie: 'Trappen', tekst: `nooduitgang geblokkeerd ${k}`, contact: { anon: true } } })).ok()).toBeTruthy();
  await page.goto(`/sak/meldkamer?project=${pid}&m=${mid}`);
  await expect(page.getByText('Nog niet overgedragen. De organisatie moet dit oplossen.')).toBeVisible();
  await page.getByLabel('Overgedragen aan').fill('Piet, bestuur');
  await page.getByRole('button', { name: 'Overgedragen', exact: true }).click();
  await expect(page.getByText(/Overgedragen om .* aan Piet, bestuur/)).toBeVisible();

  // ---- rapport
  await page.getByRole('link', { name: 'Rapport' }).click();
  await expect(page.getByRole('heading', { name: 'Sine Regno' })).toBeVisible();
  for (const s of ['Samenvatting', 'Onveilige situaties', 'EHBO en medisch', 'Alle meldingen, met afhandeling', 'Personeel: inloggen, posities en wisselingen', 'Materiaal', 'Telling aan de deur', 'Chat', 'Volledige tijdlijn'])
    await expect(page.getByRole('region', { name: s, exact: true })).toBeVisible();
  const onv = page.getByRole('region', { name: 'Onveilige situaties' });
  await expect(onv.getByRole('row', { name: new RegExp(`nooduitgang geblokkeerd ${k}`) })).toContainText('aan Piet, bestuur');
  await expect(page.getByRole('region', { name: 'Chat', exact: true })).toContainText(`Samen naar de foyer ${k}`);
  await expect(page.getByRole('region', { name: 'Personeel: inloggen, posities en wisselingen' })).toContainText(`Deur ${k}`);
  await expect(page.getByRole('link', { name: 'Chat exporteren (CSV)' })).toHaveAttribute('href', `/api/sak/rapport/${pid}/berichten.csv`);
  // Audit 13: hash en versie onder het rapport.
  await expect(page.locator('footer[data-vingerafdruk]')).toContainText(/beveiligersrapport · SAK versie .+sha256 [0-9a-f]{64}/);
  await page.setViewportSize({ width: 1100, height: 1400 });
  await shot(page, 'rapport');

  expect(fouten).toEqual([]);

  // Terugzetten, zodat andere tests geen datum in de toekomst zien.
  await page.request.put(`/api/sak/dashboard/${pid}/info`, { data: { datum: '', einddatum: '', open: '', dicht: '', adres: 'Breestraat 50, Leiden', bijzonderheden: '' } });
});
