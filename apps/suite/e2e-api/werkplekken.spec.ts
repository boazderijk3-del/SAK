import { test, expect, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, eigenAfzender, sineRegno } from './helpers';

// Werkplekken naast beveiliging (Boaz, 13-12-2026): schoonmaak krijgt taken en
// berichten, voegt gevonden voorwerpen toe, maar ziet geen deurlijst en niet
// aan wie iets is meegegeven. De meldkamer zet per werkplek uit en stuurt een
// bericht aan een hele werkplek.

function inProject(email: string, rol: string, post: string) {
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", sys.argv[2], sys.argv[3]))`, email, rol, post);
}

const fouten: string[] = [];
const bewaak = (p: Page) => p.on('pageerror', e => fouten.push(e.message));
const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};

async function toestel(browser: Browser, a: { email: string; geheim: string }) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const p = await ctx.newPage();
  bewaak(p);
  await inloggen(p, a, '/');
  await expect(p).toHaveURL(/\/sak\/mobiel/);
  return p;
}

test('werkplekken · schoonmaak krijgt een taak en een bericht, voegt een voorwerp toe, geen deurlijst', async ({ page, browser, request }) => {
  test.setTimeout(90_000);
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.personeel set actief = false")`);
  const mk = maakAccount('Sam Centralist', 'beheerder');
  const jan = maakAccount('Jan Beveiliger', 'personeel'); inProject(jan.email, 'Beveiliger', 'Hoofdingang');
  const kim = maakAccount('Kim de Wit', 'personeel'); inProject(kim.email, 'Schoonmaak', 'Toiletten');
  const piet = maakAccount('Piet Stroom', 'personeel'); inProject(piet.email, 'Stroom', 'Achterkant');

  const kenmerk = 'e2e ' + randomUUID().slice(0, 6);
  const r = await request.post('/api/publiek/minerva/sine-regno/melding', { headers: eigenAfzender(), data: {
    id: randomUUID(), sub: 'Onwel', plaats: 'club', locatie: 'Toiletten boven', tekst: `braaksel ${kenmerk}`, contact: { anon: true } } });
  expect(r.ok(), await r.text()).toBe(true);

  // Telefoon van Kim: taken en berichten, geen tabblad Deur, wel een voorwerp melden, geen lijst.
  const tel = await toestel(browser, kim);
  const tabs = tel.getByRole('navigation', { name: 'Tabbladen' });
  await expect(tabs.getByRole('button', { name: /Taken/ })).toBeVisible();
  await expect(tabs.getByRole('button', { name: /Berichten/ })).toBeVisible();
  await expect(tabs.getByRole('button', { name: /Deur/ })).toHaveCount(0);
  await expect(tel.getByRole('button', { name: 'Gevonden voorwerp melden' })).toBeVisible();
  await expect(tel.getByRole('button', { name: /Gevonden voorwerpen/ })).toHaveCount(0);

  await tel.getByRole('button', { name: 'Gevonden voorwerp melden' }).click();
  const form = tel.getByRole('form', { name: 'Gevonden voorwerp' });
  await form.getByRole('button', { name: 'Sleutels', exact: true }).click();
  await form.getByLabel('Omschrijving').fill(`bos met rode hanger ${kenmerk}`);
  await shot(tel, 'schoonmaak-gevonden');
  await form.getByRole('button', { name: 'Opslaan' }).click();
  await expect(tel.getByRole('status').filter({ hasText: /Gevonden voorwerp G-\d{4} staat in het register/ })).toBeVisible();

  // Jan (beveiliging) heeft de deur wel.
  const janTel = await toestel(browser, jan);
  await expect(janTel.getByRole('navigation', { name: 'Tabbladen' }).getByRole('button', { name: /Deur/ })).toBeVisible();

  // Meldkamer: Kim staat in een eigen rij Schoonmaak, en krijgt de taak.
  bewaak(page);
  await inloggen(page, mk, '/sak/meldkamer');
  await expect(page).toHaveURL(/\/sak\/meldkamer/);
  await page.goto(`/sak/meldkamer?project=${await sineRegno(page)}`);
  await page.getByRole('button', { name: new RegExp(kenmerk) }).first().click();
  const uitzet = page.locator('[data-uitzetten]');
  await expect(uitzet.locator('[data-werkplek="Schoonmaak"]')).toContainText('Kim de Wit');
  await expect(uitzet.locator('[data-werkplek="Stroom"]')).toContainText('Piet Stroom');
  await expect(uitzet.locator('[data-werkplek="Beveiliging"]')).toContainText('Jan Beveiliger');
  await shot(page, 'meldkamer-uitzetten-werkplekken');
  await uitzet.getByRole('textbox', { name: 'Opdracht' }).fill('Braaksel opruimen');
  await uitzet.locator('[data-werkplek="Schoonmaak"]').getByRole('button', { name: /^Kim de Wit/ }).click();
  await uitzet.getByRole('button', { name: 'Uitzetten', exact: true }).click();
  const dialoog = tel.getByRole('alertdialog', { name: 'Nieuwe opdracht' });
  await expect(dialoog).toBeVisible({ timeout: 8000 });
  await expect(dialoog.getByText('Braaksel opruimen')).toBeVisible();
  await dialoog.getByRole('button', { name: 'Ontvangen, ik ga' }).click();

  // Bericht aan alle schoonmaak: Kim krijgt het, Jan en Piet niet.
  await page.getByRole('button', { name: 'Berichten' }).click();
  const paneel = page.getByRole('region', { name: 'Berichten', exact: true });
  await paneel.getByLabel('Aan').selectOption({ label: 'Schoonmaak · 1' });
  await paneel.getByLabel('Bericht', { exact: true }).fill(`Toiletten boven extra rondje ${kenmerk}`);
  await paneel.getByRole('button', { name: 'Verstuur' }).click();
  await expect(paneel).toContainText(`Toiletten boven extra rondje ${kenmerk}`);
  await expect(paneel).toContainText('→ Schoonmaak');
  await shot(page, 'meldkamer-bericht-werkplek');
  await expect(tel.locator('[data-nieuwbericht]')).toContainText(`Toiletten boven extra rondje ${kenmerk}`, { timeout: 8000 });

  await janTel.reload();
  await janTel.getByRole('navigation', { name: 'Tabbladen' }).getByRole('button', { name: /Berichten/ }).click();
  await expect(janTel.getByText(`Toiletten boven extra rondje ${kenmerk}`)).toHaveCount(0);

  await shot(tel, 'schoonmaak-taken');
  expect(fouten).toEqual([]);
});

