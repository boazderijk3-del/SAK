import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { inloggen, maakAccount, python, totp } from './helpers';

// AI-agent op de Systeempagina (Boaz 15-12-2026): aanbieder kiezen, testen, en
// de stille test op de server draaien. Een nep-aanbieder op localhost in de
// OpenAI-vorm; er gaat niets naar buiten.

let nep: Server;
let adres = '';
test.beforeAll(async () => {
  nep = createServer((req, res) => {
    let lijf = '';
    req.on('data', d => { lijf += d; });
    req.on('end', () => {
      const props = JSON.parse(lijf).response_format.json_schema.schema.properties;
      const soort = props.soort.enum.includes('Onwel') ? 'Onwel' : props.soort.enum[0];
      const antwoord = { indeling: 'melding', soort, plek: props.plek.enum.includes('Bar') ? 'Bar' : 'onbekend', plek_detail: '',
        prioriteit: 'P1', samenvatting: 'Flauwgevallen', ontbreekt: [], vervolgvraag: '', dubbel: 'geen', dubbel_reden: '',
        citaten: { soort: '', plek: '', prioriteit: '' } };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(antwoord) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 900, completion_tokens: 100 } }));
    });
  });
  await new Promise<void>(r => nep.listen(0, '127.0.0.1', () => r()));
  const a = nep.address();
  adres = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/v1`;
});
test.afterAll(() => { nep.close(); python(`from sak_api.db import pool\nwith pool().connection() as c: c.execute("delete from sak.sleutel")`); });

test('systeem · AI-agent aansluiten via een eigen adres, testen en de stille test', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/systeem');
  const ai = page.locator('[data-dienst="ai"]');
  await expect(ai).toContainText('Mistral: EU (Frankrijk)');
  await expect(ai.getByRole('button', { name: 'Stille test draaien' })).toBeDisabled();

  await page.getByLabel('Code uit je authenticator-app').fill(totp(b.geheim));
  await page.getByRole('button', { name: 'Ontgrendel' }).click();
  await expect(page.locator('[data-ontgrendeld]')).toContainText('Wijzigen staat open');

  async function vul(veld: string, label: string, waarde: string, kies = false) {
    const rij = page.locator(`[data-veld="${veld}"]`);
    await rij.getByRole('button', { name: `Vul in: ${label}` }).click();
    if (kies) await rij.getByLabel(label, { exact: true }).selectOption(waarde);
    else await rij.getByLabel(label, { exact: true }).fill(waarde);
    await rij.getByRole('button', { name: 'Opslaan' }).click();
    await expect(rij.locator('[data-bron]')).toContainText('Hier ingevuld');
  }
  await vul('AI_AANBIEDER', 'Aanbieder', 'eigen', true);
  await vul('AI_MODEL', 'Model', 'testmodel');
  await vul('AI_EIGEN_ADRES', 'Adres eigen server', adres);

  await ai.getByRole('button', { name: 'Test de verbinding' }).click();
  await expect(ai.locator('[data-test="ok"]')).toContainText('testmodel antwoordde');
  await expect(ai.locator('[data-test="ok"]')).toContainText('Iemand is onwel · Bar · P1');

  await ai.getByRole('button', { name: 'Stille test draaien' }).click();
  const rij = ai.locator('[data-model="eigen: testmodel"]');
  await expect(rij).toBeVisible({ timeout: 30_000 });
  await expect(rij).toContainText('/ 230')   // het toetsdeel;
  await expect(rij).toContainText('niet gehaald');     // altijd hetzelfde antwoord zakt, zoals het hoort
  await expect(ai).toContainText('Keuze volgens de regel: eigen: testmodel');
  await ai.getByRole('button', { name: 'Toon het volledige verslag' }).click();
  await expect(ai.locator('pre')).toContainText('Fout per bericht');
  await expect(ai.locator('pre')).toContainText('Per stijl');
  await expect(page.getByRole('region', { name: 'Logboek' })).toContainText('kreeg de uitslag van de stille test van de AI');
  await ai.screenshot({ path: 'test-results/systeem-ai.png' });

  await page.setViewportSize({ width: 402, height: 874 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
  await ai.screenshot({ path: 'test-results/systeem-ai-telefoon.png' });
  expect(fouten).toEqual([]);
});

test('systeem · AI inleren: werkinstructie, voorbeelden uit de meldkamer, stille test met het project', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const naam = `Leerfeest ${Date.now()}`;
  // Een eigen project met één ingedeelde WhatsApp: ehbo, Bar, P1.
  python(`
