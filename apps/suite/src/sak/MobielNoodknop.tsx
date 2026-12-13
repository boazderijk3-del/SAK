// Bluetooth-noodknop koppelen en controleren (Boaz 13-12-2026; docs/noodknop.md).
// Alleen in de Android-app: daar luistert NoodknopDienst.java naar de knop, ook met
// het scherm uit. In Chrome staat hier niets.
//
// Standen (regel 2, storing is geen leegte):
//  niet gekoppeld   één rustige regel met "Koppelen" (het is een keuze, geen plicht)
//  luistert         groene regel: gehoord om …, batterij
//  let op           gouden regel: Bluetooth uit, rechten weg, knop lang niet gehoord, laatste druk mislukt
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { inDeApp, vraagApp } from './sensoren';

type Stand = {
  gekoppeld: boolean; adres: string | null; versleuteld: boolean; aan: boolean; draait: boolean; bluetoothAan: boolean;
  batterij: number; gehoord: number; laatst: string | null; proefTot: number;
  rechten: { bluetooth: boolean; locatie: boolean; meldingen: boolean; accu: boolean };
};
type Laatst = { knop: string; naam: string; tijd: number; stand: 'versturen' | 'verstuurd' | 'mislukt' | 'proef'; tekst: string };
type Gevonden = { adres?: string; versleuteld?: boolean; knop?: number; batterij?: number; fout?: string };

const GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57';
const STIL_MS = 40 * 60_000;
export const KNOPINDELING = ['Spoed', 'Assistentie', 'Hulp', 'EHBO'];
const knop: CSSProperties = { minHeight: 44, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 14 };
const hoofdknop: CSSProperties = { ...knop, border: 0, background: GOUD, color: '#0a0c0e', fontWeight: 700, fontSize: 15 };
const klok = (ms: number) => new Date(ms).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
const FOUT: Record<string, string> = {
  'geen-rechten': 'SAK mag nog geen Bluetooth of locatie gebruiken. Geef eerst toestemming.',
  'bluetooth-uit': 'Bluetooth staat uit. Zet hem aan en probeer opnieuw.',
  'niets-gevonden': 'Geen knop gehoord. Houd hem bij de telefoon en druk één keer kort op een knop.',
  'sleutel-nodig': 'Deze knop is versleuteld. Vul de sleutel uit de Shelly-app in en zoek opnieuw.',
  'sleutel-fout': 'De sleutel klopt niet bij deze knop.',
  ongeldig: 'Dat adres of die sleutel klopt niet (de sleutel is 32 tekens, 0-9 en a-f).',
};

function lees(d: Record<string, unknown> | null): Stand | null {
  return d && typeof d.gekoppeld === 'boolean' ? d as unknown as Stand : null;
}

/** Wat er mis is, in woorden; null als alles goed is. */
export function letOp(s: Stand, nu = Date.now()): string | null {
  const r = s.rechten;
  if (!r.bluetooth || !r.locatie) return 'SAK mag geen Bluetooth of locatie meer gebruiken: de noodknop werkt niet.';
  if (!s.bluetoothAan) return 'Bluetooth staat uit: de noodknop werkt niet.';
  if (!s.aan) return 'De noodknop staat uit.';
  if (!s.draait) return 'De noodknop luistert niet. Open SAK opnieuw.';
  const l = s.laatst ? JSON.parse(s.laatst) as Laatst : null;
  if (l?.stand === 'mislukt') return `${l.tekst} (${klok(l.tijd)}). Gebruik je portofoon.`;
  if (!s.gehoord) return 'Nog niets van de knop gehoord: doe een proef.';
  if (nu - s.gehoord > STIL_MS) return `Knop niet gehoord sinds ${klok(s.gehoord)}: batterij leeg of te ver weg?`;
  return null;
}

