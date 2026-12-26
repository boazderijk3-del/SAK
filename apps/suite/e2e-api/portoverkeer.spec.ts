import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { inloggen, maakAccount, python, sineRegno, totp, mkMenu } from './helpers';

// Portoverkeer (Boaz, 18-12-2026): een kastje stuurt een uitzending, SAK schrijft
// hem uit met de herkenner van de Systeempagina, de meldkamer ziet hem live in
// goud, speelt hem af en leest hem na. Een nep-spraakserver op localhost in de
// OpenAI-vorm; er gaat niets naar buiten.

let nep: Server;
let adres = '';
const gekregen: string[] = [];
test.beforeAll(async () => {
  nep = createServer((req, res) => {
    const delen: Buffer[] = [];
    req.on('data', d => delen.push(d));
    req.on('end', () => {
      gekregen.push(Buffer.concat(delen).toString('latin1'));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ text: gekregen.length === 1 ? '' : 'Unit 3 voor meldkamer, ruzie bij de garderobe, kom maar.' }));
    });
  });
  await new Promise<void>(r => nep.listen(0, '127.0.0.1', () => r()));
  const a = nep.address();
  adres = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/v1`;
});
test.afterAll(() => { nep.close(); python(`from sak_api.db import pool\nwith pool().connection() as c: c.execute("delete from sak.sleutel")`); });

function wav(seconden: number): Buffer {
  const n = 16000 * seconden, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 440 * i / 16000)), 44 + i * 2);
  return b;
}

test('portoverkeer · herkenner kiezen, kastje aansluiten, live uitgeschreven, afspelen en nalezen', async ({ page }) => {
  test.setTimeout(90_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const b = maakAccount('Boaz Beheer', 'beheerder');

  // 1. Systeem: spraakherkenner "eigen" op de nep-server, en testen.
  await inloggen(page, b, '/sak/systeem');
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
  await vul('SPRAAK_AANBIEDER', 'Spraakherkenner', 'eigen', true);
  await vul('SPRAAK_ADRES', 'Adres eigen spraakserver', adres);
  const spraak = page.locator('[data-dienst="spraak"]');
  await spraak.getByRole('button', { name: 'Test de verbinding' }).click();
  await expect(spraak.locator('[data-test="ok"]')).toContainText('De spraakherkenner antwoordt (eigen/whisper-1), en hoorde stilte.');

  // 2. Portoverkeer via de meldkamer; opnemen aan en een kastje.
  const sr = await sineRegno(page);
  await page.goto(`/sak/meldkamer?project=${sr}`);
  await mkMenu(page, 'Live');
  await page.locator('[data-link-porto]').click();
  await expect(page).toHaveURL(new RegExp(`/sak/portoverkeer\\?project=${sr}`));
  await expect(page.getByText('Uitgeschreven door eigen/whisper-1')).toBeVisible();
  // Opnemen en kastjes staan sinds 25-12-2026 op Bediening, niet meer naast het log.
  await expect(page.getByRole('region', { name: 'Opnemen' })).toHaveCount(0);
  await page.locator('[data-link-bediening]').click();
  await expect(page).toHaveURL(new RegExp(`/sak/bediening\\?project=${sr}&deel=porto&van=porto`));
  await expect(page.getByRole('heading', { name: /^Portolog/ })).toBeVisible();
  await expect(page.getByText('Uitgeschreven door eigen/whisper-1')).toBeVisible();
  const opnemen = page.getByRole('region', { name: 'Opnemen' }).getByRole('checkbox');
  await expect(opnemen).toBeEnabled();
  if (!(await opnemen.isChecked())) await opnemen.check();
  await expect(opnemen).toBeChecked();
  await expect(page.getByText('Aan: uitzendingen worden bewaard en uitgeschreven')).toBeVisible();
  // Wat er aan audio in de database staat, met de grens: een gemeten getal, geen schatting.
  await expect(page.locator('[data-opslag]')).toHaveText(/^Audio in opslag: [\d,]+ MB van 250 MB/);

  const naam = 'Kanaal ' + randomUUID().slice(0, 4);
  await page.getByLabel('Naam nieuw kastje').fill(naam);
  await page.getByRole('button', { name: 'Kastje toevoegen' }).click();
  const sleutel = (await page.locator('[data-sleutel] code').textContent())!.trim();
  expect(sleutel).toMatch(/^porto_/);
  await page.getByRole('button', { name: 'Ik heb hem opgeslagen' }).click();
  await expect(page.locator('[data-sleutel]')).toHaveCount(0);
  // Nog nooit verbonden: dat is een storing, geen rustig kanaal.
  await expect(page.locator(`[data-kastje="${naam}"]`)).toContainText('Nog nooit verbonden');
  await expect(page.getByRole('alert').filter({ hasText: naam })).toContainText('geen teken van leven');

  // 3. Het kastje meldt zich en stuurt een uitzending (zoals tools/porto-kastje dat doet).
  const kop = { Authorization: `Bearer ${sleutel}` };
  expect((await page.request.post('/api/porto/hartslag', { headers: kop, data: { wachtrij: 0, niveau: 0.31, versie: '1', bron: 'e2e' } })).status()).toBe(200);
  const id = randomUUID();
  const r = await page.request.post('/api/porto/uitzending', {
    headers: { ...kop, 'Content-Type': 'audio/wav', 'X-Id': id, 'X-Begin': new Date(Date.now() - 4000).toISOString(), 'X-Duur': '2000', 'X-Kanaal': '1' },
    data: wav(2),
  });
  expect(r.status()).toBe(200);
  await expect(page.getByRole('alert').filter({ hasText: naam })).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator(`[data-kastje="${naam}"]`)).toContainText('Verbonden · geluid 31%', { timeout: 10_000 });
  // Terug naar het log, waar de uitzending binnenkomt.
  await page.getByRole('link', { name: 'Terug naar Portoverkeer' }).click();
  await expect(page).toHaveURL(new RegExp(`/sak/portoverkeer\\?project=${sr}`));
  await expect(page.locator('[data-porto-stand]')).toHaveText(/^Opnemen staat aan/);

  // 4. Live in de log: goud, met de herkende roepnaam (als die in dit evenement bestaat).
  const regel = page.locator(`[data-uitzending="${id}"]`);
  await expect(regel).toHaveAttribute('data-stand', 'klaar', { timeout: 15_000 });
  await expect(regel).toContainText('Unit 3 voor meldkamer, ruzie bij de garderobe');
  await expect(regel).toContainText('Voorstel, nog niet nagelezen');
  await expect(regel).toContainText(naam);
  expect(gekregen.at(-1)).toContain('name="language"\r\n\r\nnl');

  // 5. Afspelen: de opname zelf.
  await regel.getByRole('button', { name: /^Afspelen/ }).click();
  await expect.poll(() => regel.locator('audio').evaluate((a: HTMLAudioElement) => a.duration), { timeout: 10_000 }).toBeGreaterThan(1.5);
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/portoverkeer.png' });

  // 6. Nalezen: niet meer goud, wie het deed staat erbij.
  await regel.getByRole('button', { name: 'Nalezen' }).click();
  await regel.getByLabel('Tekst nalezen').fill('Unit 3 voor meldkamer: ruzie bij de garderobe.');
  await regel.getByRole('button', { name: 'Opslaan als nagelezen' }).click();
  await expect(regel).toHaveAttribute('data-nagelezen', 'true');
  await expect(regel).toContainText('Nagelezen door Boaz Beheer');
  await expect(regel).not.toContainText('Voorstel, nog niet nagelezen');

  // 7. Intrekken (op Bediening): SAK weigert het kastje daarna.
  await page.locator('[data-link-bediening]').click();
  const kastje = page.locator(`[data-kastje="${naam}"]`);
  await kastje.getByRole('button', { name: 'Intrekken…' }).click();
  await kastje.getByRole('button', { name: 'Intrekken', exact: true }).click();
  await expect(kastje).toContainText('Ingetrokken');
  expect((await page.request.post('/api/porto/hartslag', { headers: kop, data: {} })).status()).toBe(401);
  expect(fouten).toEqual([]);
});

test('portoverkeer · de AI stelt een melding voor uit de portolog, de centralist maakt hem', async ({ page }) => {
  test.setTimeout(60_000);
  const fouten: string[] = [];
  page.on('pageerror', e => fouten.push(e.message));
  const naam = `Portofeest ${Date.now()}`;
  const pid = python(`