import sys, uuid
from sak_api.db import pool
oid, pid, gid, mid = uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
with pool().connection() as c:
    c.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'Leerclub', %s, 'beheer')", (oid, 'l-' + oid.hex[:8]))
    c.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, %s)", (pid, oid, 'p-' + pid.hex[:8], sys.argv[1]))
    c.execute("insert into sak.melding (id, opdrachtgever_id, project_id, voorval_tijd, bron, soort, type, prioriteit, locatie, tekst, kanaal, categorie)"
              " values (%s, %s, %s, now(), 'whatsapp', 'whatsapp', 'Overig', 'P1', 'Bar', 'x', 'whatsapp', 'ehbo')", (mid, oid, pid))
    c.execute("insert into sak.gesprek (id, project_id, kanaal, telefoon, soort, melding_id) values (%s, %s, 'whatsapp', %s, 'melding', %s)", (gid, pid, '3169' + str(gid.int)[:7], mid))
    c.execute("insert into sak.gesprek_bericht (id, gesprek_id, richting, tekst, status) values (%s, %s, 'in', 'Iemand ligt op de grond bij de bar', 'ontvangen')", (uuid.uuid4(), gid))`, naam);

  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/systeem');
  const ai = page.locator('[data-dienst="ai"]');
  await page.getByLabel('Code uit je authenticator-app').fill(totp(b.geheim));
  await page.getByRole('button', { name: 'Ontgrendel' }).click();
  await expect(page.locator('[data-ontgrendeld]')).toContainText('Wijzigen staat open');
  for (const [veld, label, waarde] of [['AI_MODEL', 'Model', 'testmodel'], ['AI_EIGEN_ADRES', 'Adres eigen server', adres]]) {
    const rij = page.locator(`[data-veld="${veld}"]`);
    await rij.getByRole('button', { name: new RegExp(`^(Vul in|Wijzig): ${label}$`) }).click();   // de eerste test kan hem al gezet hebben
    await rij.getByLabel(label, { exact: true }).fill(waarde);
    await rij.getByRole('button', { name: 'Opslaan' }).click();
    await expect(rij.locator('[data-bron]')).toContainText('Hier ingevuld');
  }
  const rij = page.locator('[data-veld="AI_AANBIEDER"]');
  await rij.getByRole('button', { name: /^(Vul in|Wijzig): Aanbieder$/ }).click();
  await rij.getByLabel('Aanbieder', { exact: true }).selectOption('eigen');
  await rij.getByRole('button', { name: 'Opslaan' }).click();

  const leren = ai.locator('[data-ai-leren]');
  await leren.getByLabel('Project').selectOption({ label: `Leerclub · ${naam}` });
  const vb = leren.locator('[data-voorbeeld]');
  await expect(vb).toHaveCount(1);
  await expect(vb).toContainText('Iemand ligt op de grond bij de bar');
  await expect(vb).toContainText('· Bar · P1');
  await expect(leren).toContainText('1 van 1 voorbeelden in gebruik');

  await leren.getByLabel('Werkinstructie').fill('Iemand op de grond is altijd EHBO en P1.');
  await leren.getByRole('button', { name: 'Werkinstructie opslaan' }).click();
  await expect(leren.getByRole('status')).toContainText('Opgeslagen');
  await expect(leren).toContainText('laatst gewijzigd door Boaz Beheer');

  await vb.getByRole('checkbox').uncheck();
  await expect(leren).toContainText('0 van 1 voorbeelden in gebruik');
  await vb.getByRole('checkbox').check();
  await expect(leren).toContainText('1 van 1 voorbeelden in gebruik');

  await ai.getByRole('checkbox', { name: /Met de werkinstructie en voorbeelden van Leerclub/ }).check();
  await ai.getByRole('button', { name: 'Stille test draaien' }).click();
  await expect(ai.locator('[data-model="eigen: testmodel"]')).toContainText('/ 231', { timeout: 30_000 });
  await expect(ai).toContainText('en 1 voorbeelden van het project; 1 daarvan telden ook als testbericht');
  await expect(page.getByRole('region', { name: 'Logboek' })).toContainText('wijzigde de werkinstructie van de AI');
  await leren.screenshot({ path: 'test-results/systeem-ai-leren.png' });
  await page.setViewportSize({ width: 402, height: 874 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
  expect(fouten).toEqual([]);
});

test('systeem · testset zelf aanvullen', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const b = maakAccount('Boaz Beheer', 'beheerder');
  await inloggen(page, b, '/sak/systeem');
  const ts = page.locator('[data-ai-testset]');
  await expect(ts).toContainText('vaste berichten in de testset');
  await ts.getByLabel('Testbericht').fill('yo\nmn boy is out in het rookhok');
  await ts.getByLabel('Soort').selectOption({ label: 'EHBO' });
  await expect(ts.getByLabel('Prioriteit')).toHaveValue('P1');               // de standaard van de soort
  expect(await ts.getByLabel('Prioriteit').evaluate((s: HTMLSelectElement) => [...s.options].map(o => o.text + (o.disabled ? '-uit' : '')).join(' '))).toBe('P1 P2-uit P3-uit');
  await ts.getByLabel('Plek').selectOption('Rookruimte');
  await ts.getByLabel('Stijl').fill('straattaal');
  await ts.getByLabel('Deel').selectOption('oefen');
  await ts.getByLabel('Opmerking').fill('out = buiten westen');
  await ts.getByRole('button', { name: 'Testbericht toevoegen' }).click();
  await expect(ts.getByRole('status')).toContainText('Toegevoegd');
  const rij = ts.locator('[data-testbericht]').first();
  await expect(rij).toContainText('yo / mn boy is out in het rookhok');
  await expect(rij).toContainText('EHBO · Rookruimte · P1');
  await expect(ts.getByLabel('Stijl')).toHaveValue('straattaal');            // blijft staan voor de volgende
  await expect(page.getByRole('region', { name: 'Logboek' })).toContainText('wijzigde de testset van de AI');
  await ts.screenshot({ path: 'test-results/systeem-ai-testset.png' });
  await rij.getByRole('button', { name: /^Verwijder testbericht/ }).click();
  await expect(ts).toContainText('0 zelf ingevuld');
  // een lijst plakken zoals uit Google Sheets: eerst controleren, dan alleen de goede rijen
  const plak = ts.locator('[data-ai-plakken]');
  await plak.locator('summary').click();
  await plak.getByLabel('Geplakte lijst').fill([
    'bericht\tkanaal\tindeling\tsoort\tplek\tprioriteit\tstijl\tdeel\topmerking',
    'yo er gaat hier een chick bad op het dak terras e2e\twhatsapp\tmelding\tEHBO\tTerras\tP1\tstudentenapp gemengd\toefen\tgaat bad = onwel',
    'iemand kotst e2e\twhatsapp\tmelding\tEHBO\tBar\tP3\tstraattaal\ttoets\t',
  ].join('\n'));
  await plak.getByRole('button', { name: 'Controleren' }).click();
  await expect(plak.getByRole('status')).toHaveText('1 goed, 1 niet.');
  await expect(plak.locator('[data-plakfouten]')).toContainText('Bericht 2: EHBO is minstens P1.');
  await plak.screenshot({ path: 'test-results/systeem-ai-plakken.png' });
  await plak.getByRole('button', { name: '1 toevoegen' }).click();
  await expect(plak.getByRole('status')).toContainText('1 toegevoegd');
  await expect(ts.locator('[data-testbericht]').first()).toContainText('chick bad op het dak terras e2e');
  await ts.locator('[data-testbericht]').first().getByRole('button', { name: /^Verwijder testbericht/ }).click();
  await expect(ts).toContainText('0 zelf ingevuld');
  await page.setViewportSize({ width: 402, height: 874 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
  expect(fouten).toEqual([]);
});
