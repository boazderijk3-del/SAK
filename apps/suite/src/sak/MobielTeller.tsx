// Teller aan de deur (Boaz, 09-12-2026): de telefoon als klikker, en de stand
// gaat vanzelf naar het dashboard. "Op één account zowel in als uit, én kunnen
// splitsen: één iemand telt in en één iemand uit."
//
// - Modus: in en uit / alleen in / alleen uit. Splitsen = twee telefoons, elk
//   een eigen teller ("Hoofdingang (in)" en "Hoofdingang (uit)").
// - Elke tik telt meteen op het scherm; 8 s na de laatste tik gaat de stand via
//   de wachtrij naar de server (dus ook zonder bereik, en nooit dubbel geteld:
//   we sturen totalen, geen tikken).
// - Terug (−) kan alleen tot wat al is doorgegeven: een teller telt op. Klopt
//   het echt niet, dan corrigeert de meldkamer.
// - Stand bewaard op het toestel, zodat herladen of een lege accu niets kost.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Verstuur } from './MobielExtra';

type Modus = 'beide' | 'in' | 'uit';
type Stand = { modus: Modus; post: string; in: number; uit: number; gestuurdIn: number; gestuurdUit: number; gestuurdOm: string | null };
type Telling = { tijd: string; in: number; uit: number; binnen: number; ingangen?: { ingang: string; in: number; uit: number; tijd: string }[] };

const SLEUTEL = 'sak-teller-v1';
const WACHT_MS = 8000;
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.14em', textTransform: 'uppercase', color: '#8a949e' };
const ms = (n: string, s: number) => <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1 }}>{n}</span>;
const GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57';

export const tellerNaam = (post: string, modus: Modus) => `${post || 'Deur'}${modus === 'in' ? ' (in)' : modus === 'uit' ? ' (uit)' : ''}`;

function lees(post: string): Stand {
  try {
    const s = JSON.parse(localStorage.getItem(SLEUTEL) || 'null') as Stand | null;
    if (s && typeof s.in === 'number') return s;
  } catch { /* leeg */ }
  return { modus: 'beide', post, in: 0, uit: 0, gestuurdIn: 0, gestuurdUit: 0, gestuurdOm: null };
}