test('extern · politie ziet de noodknop als P2000, zonder naam, en geeft aan dat hij gaat', async ({ browser }) => {
  test.setTimeout(60_000);
  python(`from sak_api.db import pool
with pool().connection() as c: c.execute("update sak.personeel set actief = false")`);
  const k = randomUUID().slice(0, 4);
  const bas = maakAccount(`Bas Beveiliger ${k}`, 'personeel'); inProject(bas.email, 'Beveiliger', 'Kade Noord');
  const agent = maakAccount(`Agent Bakker ${k}`, 'personeel'); inProject(agent.email, 'Politie', '');

  const pol = await toestel(browser, agent);
  const tabs = pol.getByRole('navigation', { name: 'Tabbladen' });
  await expect(tabs.getByRole('button', { name: /Deur/ })).toHaveCount(0);
  await expect(pol.getByRole('button', { name: 'Gevonden voorwerp melden' })).toHaveCount(0);
  const lijst = pol.getByRole('region', { name: 'Noodknoppen' });
  await expect(lijst).toBeVisible();

  // Bas drukt op rood.
  const tel = await toestel(browser, bas);
  await tel.locator('[data-knop="rood"]').click();
  await tel.getByRole('dialog', { name: 'Spoed' }).getByRole('button', { name: 'Versturen' }).click();

  const alarm = lijst.locator('[data-alarm="open"]').filter({ hasText: 'Kade Noord' }).first();
  await expect(alarm).toBeVisible({ timeout: 20_000 });
  await expect(lijst).not.toContainText(`Bas Beveiliger ${k}`);
  await shot(pol, 'extern-alarm');
  await alarm.getByRole('button', { name: 'Ik ga erheen' }).click();
  await expect(pol.getByText(`Agent Bakker ${k} gaat erheen`)).toBeVisible({ timeout: 8000 });
  await expect(alarm).toContainText('Je gaat erheen');
  await shot(pol, 'extern-ik-ga');
  expect(fouten).toEqual([]);
});
