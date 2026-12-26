import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno, eigenAfzender, meldingTab } from './helpers';

// Wensen Boaz 09-12-2026: einde-shift knop (tijden in het beveiligersrapport,
// niet naar de klant), melding afronden door de beveiliger met een afloop
// ("gasten verwijderd, geen gevolgen"), en chatten met de melder via de
// meldpagina, met vaste teksten en antwoordknoppen.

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

test('shift beginnen en eindigen, afronden met afloop, heropenen', async ({ page, browser }) => {
  test.setTimeout(120_000);
  fouten.length = 0;
  bewaak(page);
  const k = randomUUID().slice(0, 4);
  const bas = maakAccount(`Bas Shift ${k}`, 'personeel');
  python(`
import sys
from sak_api import beheer
beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", "Bar")`, bas.email);
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);

  const tel = await telefoon(browser);
  await inloggen(tel, bas, '/');
  await expect(tel).toHaveURL(/\/sak\/mobiel/);
  const shift = tel.getByRole('region', { name: 'Shift' });
  await expect(shift).toContainText('nog niet begonnen');
  await shift.getByRole('button', { name: 'Begin shift' }).click();
  await expect(shift).toContainText('Shift sinds');
  await shot(tel, 'mobiel-shift');

  // ---- melding, opdracht, afronden met "gasten verwijderd"
  const basId = (await (await tel.request.get('/api/mobiel/ik')).json()).id;
  const mid = randomUUID(), oid = randomUUID();
  expect((await page.request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: mid, sub: 'Ruzie of agressie', plaats: 'club', locatie: 'Bar voor', wanneer: 'nu', tekst: `opstootje ${k}`, contact: { anon: true } } })).ok()).toBeTruthy();
  expect((await page.request.post(`/api/sak/meldingen/${mid}/opdrachten`, { data: { id: oid, titel: `Opstootje ${k}`, toegewezen: [basId] } })).ok()).toBeTruthy();
  const dlg = tel.getByRole('alertdialog', { name: 'Nieuwe opdracht' });
  await expect(dlg).toBeVisible({ timeout: 8000 });
  await dlg.getByRole('button', { name: 'Alleen ontvangen, ik kan nog niet weg' }).click();
  // Met een open taak kan de shift niet dicht.
  await shift.getByRole('button', { name: 'Einde shift' }).click();
  await expect(tel.getByRole('alertdialog', { name: 'Einde shift' })).toContainText('open taak');
  await expect(tel.getByRole('button', { name: 'Ja, einde shift' })).toBeDisabled();
  await shot(tel, 'mobiel-einde-shift-open-taak');
  await tel.getByRole('alertdialog', { name: 'Einde shift' }).getByRole('button', { name: 'Annuleer' }).click();

  const kaart = tel.locator(`[data-opdracht="${oid}"]`);
  // Afronden: één blad, één tik op de afloop verstuurt alles (stroomlijnen 10-12-2026).
  await kaart.getByRole('button', { name: 'Afronden' }).click();
  const form = tel.getByRole('region', { name: `Afronden Opstootje ${k}` });
  await form.getByLabel('Wat is er gebeurd').fill('Twee gasten duwden elkaar, allebei naar buiten begeleid.');
  await shot(tel, 'mobiel-afronden-afloop', true);
  await form.getByRole('button', { name: 'Gasten verwijderd, geen schade of verdere gevolgen' }).click();
  // Klaar: de taak verdwijnt van de telefoon, net als bij "niets aan de hand".
  await expect(kaart).toHaveCount(0);

  await page.goto(`/sak/meldkamer?project=${pid}&filter=alle&m=${mid}`);
  await expect(page.getByText(/Afgerond door Bas Shift .* \(medewerker\)/)).toBeVisible();
  await expect(page.getByText('Gasten verwijderd, geen schade of verdere gevolgen').first()).toBeVisible();
  await shot(page, 'meldkamer-afgerond-door-medewerker');
  await page.getByRole('button', { name: 'Heropenen' }).click();
  await page.getByLabel('Waarom heropenen').fill('Toch schade aan de deur');
  await page.getByRole('button', { name: 'Heropen' }).click();
  // Afsluiten bovenaan: het menu met de afloop, één klik sluit.
  await page.getByRole('button', { name: 'Afsluiten' }).click();
  await page.getByRole('group', { name: 'Hoe liep het af' }).getByRole('button', { name: 'Gasten verwijderd, met schade of letsel' }).click();
  await expect(page.getByText(/Opgelost door Sam Centralist/)).toBeVisible();

  // Boaz 10-12: terugzetten zonder reden, afsluiten zonder toelichting of afloop,
  // en daarna nog informatie toevoegen.
  await page.getByRole('button', { name: 'Heropenen' }).click();
  await page.getByRole('button', { name: 'Heropen' }).click();
  await page.getByRole('button', { name: 'Afsluiten' }).click();
  await page.getByRole('button', { name: 'Zonder afloop sluiten' }).click();
  await expect(page.getByText(/zonder toelichting/).first()).toBeVisible();
  await page.getByLabel('Hoe kwam dit binnen').selectOption('Telefoon');
  await page.getByLabel('Notitie').fill('Na afloop: eigenaar betaalt de deur');
  await page.getByRole('button', { name: 'Toevoegen' }).click();
  await expect(page.getByText(/eigenaar betaalt de deur/)).toBeVisible();
  await shot(page, 'meldkamer-afgesloten-zonder-toelichting');

  // ---- einde shift
  await tel.reload();
  await shift.getByRole('button', { name: 'Einde shift' }).click();
  await tel.getByRole('button', { name: 'Ja, einde shift' }).click();
  await expect(shift).toContainText('Shift voorbij');
  await shot(tel, 'mobiel-shift-voorbij');

  // ---- Beheer en rapport: wel de tijden. Klantrapport: niet.
  await page.goto(`/sak/beheer?project=${pid}&tab=diensten`);
  const sh = page.getByRole('region', { name: 'Shifts' });
  await expect(sh.locator(`[data-shift="Bas Shift ${k}"]`)).toBeVisible({ timeout: 15_000 });   // de testdatabase heeft honderden testpersonen
  await sh.locator(`[data-shift="Bas Shift ${k}"]`).scrollIntoViewIfNeeded();
  await shot(page, 'beheer-shifts');
  // Audit 19: urenoverzicht per persoon, alleen afgesloten shifts.
  const uren = page.getByRole('region', { name: 'Urenoverzicht' }).locator(`[data-uren="Bas Shift ${k}"]`);
  await expect(uren).toContainText('1 van 1 shift afgesloten');
  await uren.scrollIntoViewIfNeeded();
  await shot(page, 'beheer-uren');
  const r = await (await page.request.get(`/api/sak/rapport/${pid}`)).json();
  expect(r.personeel.find((p: { naam: string }) => p.naam === `Bas Shift ${k}`).shifts[0].einde).toBeTruthy();
  const kr = await (await page.request.get(`/api/sak/klantrapport/${pid}`)).text();
  expect(kr).not.toContain('Bas Shift');
  expect(kr.toLowerCase()).not.toContain('shift');
  expect(fouten).toEqual([]);
});

