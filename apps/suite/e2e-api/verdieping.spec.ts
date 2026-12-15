import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno } from './helpers';

// Verdieping bij de hulpknop (Boaz, 10-12-2026; docs/verdieping.md). De Android-app
// zet window.SAKSensoren neer; hier speelt een nep-brug die rol, met een luchtdruk
// die de test zelf zet. Zonder brug (Chrome) is er niets anders: zie hulp.spec.

const SCHAAL_M = 29.27 * 293.0;
const druk = (ref: number, verdiepingen: number, afwijking = 0) => ref * Math.exp(-verdiepingen * 3.5 / SCHAAL_M) + afwijking;

async function appToestel(browser: Browser, a: { email: string; geheim: string }, hpa: number) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  await ctx.addInitScript((start: number) => {
    const w = window as unknown as { __hpa: number; SAKSensoren: unknown };
    // Overleeft een herlading: de test zet hem via localStorage.
    w.__hpa = Number(localStorage.getItem('test-hpa') ?? start);
    const luisteraars: ((e: { data: string }) => void)[] = [];
    w.SAKSensoren = {
      postMessage(s: string) {
        const q = JSON.parse(s);
        setTimeout(() => luisteraars.forEach(f => f({ data: JSON.stringify({ id: q.id, hpa: w.__hpa, n: 9 }) })), 20);
      },
      addEventListener(_: string, f: (e: { data: string }) => void) { luisteraars.push(f); },
    };
  }, hpa);
  const p = await ctx.newPage();
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}
const zetDruk = (p: Page, hpa: number) => p.evaluate(h => {
  (window as unknown as { __hpa: number }).__hpa = h; localStorage.setItem('test-hpa', String(h));
}, hpa);
const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};

test('hulpknop in de app: de meldkamer ziet de verdieping, met herkomst', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const k = randomUUID().slice(0, 4);
  const REF = `Referentie Post ${k}`, BAS = `Bas Boven ${k}`;
  const ref = maakAccount(REF, 'personeel'), bas = maakAccount(BAS, 'personeel');
  for (const [a, post] of [[ref, 'Meldpost'], [bas, 'Grote zaal']] as const)
    python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", sys.argv[2]))`, a.email, post);

  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);

  // ---- Beheer: aanzetten en de referentie aanwijzen
  await page.goto(`/sak/beheer?project=${pid}&tab=koppelingen`);
  const paneel = page.getByRole('region', { name: 'Verdieping bij de hulpknop' });
  await expect(paneel.getByLabel('Referentietelefoon')).toBeVisible();
  await paneel.getByLabel('Hoogte per verdieping (m)').fill('3.5');
  await paneel.getByLabel('Referentietelefoon').selectOption({ label: REF });
  await paneel.getByRole('button', { name: 'Instellingen bewaren' }).click();
  const aan = paneel.getByRole('checkbox', { name: 'Aan voor dit evenement' });
  await expect(aan).toBeEnabled();
  if (!(await aan.isChecked())) await aan.check();
  await expect(aan).toBeChecked();
  await expect(paneel.locator('[data-referentiestand]')).toContainText(`${REF}: nog geen meting`);

  // ---- de referentietelefoon meet uit zichzelf
  const refTel = await appToestel(browser, ref, 1013.0);
  await expect(refTel.locator('[data-referentie]')).toContainText('Referentietelefoon');
  await expect(refTel.locator('[data-referentie]')).toContainText('Laatste meting');
  await shot(refTel, 'mobiel-referentie');

  // ---- ijken bij de briefing: Bas' barometer leest 0,5 hPa te laag
  const tel = await appToestel(browser, bas, 1013.0 - 0.5);
  await page.waitForTimeout(500);   // stroom van de telefoon open
  await paneel.getByLabel('Ijken op verdieping').selectOption({ label: 'Begane grond' });
  await paneel.getByRole('button', { name: 'Nu ijken' }).click();
  await expect(paneel).toContainText('Ijken loopt tot');
  await expect.poll(async () => {
    const s = await (await page.request.get(`/api/sak/beheer/${pid}/verdieping`)).json();
    return s.geijkt[bas.id]?.bruikbaar ?? false;
  }, { timeout: 10_000 }).toBe(true);
  await page.reload();
  await expect(paneel.locator('[data-niet-geijkt]')).not.toContainText(BAS);
  if (process.env.SCHERMAFDRUK_MAP) await paneel.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/beheer-verdieping.png` });

  // ---- het weer zakt een beetje; Bas staat op de derde en drukt rood
  await zetDruk(refTel, 1012.7);
  await refTel.reload();   // meteen een nieuwe referentiemeting (anders pas na 30 s)
  await expect(refTel.locator('[data-referentie]')).toContainText('Laatste meting');
  await zetDruk(tel, druk(1012.7, 3, -0.5));
  await tel.locator('[data-knop="rood"]').click();
  await tel.getByRole('dialog', { name: 'Spoed' }).getByRole('button', { name: 'Versturen' }).click();
  await expect(tel.locator('[data-hulpvraag="rood"]')).toBeVisible();

  let mid = '';
  await expect.poll(async () => {
    const l = (await (await page.request.get(`/api/sak/meldingen?project=${pid}`)).json()).meldingen;
    const m = l.find((x: { soort: string; door: string }) => x.soort === 'hulp-rood' && x.door === BAS);
    mid = m?.id ?? '';
    return m?.positie?.tekst;
  }, { timeout: 10_000 }).toBe('Verdieping 3');

  await page.goto(`/sak/meldkamer?project=${pid}&m=${mid}`);
  const regel = page.locator('[data-positie]');
  await expect(regel).toContainText('Verdieping 3');
  await expect(regel).toContainText('geijkt');
  await expect(regel).toContainText('bij de briefing');
  await expect(regel).toContainText('referentie');
  await expect(page.locator('[data-nood]', { hasText: BAS })).toBeVisible();
  await shot(page, 'meldkamer-verdieping');

  // Uit laten staan voor de rest van de tests.
  await page.goto(`/sak/beheer?project=${pid}&tab=koppelingen`);
  await paneel.getByRole('checkbox', { name: 'Aan voor dit evenement' }).uncheck();
  await expect(paneel.locator('[data-referentiestand]')).toHaveCount(0);
});
