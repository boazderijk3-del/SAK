import { test, expect } from '@playwright/test';
import { inloggen, maakAccount, python, mkMenu } from './helpers';

// Bediening en portolog (Boaz 25-12-2026): "we moeten 1 gestroomlijnd proces hebben
// met een logische lay out en makkelijke stappen". Schakelaars per evenement op
// Bediening; Portoverkeer is het log, en van een logregel kom je in twee stappen
// bij een melding, zonder op de AI te wachten.

function portofeest(): { pid: string; ids: string[] } {
  const naam = `Bedieningfeest ${Date.now()}`;
  const [pid, ...ids] = python(`
import sys, uuid
from sak_api.db import pool
oid, pid, kid = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
ids = [uuid.uuid4() for _ in range(3)]
with pool().connection() as c:
    c.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'Bedieningclub', %s, 'beheer')", (oid, 'bd-' + oid.hex[:8]))
    c.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, %s)", (pid, oid, 'p-' + pid.hex[:8], sys.argv[1]))
    c.execute("insert into sak.porto_project (project_id, aan) values (%s, true)", (pid,))
    c.execute("insert into sak.porto_kastje (id, project_id, naam, sleutel_hash) values (%s, %s, 'Kanaal 1', %s)", (kid, pid, uuid.uuid4().hex))
    for i, t in enumerate(["Unit 3 voor meldkamer.", "Ruzie bij de garderobe, twee man, kom maar.", "Unit 5: nog een derde erbij bij de garderobe."]):
        c.execute("insert into sak.porto_uitzending (id, project_id, kastje_id, kanaal, begin_op, duur_ms, ontvangen_op, mime, audio, tekst, tekst_stand, roepnamen)"
                  " values (%s, %s, %s, '1', now() - make_interval(secs => %s), 2000, now() - make_interval(secs => %s), 'audio/wav', 'RIFF', %s, 'klaar', '[]')",
                  (ids[i], pid, kid, 60 - 10 * i, 58 - 10 * i, t))
print(pid)
for i in ids: print(i)`, naam).split('\n');
  return { pid, ids };
}

