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
  await expect(rij).toContainText('/ 101');
  await expect(rij).toContainText('niet gehaald');     // altijd hetzelfde antwoord zakt, zoals het hoort
  await expect(ai).toContainText('Keuze volgens de regel: eigen: testmodel');
  await ai.getByRole('button', { name: 'Toon het volledige verslag' }).click();
  await expect(ai.locator('pre')).toContainText('Fout per bericht');
  await expect(page.getByRole('region', { name: 'Logboek' })).toContainText('kreeg de uitslag van de stille test van de AI');
  await ai.screenshot({ path: 'test-results/systeem-ai.png' });

  await page.setViewportSize({ width: 402, height: 874 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
  await ai.screenshot({ path: 'test-results/systeem-ai-telefoon.png' });
  expect(fouten).toEqual([]);
});
