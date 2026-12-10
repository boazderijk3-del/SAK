import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, sineRegno, eigenAfzender } from './helpers';

// Rapport onveilige situaties (Boaz 09-12-2026): pas een uitdraai nadat is
// vastgelegd wat ermee gebeurt en aan wie, en later terugzien wie het weet.

const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png`, fullPage: true });
};

test('onveilige situaties: vastleggen aan wie, uitdraai, ontvangst en terugzien', async ({ page }) => {
  test.setTimeout(90_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const k = randomUUID().slice(0, 4);
  for (const tekst of [`nooduitgang vol kratten ${k}, bel 0612345678`, `weer kratten ${k}`]) {
    const r = await page.request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
      id: randomUUID(), sub: 'Onveilige situatie', plaats: 'club', locatie: `Trap ${k}`, tekst,
      contact: { anon: false, naam: 'Lotte Melder', telefoon: '0687654321' } } });
    expect(r.ok()).toBeTruthy();
  }
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);

  await page.goto(`/sak/rapport?project=${pid}`);
  await page.getByRole('link', { name: 'Onveilige situaties' }).click();
  await expect(page).toHaveURL(/\/sak\/onveilig\?project=/);
  const rij = page.locator('[data-situatie]', { hasText: `nooduitgang vol kratten ${k}` });
  await expect(rij).toContainText('Nog niet');
  await expect(rij).toContainText('2× bij deze opdracht');
  await expect(page.locator('body')).not.toContainText('0612345678');
  await expect(page.locator('body')).not.toContainText('Lotte');
  // Alleen de twee van deze test erin (andere tests laten ook onveilige situaties achter).
  for (const r of await page.locator('[data-situatie]').all())
    await r.getByRole('checkbox').setChecked((await r.textContent())!.includes(`kratten ${k}`));

  const vorm = page.getByRole('form', { name: 'Uitdraai maken' });
  const knop = vorm.getByRole('button', { name: /Vastleggen en uitdraai maken \(2\)/ });
  await expect(knop).toBeDisabled();                       // eerst invullen
  await expect(vorm).toContainText('Nog nodig: wat ermee gebeurt, aan wie (naam), wie dat is, hoe je hem overdraagt');
  await vorm.getByLabel('Wat gebeurt ermee').selectOption('Laten oplossen door de organisatie');
  await vorm.getByLabel('Aan wie (naam)').fill(`Piet Bestuur ${k}`);
  await vorm.getByLabel('Functie').fill('Voorzitter');
  await vorm.getByLabel('Wie is dat').selectOption('Verenigingsbestuur');
  await vorm.getByLabel('Hoe overgedragen').selectOption('Op papier overhandigd');
  await shot(page, 'onveilig-werkblad');
  await knop.click();

  await expect(page).toHaveURL(/uitdraai=/);
  const kop = page.getByRole('region', { name: 'Overdracht' });
  await expect(kop).toContainText(`Piet Bestuur ${k} · Voorzitter, L.S.V. Minerva (Verenigingsbestuur)`);
  await expect(kop).toContainText('Laten oplossen door de organisatie');
  await expect(page.getByRole('region', { name: 'Steeds dezelfde plek' })).toContainText(`Trap ${k}`);
  await expect(page.locator('body')).not.toContainText('0612345678');
  await expect(page.locator('footer[data-vingerafdruk]')).toContainText(/overdracht onveilige situaties · SAK versie .+sha256 [0-9a-f]{64}/);
  await page.getByLabel('Notitie bij ontvangst').fill('getekend op papier');
  await page.getByRole('button', { name: 'Ontvangst vastleggen' }).click();
  await expect(page.locator('[data-ontvangst]')).toContainText('Bevestigd op');
  await shot(page, 'onveilig-uitdraai');

  // Terug: de overdracht staat in de lijst, en bij elke situatie.
  await page.getByRole('link', { name: '← Onveilige situaties' }).click();
  await expect(rij).toContainText(`Piet Bestuur ${k}`);
  const nummer = await page.locator('[data-overdracht]').first().textContent();
  expect(nummer).toMatch(/^OV-\d{4}$/);
  // Ook het beveiligingsrapport ziet de overdracht.
  await page.goto(`/sak/rapport?project=${pid}`);
  await expect(page.getByRole('region', { name: 'Onveilige situaties' })).toContainText(`Piet Bestuur ${k}`);
  expect(fouten).toEqual([]);
});