export function Teller({ positie, verstuur }: { positie: string; verstuur: Verstuur }) {
  const [s, setS] = useState<Stand>(() => lees(positie));
  const [totaal, setTotaal] = useState<Telling | null | undefined>(undefined);   // undefined = laden
  const [fout, setFout] = useState<string | null>(null);
  const [wacht, setWacht] = useState(false);
  const klok = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ref = useRef(s);
  const zet = (n: Stand) => { ref.current = n; localStorage.setItem(SLEUTEL, JSON.stringify(n)); setS(n); };
  const naam = tellerNaam(s.post, s.modus);

  // Bij openen: de stand van de server. Staat deze teller daar hoger (andere
  // telefoon, of het toestel is gewist), dan gaan we daarvan verder.
  const haal = useCallback(async () => {
    try {
      const r = await fetch('/api/mobiel/telling', { credentials: 'same-origin' });
      if (!r.ok) throw new Error();
      const d = await r.json() as { telling: Telling | null };
      setTotaal(d.telling);
      const mijn = d.telling?.ingangen?.find(x => x.ingang === tellerNaam(ref.current.post, ref.current.modus));
      if (mijn && (mijn.in > ref.current.gestuurdIn || mijn.uit > ref.current.gestuurdUit)) {
        const c = ref.current;
        zet({ ...c, in: Math.max(c.in, mijn.in), uit: Math.max(c.uit, mijn.uit), gestuurdIn: mijn.in, gestuurdUit: mijn.uit, gestuurdOm: mijn.tijd });
      }
    } catch { setTotaal(t => t === undefined ? null : t); setFout('De stand van de server kon niet worden opgehaald. Tellen kan gewoon door.'); }
  }, []);
  useEffect(() => { haal(); }, [haal]);

  const stuur = useCallback(async () => {
    if (klok.current) { clearTimeout(klok.current); klok.current = null; }
    const c = ref.current;
    if (c.in === c.gestuurdIn && c.uit === c.gestuurdUit) return;
    const body = { teller: tellerNaam(c.post, c.modus), totaalIn: c.modus === 'uit' ? 0 : c.in, totaalUit: c.modus === 'in' ? 0 : c.uit };
    try {
      const u = await verstuur<{ telling: Telling }>('/api/mobiel/telling', body, `Telling ${body.teller}`);
      const nu = ref.current;
      zet({ ...nu, gestuurdIn: body.totaalIn, gestuurdUit: body.totaalUit, gestuurdOm: u.klaar ? new Date().toISOString() : nu.gestuurdOm });
      setWacht(!u.klaar);
      if (u.klaar && u.data) { setTotaal(u.data.telling); setFout(null); }
    } catch (e) { setFout((e as Error).message); }
  }, [verstuur]);
  useEffect(() => () => { if (klok.current) clearTimeout(klok.current); }, []);

  function tik(wat: 'in' | 'uit', d: 1 | -1) {
    const c = ref.current;
    const min = wat === 'in' ? c.gestuurdIn : c.gestuurdUit;
    const nieuw = Math.max(min, c[wat] + d);
    if (d < 0 && c[wat] <= min) { setFout('Lager dan wat al is doorgegeven kan niet. Klopt het niet, bel de meldkamer.'); return; }
    navigator.vibrate?.(15);
    zet({ ...c, [wat]: nieuw });
    setFout(null);
    if (klok.current) clearTimeout(klok.current);
    klok.current = setTimeout(stuur, WACHT_MS);
  }

  function modus(m: Modus) {
    if (m === s.modus) return;
    // Een andere modus is een andere teller: begin bij wat die op de server heeft (of 0).
    const mijn = totaal?.ingangen?.find(x => x.ingang === tellerNaam(s.post, m));
    zet({ ...s, modus: m, in: mijn?.in ?? 0, uit: mijn?.uit ?? 0, gestuurdIn: mijn?.in ?? 0, gestuurdUit: mijn?.uit ?? 0, gestuurdOm: mijn?.tijd ?? null });
  }

  const open = s.in !== s.gestuurdIn || s.uit !== s.gestuurdUit;
  const blok = (wat: 'in' | 'uit') => (
    <div role="group" aria-label={wat === 'in' ? 'Tellen in' : 'Tellen uit'} style={{ border: '1px solid #2c343c', background: '#12161a', padding: 10, display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
      <div style={{ ...kop, display: 'flex', alignItems: 'center', gap: 6 }}>{ms(wat === 'in' ? 'login' : 'logout', 18)}{wat === 'in' ? 'In' : 'Uit'}</div>
      <div data-teller={wat} style={{ font: "700 52px/1 'JetBrains Mono',monospace", textAlign: 'center' }}>{s[wat]}</div>
      <button aria-label={`Eén ${wat === 'in' ? 'erin' : 'eruit'}`} onClick={() => tik(wat, 1)}
        style={{ minHeight: 110, border: '2px solid #e6e9ec', background: '#1b2128', color: '#e6e9ec', font: "700 40px 'Barlow Condensed',sans-serif", cursor: 'pointer', touchAction: 'manipulation' }}>+1</button>
      <button aria-label={`Eén ${wat === 'in' ? 'in' : 'uit'} terug`} onClick={() => tik(wat, -1)}
        style={{ minHeight: 44, border: '1px solid #2c343c', background: 'transparent', color: '#8a949e', fontSize: 16, cursor: 'pointer' }}>− terug</button>
    </div>
  );

  return (
    <section aria-label="Teller" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={kop}>Teller · {naam}</div>
      <div role="radiogroup" aria-label="Wat tel jij" style={{ display: 'flex', gap: 6 }}>
        {([['beide', 'In en uit'], ['in', 'Alleen in'], ['uit', 'Alleen uit']] as const).map(([m, l]) => (
          <button key={m} role="radio" aria-checked={s.modus === m} onClick={() => modus(m)}
            style={{ flex: 1, minHeight: 44, border: `1px solid ${s.modus === m ? GOUD : '#2c343c'}`, background: s.modus === m ? 'rgba(242,179,61,.12)' : 'transparent', color: '#e6e9ec', fontSize: 14, cursor: 'pointer' }}>{l}</button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {s.modus !== 'uit' && blok('in')}
        {s.modus !== 'in' && blok('uit')}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
        <span data-teller-status style={{ flex: 1, color: open ? GOUD : wacht ? GOUD : GROEN }}>
          {open ? 'Nog niet doorgegeven: gaat over een paar seconden vanzelf.'
            : wacht ? 'Wacht op verbinding; gaat vanzelf zodra er bereik is.'
            : s.gestuurdOm ? `Doorgegeven om ${new Date(s.gestuurdOm).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}.` : 'Nog niets geteld.'}
        </span>
        <button onClick={stuur} disabled={!open} style={{ minHeight: 40, padding: '0 12px', border: `1px solid ${open ? GOUD : '#2c343c'}`, background: 'transparent', color: open ? GOUD : '#5b646d', fontSize: 14, cursor: open ? 'pointer' : 'default' }}>Nu doorgeven</button>
      </div>
      {fout && <div role="alert" style={{ fontSize: 13, color: ROOD }}>{fout}</div>}
      <div data-binnen-totaal style={{ fontSize: 14, color: '#c3cad1' }}>
        {totaal === undefined ? 'Stand van het evenement laden…'
          : totaal === null ? 'Nog geen telling bij dit evenement.'
          : <>Binnen volgens alle tellers samen: <b style={{ color: '#e6e9ec' }}>{totaal.binnen}</b> (in {totaal.in}, uit {totaal.uit})</>}
      </div>
      <details style={{ fontSize: 13, color: '#8a949e' }}>
        <summary style={{ cursor: 'pointer', minHeight: 32 }}>Naam van de teller aanpassen</summary>
        <input aria-label="Naam van de teller" value={s.post} maxLength={80} placeholder="Bijv. Hoofdingang"
          onChange={e => zet({ ...s, post: e.target.value, in: 0, uit: 0, gestuurdIn: 0, gestuurdUit: 0, gestuurdOm: null })}
          style={{ width: '100%', minWidth: 0, minHeight: 44, marginTop: 6, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 8, fontSize: 16 }} />
        <div style={{ marginTop: 4 }}>Een andere naam is een nieuwe teller en begint bij 0. Twee mensen aan één deur: de een "Alleen in", de ander "Alleen uit".</div>
      </details>
    </section>
  );
}