import sys, uuid, json
from sak_api.db import pool
oid, pid, kid = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
with pool().connection() as c:
    c.execute("insert into ssot.opdrachtgever (id, naam, slug, bron) values (%s, 'Portoclub', %s, 'beheer')", (oid, 'po-' + oid.hex[:8]))
    c.execute("insert into ssot.project (id, opdrachtgever_id, slug, naam) values (%s, %s, %s, %s)", (pid, oid, 'p-' + pid.hex[:8], sys.argv[1]))
    c.execute("insert into sak.ai_project (project_id, voorstellen, gewijzigd) values (%s, true, now() - interval '5 minutes')", (pid,))
    c.execute("insert into sak.porto_project (project_id, aan) values (%s, true)", (pid,))
    c.execute("insert into sak.porto_kastje (id, project_id, naam, sleutel_hash) values (%s, %s, 'Kanaal 1', %s)", (kid, pid, uuid.uuid4().hex))
    for i, t in enumerate(["Unit 3 voor meldkamer.", "Iemand onwel bij de garderobe, ligt op de grond, kom maar."]):
        c.execute("insert into sak.porto_uitzending (id, project_id, kastje_id, kanaal, begin_op, duur_ms, ontvangen_op, mime, audio, tekst, tekst_stand, roepnamen)"
                  " values (%s, %s, %s, '1', now() - make_interval(secs => %s), 2000, now() - make_interval(secs => %s), 'audio/wav', 'RIFF', %s, 'klaar', %s)",
                  (uuid.uuid4(), pid, kid, 30 - 10 * i, 28 - 10 * i, t, json.dumps([{"roepnaam": "Unit 3", "gebruikerId": str(uuid.uuid4())}] if i == 0 else [])))