test('melder chat via de meldpagina, meldkamer antwoordt met een vaste tekst met knoppen', async ({ page, browser }) => {
  test.setTimeout(90_000);
  fouten.length = 0;
  bewaak(page);
  const k = randomUUID().slice(0, 4);
  await inloggen(page, maakAccount('Sam Centralist', 'centralist'), '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  const pid = await sineRegno(page);

  // De melder meldt (API, zoals de pagina het doet) en komt terug op de meldpagina.
  const mid = randomUUID();
  const j = await (await page.request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: mid, sub: 'Lastiggevallen', plaats: 'club', locatie: 'Dansvloer', wanneer: 'nu', tekst: `man blijft aanraken ${k}`, contact: { anon: true } } })).json();
  const tel = await telefoon(browser);
  await tel.goto('/minerva/sine-regno');
  await tel.evaluate(([s, n]) => localStorage.setItem('sak-gesprek:/minerva/sine-regno', JSON.stringify({ sleutel: s, nummer: n, tot: Date.now() + 3600_000 })), [j.gesprek, j.nummer]);
  await tel.reload();
  await tel.getByRole('button', { name: `Verder met je gesprek over melding ${j.nummer}` }).click();
  const chat = tel.getByRole('region', { name: 'Gesprek met de beveiliging' });
  await chat.getByLabel('Je bericht').fill(`Hij draagt een groene pet ${k}`);
  await chat.getByRole('button', { name: 'Stuur' }).click();
  await expect(chat).toContainText(`groene pet ${k}`);

  // Meldkamer: badge in de lijst, het gesprek in het detail, antwoorden met een knop.
  await page.goto(`/sak/meldkamer?project=${pid}&filter=alle`);
  await expect(page.locator(`[data-melding="${j.nummer}"] [data-ongelezen]`)).toBeVisible();
  await page.locator(`[data-melding="${j.nummer}"]`).click();
  await meldingTab(page, 'Gesprek');
  await expect(page.getByRole('tabpanel').getByText(`Hij draagt een groene pet ${k}`)).toBeVisible();
  await page.getByRole('group', { name: 'Vaste teksten' }).getByRole('button', { name: 'Ben je nu veilig?' }).click();
  await expect(page.locator('[data-richting="uit"]').last()).toContainText('Ben je nu veilig?');
  await expect(page.locator(`[data-melding="${j.nummer}"] [data-ongelezen]`)).toHaveCount(0);
  await shot(page, 'meldkamer-gesprek');

  await expect(chat.getByRole('button', { name: 'Nee, kom naar me toe' })).toBeVisible({ timeout: 10_000 });
  await shot(tel, 'meldpagina-chat', true);
  await chat.getByRole('button', { name: 'Nee, kom naar me toe' }).click();
  await expect(chat.getByRole('button', { name: 'Ja, ik ben veilig' })).toHaveCount(0);
  await expect(page.locator('[data-richting="in"]').last()).toContainText('Nee, kom naar me toe', { timeout: 10_000 });

  // Het gesprekkenpaneel; WhatsApp staat (hier) niet aan en dat staat er.
  await page.getByRole('button', { name: /Gesprekken/ }).click();
  const paneel = page.getByRole('complementary', { name: 'Gesprekken' });
  await expect(paneel).toContainText('WhatsApp is nog niet aangesloten');
  await shot(page, 'meldkamer-gesprekken');

  // Boaz 10-12: de meldkamer sluit af, de melder hoort het vanzelf (geen los antwoord).
  await page.goto(`/sak/meldkamer?project=${pid}&filter=alle&m=${mid}&tab=gesprek`);
  // Afsluiten is sinds de werkstroom (10-12) een menu bovenaan: één klik op de afloop sluit.
  await page.getByRole('button', { name: 'Afsluiten' }).click();
  await page.getByRole('group', { name: 'Hoe liep het af' }).getByRole('button').first().click();
  await expect(chat).toContainText(`Je melding ${j.nummer} is afgehandeld`, { timeout: 15_000 });
  await expect(page.locator('[data-automatisch="afgehandeld"]')).toContainText('Automatisch', { timeout: 15_000 });
  // Het hele verloop staat op de tab Verloop; de binnenkomst staat verder terug.
  await meldingTab(page, 'Verloop');
  await expect(page.getByText('Automatische update aan de melder')).toBeVisible();
  await expect(page.getByText(/Melding gedaan/).first()).toBeVisible();
  await expect(page.getByText(/Publiek · via website/)).toBeVisible();
  await shot(page, 'meldkamer-automatische-update');
  await shot(tel, 'meldpagina-afgehandeld', true);
  expect(fouten).toEqual([]);
});