test('portolog · regels aanvinken, er een melding van maken, en een regel bij die melding zetten', async ({ page }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const { pid, ids } = portofeest();
  await inloggen(page, maakAccount('Cees Centralist', 'centralist'), `/sak/portoverkeer?project=${pid}`);

  // Het log staat er; de instellingen niet meer, alleen een korte stand en de weg erheen.
  await expect(page.locator(`[data-uitzending="${ids[1]}"]`)).toContainText('Ruzie bij de garderobe');
  await expect(page.locator('[data-porto-stand]')).toHaveText(/^Opnemen staat aan · 1 kastje, 1 stil/);
  await expect(page.getByRole('button', { name: 'Kastje toevoegen' })).toHaveCount(0);
  const naar = page.getByRole('region', { name: 'Naar een melding' });
  await expect(naar).toContainText('Vink links één of meer regels aan');

  // Twee regels aanvinken, "+ Melding hiervan": de tekst staat al klaar uit het log.
  await page.locator(`[data-uitzending="${ids[0]}"]`).getByRole('checkbox').check();
  await page.locator(`[data-uitzending="${ids[1]}"]`).getByRole('checkbox').check();
  await expect(naar.locator('[data-gekozen]')).toContainText('2 regels gekozen');
  await naar.getByRole('button', { name: '+ Melding hiervan' }).click();
  await expect(naar.getByLabel('Wat er is')).toHaveValue('Unit 3 voor meldkamer. Ruzie bij de garderobe, twee man, kom maar.');
  await expect(naar.getByRole('button', { name: 'Melding maken' })).toBeDisabled();
  const soort = naar.getByLabel('Soort');
  await expect(soort.locator('option')).not.toHaveCount(1);
  await soort.selectOption({ index: 1 });
  await naar.getByLabel('Plek').fill('Garderobe');
  await naar.getByLabel('Wat er is').fill('Ruzie bij de garderobe, twee man.');
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/portolog-naar-melding.png' });
  await naar.getByRole('button', { name: 'Melding maken' }).click();
  const gedaan = naar.locator('[data-gedaan]');
  await expect(gedaan).toContainText(/^Melding M-\d+ gemaakt\.$/);
  const nummer = (await gedaan.getByRole('link').textContent())!.trim();
  // De regels dragen nu de melding, als link; het vinkje is weg.
  await expect(page.locator(`[data-uitzending="${ids[0]}"] [data-bij-melding="${nummer}"]`)).toBeVisible();
  await expect(page.locator(`[data-uitzending="${ids[1]}"] [data-bij-melding="${nummer}"]`)).toBeVisible();
  await expect(page.locator(`[data-uitzending="${ids[2]}"] [data-bij-melding]`)).toHaveCount(0);
  await expect(page.locator(`[data-uitzending="${ids[0]}"]`).getByRole('checkbox')).not.toBeChecked();

  // De derde regel bij de open melding.
  await page.locator(`[data-uitzending="${ids[2]}"]`).getByRole('checkbox').check();
  await naar.getByRole('button', { name: 'Bij een open melding…' }).click();
  const kies = naar.getByLabel('Open melding');
  await expect(kies.locator('option', { hasText: nummer })).toHaveCount(1);
  await kies.selectOption((await kies.locator('option', { hasText: nummer }).getAttribute('value'))!);
  await naar.getByRole('button', { name: 'Erbij zetten' }).click();
  await expect(naar.locator('[data-gedaan]')).toHaveText(`Bij melding ${nummer} gezet.`);
  await expect(page.locator(`[data-uitzending="${ids[2]}"] [data-bij-melding="${nummer}"]`)).toBeVisible();

  // In de meldkamer: de melding draagt de portolog, met de tijden van de uitzendingen.
  await page.locator(`[data-uitzending="${ids[2]}"] [data-bij-melding="${nummer}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/sak/meldkamer\\?project=${pid}&m=`));
  // Vanuit het log open je de melding meteen op de tab Porto: alle drie de regels staan erbij.
  await expect(page.locator('[data-porto-regel][data-gekoppeld="true"]')).toHaveCount(3, { timeout: 10_000 });
  expect(fouten).toEqual([]);
});