export function NoodknopKaart({ volledig }: { volledig: boolean }) {
  const app = inDeApp();
  const [stand, setStand] = useState<Stand | null>(null);
  const [open, setOpen] = useState(false);
  const [sleutel, setSleutel] = useState('');
  const [zoekt, setZoekt] = useState(false);
  const [gevonden, setGevonden] = useState<Gevonden | null>(null);
  const [melding, setMelding] = useState<string | null>(null);

  const laad = useCallback(async () => { const s = lees(await vraagApp('noodknop-stand')); if (s) setStand(s); }, []);
  useEffect(() => {
    if (!app) return;
    void laad();
    const t = window.setInterval(laad, open ? 3000 : 30_000);
    return () => window.clearInterval(t);
  }, [app, open, laad]);

  if (!app || !stand) return null;   // Chrome, of een oude app die de vraag niet kent
  const doe = async (vraag: string, extra: Record<string, unknown> = {}, wacht = 5000) => {
    const d = await vraagApp(vraag, extra, wacht);
    const s = lees(d);
    if (s) setStand(s);
    else if (d && typeof d.fout === 'string') setMelding(FOUT[d.fout] ?? d.fout);
    return s;
  };
  const zoek = async () => {
    setZoekt(true); setGevonden(null); setMelding(null);
    const d = await vraagApp<Gevonden>('noodknop-zoek', { sleutel: sleutel.trim() }, 35_000);
    setZoekt(false);
    if (!d) { setMelding('De app gaf geen antwoord.'); return; }
    if (d.fout) setMelding(FOUT[d.fout] ?? d.fout);
    if (d.adres) setGevonden(d);
  };
  const koppel = async () => {
    if (!gevonden?.adres) return;
    const s = await doe('noodknop-koppel', { adres: gevonden.adres, sleutel: sleutel.trim() });
    if (s) { setGevonden(null); setMelding('Gekoppeld. Doe nu een proef: druk op elke knop.'); }
  };

  const fout = stand.gekoppeld ? letOp(stand) : null;
  const laatst = stand.laatst ? JSON.parse(stand.laatst) as Laatst : null;
  const proef = stand.proefTot > Date.now();

  // ---- kort: één regel
  if (!open) {
    if (!stand.gekoppeld) return volledig ? (
      <div data-noodknop="los" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#8a949e' }}>
        <span style={{ flex: 1 }}>Bluetooth-noodknop: niet gekoppeld</span>
        <button onClick={() => setOpen(true)} style={{ ...knop, minHeight: 36 }}>Koppelen</button>
      </div>
    ) : null;
    if (!fout && !volledig) return null;
    return (
      <div role={fout ? 'alert' : undefined} data-noodknop={fout ? 'let-op' : 'aan'}
        style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: fout ? GOUD : GROEN, flexWrap: 'wrap',
          ...(fout ? { border: `1px solid ${GOUD}`, background: 'rgba(242,179,61,.08)', padding: '8px 8px 8px 12px' } : {}) }}>
        <span style={{ flex: '1 1 180px', lineHeight: 1.35 }}>
          {fout ?? `● Noodknop luistert · gehoord ${klok(stand.gehoord)}${stand.batterij >= 0 ? ` · batterij ${stand.batterij}%` : ''}`}
        </span>
        <button onClick={() => setOpen(true)} style={{ ...knop, minHeight: 36 }}>Noodknop</button>
      </div>
    );
  }

  // ---- open: koppelen of controleren
  const r = stand.rechten;
  return (
    <section role="region" aria-label="Bluetooth-noodknop" data-noodknop="open" className="sak-kaart"
      style={{ border: '1px solid #2c343c', background: '#12161a', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <b style={{ flex: 1, fontSize: 16 }}>Bluetooth-noodknop</b>
        <button onClick={() => { setOpen(false); setMelding(null); setGevonden(null); }} style={{ ...knop, minHeight: 36 }}>Sluiten</button>
      </div>
      <div style={{ fontSize: 13, color: '#c3cad1', lineHeight: 1.4 }}>
        Van boven naar beneden: {KNOPINDELING.map((k, i) => `${i + 1} ${k}`).join(' · ')}. Eén keer kort drukken is genoeg.
        Je telefoon trilt kort als hij de knop hoort, en lang twee keer als de meldkamer hem heeft. Trilt hij drie keer lang: niet gelukt, gebruik je portofoon.
      </div>

      {(!r.bluetooth || !r.locatie || !r.meldingen) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', color: GOUD, fontSize: 14 }}>
          <span style={{ flex: '1 1 180px' }}>SAK heeft toestemming nodig voor Bluetooth, locatie en meldingen.</span>
          <button style={hoofdknop} onClick={() => doe('noodknop-rechten', {}, 120_000)}>Toestemming geven</button>
        </div>
      )}

      {!stand.gekoppeld ? <>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: '#c3cad1' }}>
          Sleutel (alleen als je de knop in de Shelly-app hebt versleuteld)
          <input value={sleutel} maxLength={32} spellCheck={false} autoCapitalize="off" placeholder="32 tekens, 0-9 en a-f"
            onChange={e => { const v = e.target.value.replace(/[^0-9a-fA-F]/g, ''); e.target.value = v; setSleutel(v); }}
            style={{ width: '100%', minWidth: 0, minHeight: 44, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '0 10px', font: "500 14px 'JetBrains Mono',monospace" }} />
        </label>
        {!gevonden && (
          <button style={hoofdknop} disabled={zoekt || !r.bluetooth || !r.locatie} onClick={zoek}>
            {zoekt ? 'Druk nu één keer op een knop…' : 'Zoek mijn knop'}
          </button>
        )}
        {gevonden?.adres && !gevonden.fout && (
          <div data-gevonden style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 14 }}>
            <span style={{ flex: '1 1 180px' }}>
              Gevonden: <code>{gevonden.adres}</code>, knop {gevonden.knop} gehoord{gevonden.versleuteld ? ', versleuteld' : ', niet versleuteld'}
              {gevonden.batterij != null && gevonden.batterij >= 0 ? `, batterij ${gevonden.batterij}%` : ''}.
            </span>
            <button style={hoofdknop} onClick={koppel}>Koppelen</button>
          </div>
        )}
      </> : <>
        <div data-noodknop-stand style={{ fontSize: 14, color: fout ? GOUD : GROEN, lineHeight: 1.4 }}>
          {fout ?? `Luistert · gehoord ${klok(stand.gehoord)}${stand.batterij >= 0 ? ` · batterij ${stand.batterij}%` : ''}`}
          <div style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>
            {stand.adres} · {stand.versleuteld ? 'versleuteld' : 'niet versleuteld'}
          </div>
        </div>
        {laatst && (
          <div data-laatst style={{ fontSize: 14, color: laatst.stand === 'mislukt' ? ROOD : laatst.stand === 'versturen' ? GOUD : '#e6e9ec' }}>
            Laatste druk {klok(laatst.tijd)}: {laatst.tekst}
          </div>
        )}
        {!stand.versleuteld && (
          <div style={{ fontSize: 13, color: GOUD }}>
            Niet versleuteld: iemand in de buurt kan een druk nadoen. Versleutel de knop in de Shelly-app en koppel opnieuw met de sleutel.
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={proef ? knop : hoofdknop} onClick={() => doe('noodknop-proef', { seconden: proef ? 0 : 60 })}>
            {proef ? 'Proef stoppen' : 'Proef (1 minuut, verstuurt niets)'}
          </button>
          <button style={knop} onClick={() => doe(stand.aan ? 'noodknop-uit' : 'noodknop-aan')}>{stand.aan ? 'Uitzetten' : 'Aanzetten'}</button>
          {!r.accu && <button style={knop} onClick={() => doe('noodknop-accu')}>Accubesparing uit voor SAK</button>}
          <button style={{ ...knop, color: ROOD }} onClick={() => doe('noodknop-ontkoppel')}>Ontkoppelen</button>
        </div>
        {proef && <div role="status" style={{ fontSize: 13, color: '#c3cad1' }}>Proef loopt: druk op elke knop. De meldkamer krijgt niets.</div>}
      </>}
      {melding && <div role="status" style={{ fontSize: 14, color: '#e6e9ec' }}>{melding}</div>}
    </section>
  );
}