print(pid)`, naam);

  // Het voorstel (hier met een nep-model; live het model van de Systeempagina).
  python(`
import sys
from sak_api import ai_voorstel, taalmodel as tm
from sak_api.db import pool
class Nep:
    naam = "claude-haiku-5-5"
    def vraag(self, s, i, schema):
        return tm.Antwoord({"indeling": "melding", "soort": "p-Onwel", "plek": "onbekend", "plek_detail": "garderobe", "prioriteit": "P1",
            "samenvatting": "Iemand onwel bij de garderobe", "ontbreekt": [], "vervolgvraag": "", "dubbel": "geen", "dubbel_reden": "",
            "citaten": {"soort": "onwel", "plek": "garderobe", "prioriteit": "ligt op de grond"}}, seconden=0.9)
# De lus van de server kan hem al gepakt hebben met het (hier niet ingestelde) echte model: dan opnieuw.
for _ in range(5):
    with pool().connection() as c:
        c.execute("delete from sak.ai_voorstel where project_id = %s and stand <> 'klaar'", (sys.argv[1],))
        r = c.execute("select project_id, max(begin_op) as tot from sak.porto_uitzending where project_id = %s group by project_id", (sys.argv[1],)).fetchone()
    if ai_voorstel.maak_voorstel_porto(r, maker=lambda: Nep()) == "klaar":
        break`, pid);

  await inloggen(page, maakAccount('Cees Centralist', 'centralist'), `/sak/meldkamer?project=${pid}`);
  const kaart = page.locator('[data-ai-bron="porto"]');
  await expect(kaart).toContainText('Portofoon · Unit 3', { timeout: 15_000 });
  await expect(kaart.locator('[data-ai-portolog]')).toContainText('Iemand onwel bij de garderobe, ligt op de grond');
  await expect(kaart.getByRole('link', { name: 'Luister terug' })).toHaveAttribute('href', `/sak/portoverkeer?project=${pid}`);
  await expect(kaart.getByRole('button', { name: 'Valse melding' })).toHaveCount(0);
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/portolog-voorstel.png' });
  await kaart.getByRole('button', { name: 'Maak melding' }).click();
  await expect(page.getByText(/Uit de portolog: 2 uitzending\(en\)/)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-ai-bron="porto"]')).toHaveCount(0);
  if (process.env.SCHERMAFDRUK_MAP) await page.screenshot({ path: process.env.SCHERMAFDRUK_MAP + '/portolog-melding.png' });
  expect(fouten).toEqual([]);
});