test('bediening · per onderdeel, terug naar waar je was, AI alleen door de beheerder, past op een telefoon', async ({ page, browser }) => {
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const { pid } = portofeest();

  // Centralist: via de meldkamer naar Bediening, standaard Beeld.
  await inloggen(page, maakAccount('Cees Centralist', 'centralist'), `/sak/meldkamer?project=${pid}`);
  await expect(page).toHaveURL(new RegExp(`/sak/meldkamer\\?project=${pid}`));
  // Eerst de meldkamer laten laden: die zet zelf nog iets in de adresbalk.
  await expect(page.getByText('Geen meldingen in deze lijst')).toBeVisible();
  // De eerste klik op de pagina zet het geluid aan; daarbij mag niets verspringen, anders mist hij zijn doel.
  // De geluidsknop is even breed als zijn langste tekst, zodat er bij het wisselen niets verspringt.
  const knop = page.getByRole('button', { name: 'Geluid uitzetten' });
  await expect(knop).toContainText('Klik voor geluid');
  expect(await knop.evaluate((b: HTMLElement) => b.scrollWidth <= b.clientWidth)).toBe(true);
  await mkMenu(page, 'Instellen');
  await expect(page.locator('[data-link-bediening]')).toHaveAttribute('href', `/sak/bediening?project=${pid}&van=meldkamer`);
  await page.locator('[data-link-bediening]').click();
  await expect(page).toHaveURL(new RegExp(`/sak/bediening\\?project=${pid}&van=meldkamer`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Beeld · Bedieningfeest/);
  await page.locator('[data-deel="porto"]').click();
  await expect(page).toHaveURL(/deel=porto/);
  await expect(page.getByRole('region', { name: 'Opnemen' }).getByRole('checkbox')).toBeChecked();
  await expect(page.getByRole('region', { name: 'Kastjes' })).toContainText('Kanaal 1');
  // Een kastje dat nooit verbonden was, is een storing, geen rust.
  await expect(page.getByRole('region', { name: 'Kastjes' }).getByRole('alert')).toContainText('Kastje Kanaal 1 geeft geen teken van leven');
  await page.locator('[data-deel="ai"]').click();
  await expect(page.getByRole('region', { name: 'AI' })).toContainText('Alleen de beheerder zet AI-voorstellen aan of uit');
  await expect(page.getByRole('region', { name: 'AI' }).getByRole('checkbox')).toHaveCount(0);
  await page.locator('[data-deel="berichten"]').click();
  await expect(page.getByRole('link', { name: 'Naar Beheer › Koppelingen' })).toHaveAttribute('href', `/sak/beheer?tab=koppelingen&project=${pid}`);

  // Meldingen op deze computer: geluid uit, en de meldkamer neemt dat over.
  await page.locator('[data-deel="meldingen"]').click();
  const geluid = page.getByRole('region', { name: 'Meldingen op deze computer' }).getByRole('checkbox', { name: /^Geluid/ });
  await expect(geluid).toBeChecked();
  await geluid.uncheck();
  expect(await page.evaluate(() => localStorage.getItem('sak-geluid'))).toBe('uit');
  await geluid.check();
  expect(await page.evaluate(() => localStorage.getItem('sak-geluid'))).toBe('aan');

  // Op een telefoon: het menu boven het onderdeel, niets steekt uit.
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: 402, height: 874 });
  await page.locator('[data-deel="porto"]').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/bediening-telefoon.png', fullPage: true });
  await page.setViewportSize(vp);

  await page.getByRole('link', { name: 'Terug naar Meldkamer' }).click();
  await expect(page).toHaveURL(new RegExp(`/sak/meldkamer\\?project=${pid}`));

  // Beheerder: AI aan voor dit evenement, met het logboek erbij.
  const ctx = await browser.newContext();
  const b = await ctx.newPage();
  b.on('pageerror', e => fouten.push(e.message));
  await inloggen(b, maakAccount('Boaz Beheer', 'beheerder'), `/sak/bediening?project=${pid}&deel=ai`);
  const ai = b.getByRole('region', { name: 'AI' }).locator('[data-ai-voorstellen]');
  await expect(ai.getByRole('checkbox')).not.toBeChecked();
  await ai.getByRole('checkbox').check();
  await expect(ai.getByRole('checkbox')).toBeChecked();
  await expect.poll(() => python(`
import sys
from sak_api.db import pool
with pool().connection() as c:
    r = c.execute("select voorstellen from sak.ai_project where project_id = %s", (sys.argv[1],)).fetchone()
    print(r["voorstellen"] if r else None)`, pid)).toBe('True');
  if (process.env.SCHERMAFDRUK_MAP) await b.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/bediening-ai.png' });
  // Van Beeld (geen van=) gaat terug naar Beeld.
  await b.goto(`/sak/bediening?project=${pid}&deel=beeld`);
  await expect(b.locator('[data-terug-naar-beeld]')).toHaveAttribute('href', `/sak/beeld?project=${pid}`);
  await b.goto(`/sak/bediening?project=${pid}&deel=beeld&van=mobiel`);
  await expect(b.locator('[data-terug-naar-beeld]')).toHaveAttribute('href', `/sak/beeld?project=${pid}&van=mobiel`);
  await ctx.close();
  expect(fouten).toEqual([]);
});

test('bediening · niet voor personeel', async ({ page }) => {
  await inloggen(page, maakAccount('Jan Beveiliger', 'personeel'), '/sak/bediening');
  await expect(page.getByRole('alert')).toContainText('Bediening is voor de meldkamer');
  await expect(page.getByRole('region', { name: 'Opnemen' })).toHaveCount(0);
});
