// Na het melden: chatten met de beveiliging (Boaz, 09-12-2026: "live kunnen
// communiceren als er vragen zijn"). Niet in de spec van de meldpagina; zelfde
// stijl (Ubuntu, themakleuren, vlakken zonder ronding).
//
// De sleutel staat alleen op deze telefoon (localStorage, 24 uur). De server
// bewaart een hash. De melder ziet "Beveiliging", nooit een naam.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { uuid7 } from './uuid7';

type Bericht = { id: string; tijd: string; van: 'jij' | 'beveiliging'; tekst: string; antwoorden: string[] };
type Stand = { nummer: string | null; status: string; open: boolean; berichten: Bericht[] };
export type Kleuren = { inkt: string; primair: string; rand: string; vlak: string; tekst2: string };

const DUUR = 24 * 3600 * 1000;
const sleutelNaam = () => 'sak-gesprek:' + location.pathname;

export function bewaarSleutel(sleutel: string, nummer: string) {
  try { localStorage.setItem(sleutelNaam(), JSON.stringify({ sleutel, nummer, tot: Date.now() + DUUR })); } catch { /* privémodus */ }
}
export function bewaardeSleutel(): { sleutel: string; nummer: string } | null {
  try {
    const x = JSON.parse(localStorage.getItem(sleutelNaam()) ?? 'null');
    if (x && x.tot > Date.now()) return x;
    localStorage.removeItem(sleutelNaam());
  } catch { /* niets */ }
  return null;
}

const ms = (size: number, extra: CSSProperties = {}): CSSProperties =>
  ({ fontFamily: "'Material Symbols Sharp'", fontSize: size, lineHeight: 1, fontFeatureSettings: "'liga'", ...extra });
const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

export function MelderGesprek({ sleutel, k, beveiliging }: { sleutel: string; k: Kleuren; beveiliging?: string }) {
  const [st, setSt] = useState<Stand | null>(null);
  const [fout, setFout] = useState('');
  const [weg, setWeg] = useState(false);
  const [tekst, setTekst] = useState('');
  const [bezig, setBezig] = useState(false);
  const onder = useRef<HTMLDivElement>(null);

  const laad = useCallback(async () => {
    try {
      const r = await fetch('/api/publiek/gesprek', { headers: { 'X-Gesprek': sleutel } });
      if (r.status === 404) { setWeg(true); return; }
      if (!r.ok) throw new Error();
      setSt(await r.json()); setFout('');
    } catch { setFout('Geen verbinding. Nieuwe berichten komen binnen zodra je weer bereik hebt.'); }
  }, [sleutel]);
  // Elke 5 seconden kijken, alleen als de pagina in beeld is.
  useEffect(() => {
    void laad();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void laad(); }, 5000);
    return () => clearInterval(t);
  }, [laad]);
  useEffect(() => { onder.current?.scrollIntoView({ block: 'nearest' }); }, [st?.berichten.length]);

  async function stuur(t: string) {
    if (!t.trim() || bezig) return;
    setBezig(true);
    try {
      const r = await fetch('/api/publiek/gesprek', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gesprek': sleutel },
        body: JSON.stringify({ id: uuid7(), tekst: t }) });
      const j = await r.json().catch(() => null);
      if (!r.ok) { setFout(j?.detail?.fout ?? 'Versturen lukte niet. Probeer het opnieuw.'); return; }
      setSt(j); setTekst(''); setFout('');
    } catch { setFout('Versturen lukte niet: geen verbinding. Je bericht staat er nog.'); }
    finally { setBezig(false); }
  }

  if (weg) return null;
  const wie = beveiliging ? `de beveiliging (${beveiliging})` : 'de beveiliging';
  return (
    <section aria-label="Gesprek met de beveiliging" style={{ display: 'flex', flexDirection: 'column', gap: 10, border: `2px solid ${k.rand}`, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span aria-hidden="true" style={ms(24, { color: k.primair })}>forum</span>
        <span style={{ flex: 1, font: '700 18px Ubuntu,sans-serif', textTransform: 'uppercase' }}>Chat met de beveiliging</span>
      </div>
      <div style={{ fontSize: 14, lineHeight: 1.45, color: k.tekst2 }}>
        {st?.nummer ? `Over melding ${st.nummer} · ${st.status}. ` : ''}Heb je nog iets te vertellen of een vraag? Schrijf het hier. Hier lees je ook als {wie} je iets vraagt.
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {st && st.berichten.length === 0 && <div style={{ fontSize: 14, color: k.tekst2 }}>Nog geen berichten.</div>}
        {st?.berichten.map(b => (
          <div key={b.id} style={{ alignSelf: b.van === 'jij' ? 'flex-end' : 'flex-start', maxWidth: '85%', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ padding: '8px 11px', background: b.van === 'jij' ? k.inkt : k.vlak, color: b.van === 'jij' ? '#fff' : k.inkt, fontSize: 15, lineHeight: 1.4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {b.tekst}
              <div style={{ fontSize: 11, opacity: .7, marginTop: 3, textAlign: 'right' }}>{b.van === 'jij' ? 'Jij' : 'Beveiliging'} · {tijd(b.tijd)}</div>
            </div>
            {b.antwoorden.length > 0 && st.open && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {b.antwoorden.map(a => (
                  <button key={a} disabled={bezig} onClick={() => stuur(a)}
                    style={{ minHeight: 44, padding: '0 14px', border: `2px solid ${k.inkt}`, background: '#fff', color: k.inkt, cursor: 'pointer', fontSize: 15, fontWeight: 700 }}>{a}</button>
                ))}
              </div>
            )}
          </div>
        ))}
        <div ref={onder} />
      </div>
      {st?.open === false
        ? <div style={{ fontSize: 14, color: k.tekst2 }}>Dit gesprek is gesloten. Is er iets nieuws? Doe dan een nieuwe melding.</div>
        : (
          <form onSubmit={e => { e.preventDefault(); void stuur(tekst); }} style={{ display: 'flex', gap: 8 }}>
            <input aria-label="Je bericht" value={tekst} onChange={e => setTekst(e.target.value)} maxLength={2000} placeholder="Typ je bericht"
              style={{ flex: 1, width: '100%', minWidth: 0, minHeight: 52, border: `2px solid ${k.rand}`, background: '#fff', color: k.inkt, padding: '10px 12px', fontSize: 16 }} />
            <button type="submit" disabled={bezig || !tekst.trim()}
              style={{ minHeight: 52, padding: '0 16px', border: 0, background: tekst.trim() ? k.inkt : '#9aa3ad', color: '#fff', cursor: 'pointer', fontSize: 14, fontWeight: 700, textTransform: 'uppercase' }}>Stuur</button>
          </form>
        )}
      {fout && <div role="alert" style={{ fontSize: 14, color: '#b23a3a' }}>{fout}</div>}
    </section>
  );
}
