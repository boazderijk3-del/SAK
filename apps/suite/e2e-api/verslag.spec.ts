import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno, eigenAfzender, meldingTab } from './helpers';

// Wensen Boaz 09-12-2026: verslag met personen en foto's direct bij een
// uitgezette melding, "niets aan de hand, vervolg", gevonden voorwerpen op de
// telefoon met registratie aan wie het is meegegeven, herkomst van informatie
// in de meldkamer, en diensten met een rapport per dienst.

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
const shot = async (p: Page, naam: string, heel = false) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png`, fullPage: heel });
};
const fouten: string[] = [];
const bewaak = (p: Page) => p.on('pageerror', e => fouten.push(e.message));
async function telefoon(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  bewaak(p);
  return p;
}

test('verslag, niets aan de hand, gevonden op de telefoon, herkomst en dienstrapport', async ({ page, browser }) => {
  test.setTimeout(150_000);
  fouten.length = 0;
  bewaak(page);
  const k = randomUUID().slice(0, 4);
  const bas = maakAccount(`Bas Bar ${k}`, 'personeel');
  python(`
import sys
from sak_api import beheer
beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", "Bar")`, bas.email);
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);

  // ---- dienst openen (een eventueel open dienst van een eerdere run eerst dicht)
  const st = await (await page.request.get(`/api/sak/beheer/${pid}/diensten`)).json();
  if (st.open) await page.request.post(`/api/sak/diensten/${st.open.id}/sluiten`, { data: { openLaten: true, reden: 'vorige test' } });
  await page.goto(`/sak/beheer?project=${pid}&tab=diensten`);
  const diensten = page.getByRole('region', { name: 'Diensten' });
  await diensten.getByLabel('Naam van de dienst').fill(`Vrijdagavond ${k}`);
  await diensten.getByRole('button', { name: 'Dienst openen' }).click();
  await expect(diensten.locator('[data-dienst-open]')).toContainText(`Vrijdagavond ${k}`);

  // ---- twee meldingen, elk met een opdracht voor Bas
  const tel = await telefoon(browser);
  await inloggen(tel, bas, '/');
  await expect(tel).toHaveURL(/\/sak\/mobiel/);
  const basId = (await (await tel.request.get('/api/mobiel/ik')).json()).id;
  const opdracht = async (tekst: string, titel: string) => {
    const mid = randomUUID(), oid = randomUUID();
    expect((await page.request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
      id: mid, sub: 'Ruzie of agressie', plaats: 'club', locatie: 'Bar voor', wanneer: 'nu', tekst, contact: { anon: true } } })).ok()).toBeTruthy();
    expect((await page.request.post(`/api/sak/meldingen/${mid}/opdrachten`, { data: { id: oid, titel, toegewezen: [basId] } })).ok()).toBeTruthy();
    const dlg = tel.getByRole('alertdialog', { name: 'Nieuwe opdracht' });
    await expect(dlg).toBeVisible({ timeout: 8000 });
    await dlg.getByRole('button', { name: 'Alleen ontvangen, ik kan nog niet weg' }).click();
    await expect(dlg).toHaveCount(0);
    return { mid, kaart: tel.locator(`[data-opdracht="${oid}"]`) };
  };
  const { mid, kaart } = await opdracht(`vechtpartij bar ${k}`, `Vechtpartij bar ${k}`);

  // ---- verslag met twee personen, een foto en vervolg
  await kaart.getByRole('button', { name: 'Afronden' }).click();
  const form = tel.getByRole('region', { name: `Afronden Vechtpartij bar ${k}` });
  await form.getByLabel('Wat is er gebeurd').fill(`Twee mannen sloegen elkaar bij de bar ${k}. Uit elkaar gehaald.`);
  await form.getByRole('button', { name: 'Persoon', exact: true }).click();
  await form.getByLabel('Omschrijving persoon 1').fill('Snee boven oog');
  await form.getByRole('button', { name: 'Persoon toevoegen' }).click();
  await form.getByRole('group', { name: 'Persoon 2' }).getByRole('button', { name: /Dader/ }).click();
  await form.getByLabel('Naam persoon 2').fill(`Kees ${k}`);
  await form.getByLabel('Foto kiezen').setInputFiles({ name: 'letsel.png', mimeType: 'image/png', buffer: PNG });
  await expect(form.getByRole('button', { name: 'Foto 1 weghalen' })).toBeVisible();
  await form.getByText('Er moet nog iets gebeuren').click();
  await form.getByLabel('Wat moet er nog gebeuren').fill('EHBO moet nog naar het oog kijken');
  await shot(tel, 'mobiel-verslag', true);
  await form.getByRole('button', { name: /^Alleen verslag/ }).click();
  await expect(kaart.getByText('Verslag verstuurd.')).toBeVisible();

  // ---- meldkamer: verslag en herkomst
  await page.goto(`/sak/meldkamer?project=${pid}`);
  await page.getByRole('button', { name: new RegExp(`vechtpartij bar ${k}`) }).first().click();
  await meldingTab(page, 'Verloop');
  const verslag = page.locator('[data-verslag]').first();
  await expect(verslag).toContainText('Uit elkaar gehaald');
  await expect(verslag).toContainText(`Kees ${k}`);
  await expect(verslag).toContainText('EHBO moet nog naar het oog kijken');
  await meldingTab(page, 'Sturen');
  await page.getByRole('textbox', { name: 'Notitie' }).fill('Barman zag het begin');
  await page.getByLabel('Hoe kwam dit binnen').selectOption('Mondeling');
  await page.getByRole('button', { name: 'Toevoegen', exact: true }).click();
  await expect(page.getByText(/Barman zag het begin/).first()).toBeVisible();
  await meldingTab(page, 'Verloop');
  await page.getByRole('button', { name: 'Herkomst van de informatie' }).click();
  const herkomst = page.getByRole('region', { name: 'Herkomst' });
  await expect(herkomst).toContainText('Meldpagina');
  await expect(herkomst).toContainText('Mondeling');
  await expect(herkomst.locator('[data-herkomst-foto]')).toHaveCount(1);
  await expect(herkomst.locator('[data-herkomst-foto]')).toContainText(/[0-9a-f]{12}/);
  await expect(herkomst.locator('[data-keten="ok"]')).toContainText(/hashketen klopt/);
  await shot(page, 'meldkamer-verslag-herkomst', true);
  const h = await (await page.request.get(`/api/sak/meldingen/${mid}/herkomst`)).json();
  expect(h.fotos[0].sha256).toMatch(/^[0-9a-f]{64}$/);

  // ---- tweede opdracht: niets aan de hand
  const { mid: mid2, kaart: kaart2 } = await opdracht(`verdacht pakketje ${k}`, `Pakketje bij garderobe ${k}`);
  await kaart2.getByRole('button', { name: 'Afronden' }).click();
  await kaart2.getByRole('group', { name: 'Hoe liep het af' }).getByRole('button', { name: /^Niets aan de hand/ }).click();
  await expect(kaart2).toHaveCount(0, { timeout: 8000 });
  const d2 = await (await page.request.get(`/api/sak/meldingen/${mid2}`)).json();
  expect(d2.opdrachten[0].status).toBe('Afgerond');
  expect(d2.verslagen[0].niets).toBe(true);

  // ---- gevonden voorwerp: meldkamer registreert, de telefoon geeft het mee
  const vid = randomUUID();
  expect((await page.request.post('/api/sak/gevonden', { data: {
    id: vid, project: pid, soort: 'Telefoon', omschrijving: `Blauwe Samsung ${k}`, vindplaats: 'Garderobe' } })).ok()).toBeTruthy();
  await tel.getByRole('button', { name: 'Gevonden voorwerpen bekijken' }).click();
  const gev = tel.getByRole('region', { name: 'Gevonden voorwerpen' });
  await gev.getByLabel('Zoek gevonden voorwerp').fill(`Samsung ${k}`);
  const item = gev.locator('[data-voorwerp]', { hasText: `Blauwe Samsung ${k}` });
  await expect(item).toBeVisible();
  await item.getByRole('button', { name: 'Meegeven' }).click();
  await item.getByLabel('Meegegeven aan').fill(`Lisa Eigenaar ${k}`);
  await item.getByLabel('Telefoon ophaler').fill('0611122233');
  await item.getByRole('button', { name: 'Rijbewijs' }).click();
  await item.getByLabel('Hoe bewezen').fill('Ontgrendeld met pincode');
  await shot(tel, 'mobiel-gevonden-meegeven', true);
  await item.getByRole('button', { name: 'Meegegeven', exact: true }).click();
  await expect(item.getByRole('form')).toHaveCount(0);
  await gev.locator('button[aria-pressed]', { hasText: 'Meegegeven' }).click();
  await expect(gev.locator('[data-voorwerp]', { hasText: `Blauwe Samsung ${k}` })).toContainText(`Lisa Eigenaar ${k}`);
  const reg = (await (await page.request.get(`/api/sak/gevonden?project=${pid}&stand=opgehaald`)).json()).gevonden
    .find((v: { id: string }) => v.id === vid);
  expect(reg.opgehaald.legitimatie).toBe('Rijbewijs');
  expect(reg.opgehaald.door).toContain('Bas Bar');

  // ---- dienst sluiten: het rapport ligt vast
  await page.goto(`/sak/beheer?project=${pid}&tab=diensten`);
  await diensten.getByRole('button', { name: 'Dienst sluiten' }).click();
  // Einde dienst (audit punt 5): eerst langslopen; wat open blijft, met een reden.
  const langs = diensten.getByRole('region', { name: 'Langslopen' });
  await expect(langs).toContainText('Meldingen');
  await shot(page, 'beheer-langslopen');
  await langs.getByLabel('Waarom blijft dit open').fill('testdata van eerdere tests');
  await langs.getByRole('button', { name: /^Sluiten met \d+ open$/ }).click();
  const rij = diensten.locator('[data-dienst]', { hasText: `Vrijdagavond ${k}` });
  await expect(rij).toBeVisible();
  await shot(page, 'beheer-diensten');
  await rij.getByRole('link', { name: 'Rapport' }).click();
  await expect(page.locator('[data-rapport-dienst]')).toContainText(`Vrijdagavond ${k}`);
  await expect(page.locator('[data-open-bij-sluiten]')).toContainText('testdata van eerdere tests');
  await expect(page.getByText(`Twee mannen sloegen elkaar bij de bar ${k}`).first()).toBeVisible();
  await shot(page, 'dienstrapport');
  expect(fouten).toEqual([]);
});
