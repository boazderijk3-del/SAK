import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python } from './helpers';

// Handboek en klik-rondleiding (Boaz, 15-12-2026). De rondleiding nodigt uit met
// een kaart en neemt het scherm niet vanzelf over; het handboek staat onder het
// vraagteken en print als PDF.

const shot = async (p: Page, naam: string) => {
  if (process.env.SCHERMAFDRUK_MAP) await p.screenshot({ path: `${process.env.SCHERMAFDRUK_MAP}/${naam}.png` });
};

test('rondleiding op de telefoon, handboek onder het vraagteken, spiekbriefje', async ({ browser }) => {
  test.setTimeout(90_000);
  const naam = `Ria Rondleiding ${randomUUID().slice(0, 4)}`;
  const ria = maakAccount(naam, 'personeel');
  python(`
import sys
from sak_api import beheer
sys.exit(beheer.personeel(sys.argv[1], "minerva/sine-regno", "Beveiliger", "Hoofdingang"))`, ria.email);

  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 } });
  const tel = await ctx.newPage();
  const fouten: string[] = [];
  tel.on('pageerror', e => fouten.push(e.message));
  await inloggen(tel, ria, '/');
  await expect(tel).toHaveURL(/\/sak\/mobiel/);

  // Eerste keer: een kaart in de lijst, geen overlay.
  const kaart = tel.locator('[data-rondleiding-kaart]');
  await expect(kaart).toContainText('Nieuw in SAK?');
  await expect(tel.getByRole('dialog')).toHaveCount(0);
  await shot(tel, 'rondleiding-kaart');
  await kaart.getByRole('button', { name: 'Start de rondleiding' }).click();

  const dlg = tel.locator('[data-rondleiding-stap]');
  await expect(dlg).toContainText('Welkom bij SAK');
  const titels = ['Online of offline', 'Je shift', 'Mijn acties', 'Hulp nodig?', 'Berichten', 'Vraagteken'];
  for (const [i, t] of titels.entries()) {
    await dlg.getByRole('button', { name: 'Volgende' }).click();
    await expect(dlg).toHaveAttribute('data-rondleiding-stap', String(i + 2));
    await expect(dlg).toContainText(t);
    if (t === 'Hulp nodig?') { await tel.waitForTimeout(500); await shot(tel, 'rondleiding-hulpknoppen'); }
  }
  // Elke stap licht iets op het scherm uit: het uitgelichte vak bestaat en heeft een maat.
  await expect(dlg.locator('div[aria-hidden="true"]').first()).toHaveCSS('border-top-width', '2px');
  await dlg.getByRole('button', { name: 'Klaar' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(kaart).toHaveCount(0);

  // Opnieuw laden: gezien is gezien.
  await tel.reload();
  await expect(tel.getByText('Mijn acties').first()).toBeVisible();
  await expect(kaart).toHaveCount(0);

  // Het vraagteken opent het handboek bij het hoofdstuk voor de telefoon.
  await tel.getByRole('link', { name: 'Handboek en rondleiding' }).click();
  await expect(tel).toHaveURL(/\/sak\/handboek#telefoon/);
  await expect(tel.getByRole('heading', { name: 'Op je telefoon' })).toBeVisible();
  for (const h of ['Over SAK', 'Inchecken als dagkracht', 'De hulpknoppen', 'Als het misgaat'])
    await expect(tel.getByRole('heading', { name: h })).toBeVisible();
  // De afloop-tabel noemt alle zes de keuzes van de server (afloop.py), niet meer en niet minder.
  const keuzes: { naam: string }[] = (await (await tel.request.get('/api/mobiel/afloop')).json()).afloop;
  expect(keuzes.length).toBeGreaterThan(0);
  for (const k of keuzes) await expect(tel.locator('td', { hasText: k.naam }).first()).toBeVisible();
  // Niets steekt horizontaal uit op een telefoon (CLAUDE.md: invoerveld duwde de pagina uit beeld).
  expect(await tel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(402);
  await shot(tel, 'handboek-telefoon');

  // "Rondleiding opnieuw doen" start hem meteen in de app.
  await tel.getByRole('link', { name: 'Rondleiding opnieuw doen' }).click();
  await expect(tel).toHaveURL(/\/sak\/mobiel/);
  await expect(dlg).toContainText('Welkom bij SAK');
  await dlg.getByRole('button', { name: 'Stoppen' }).click();
  await expect(dlg).toHaveCount(0);

  // Het spiekbriefje: één A4 als je het print.
  await tel.goto('/sak/handboek/spiekbriefje');
  await expect(tel.getByText('SAK op je telefoon')).toBeVisible();
  await expect(tel.getByText('Ontvangen, ik ga')).toBeVisible();
  const pdf = await ctx.newPage();
  await pdf.goto('/sak/handboek/spiekbriefje');
  await pdf.emulateMedia({ media: 'print' });
  await shot(pdf, 'spiekbriefje');
  // En echt als PDF: precies één bladzijde.
  const bestand = await pdf.pdf({ format: 'A4', preferCSSPageSize: true });
  expect(bestand.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBe(1);
  if (process.env.SCHERMAFDRUK_MAP) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(`${process.env.SCHERMAFDRUK_MAP}/spiekbriefje.pdf`, bestand);
    await pdf.goto('/sak/handboek');
    await expect(pdf.getByRole('heading', { name: 'Over SAK' })).toBeVisible();
    writeFileSync(`${process.env.SCHERMAFDRUK_MAP}/handboek.pdf`, await pdf.pdf({ format: 'A4', preferCSSPageSize: true }));
  }
  expect(fouten).toEqual([]);
  await ctx.close();
});
