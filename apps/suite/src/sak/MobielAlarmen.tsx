// Noodknoppen voor extern (politie, handhaving, straatcoach), Boaz 13-12-2026:
// "wordt meer een P2000-systeem voor hun". Waar, wanneer, verdieping, open of
// afgehandeld. Geen naam en geen interne informatie: dat geeft de server ook niet.
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { KOP } from './stijl';

type Alarm = { id: string; nummer: string; tijd: string; locatie: string; project: string; verdieping: string | null; open: boolean; ikGa?: boolean };

const ROOD = '#ff5f57';
const kop: CSSProperties = { ...KOP };
const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const uur = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });

/** `signaal` verandert bij elk seintje van de server over hulp: dan meteen ophalen.
 *  `ververs` haalt de eigen opdrachten op: na "Ik ga erheen" staat het alarm onder Mijn acties. */
export function Alarmen({ signaal, ververs }: { signaal: unknown; ververs: () => unknown }) {
  const [lijst, setLijst] = useState<Alarm[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState<string | null>(null);
  const ikGa = async (id: string) => {
    setBezig(id);
    try {
      const r = await fetch(`/api/mobiel/alarmen/${id}/ik-ga`, { method: 'POST', credentials: 'same-origin' });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).detail?.fout) ?? 'Niet gelukt. Geen bereik?');
      setFout(null); await ververs(); laad();
    } catch (e) { setFout((e as Error).message || 'Niet gelukt. Geen bereik?'); }
    finally { setBezig(null); }
  };
  const laad = useCallback(() => {
    fetch('/api/mobiel/alarmen', { credentials: 'same-origin' })
      .then(async r => { if (!r.ok) throw new Error(); setLijst((await r.json()).alarmen); setFout(null); })
      .catch(() => setFout('De alarmen konden niet worden opgehaald. Geen bereik?'));
  }, []);
  useEffect(() => { laad(); const t = setInterval(laad, 15_000); return () => clearInterval(t); }, [laad, signaal]);
  const open = (lijst ?? []).filter(a => a.open);

  return (
    <section aria-label="Noodknoppen" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={kop}>Noodknoppen · laatste 12 uur</div>
      {/* Drie standen: stuk, leeg, gevuld (architectuur.md, regel 1 en 2). */}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
      {lijst === null && !fout && <div style={{ fontSize: 15, color: '#8a949e' }}>Alarmen laden…</div>}
      {lijst !== null && lijst.length === 0 && (
        <div className="sak-kaart" style={{ padding: 14, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 15 }}>
          Geen noodknop ingedrukt. Drukt iemand van het team op rood, dan staat het hier en trilt je telefoon.
        </div>
      )}
      {lijst?.map(a => (
        <div key={a.id} data-alarm={a.open ? 'open' : 'af'} className="sak-kaart"
          style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 12px', border: `2px solid ${a.open ? ROOD : '#2c343c'}`, background: a.open ? 'rgba(255,95,87,.08)' : 'transparent' }}>
          {ms('e911_emergency', 26, { color: a.open ? ROOD : '#5b646d' })}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ font: "700 16px Barlow, sans-serif", color: a.open ? ROOD : '#c3cad1' }}>
              {a.open ? 'NOODKNOP' : 'Noodknop · afgehandeld'}
            </div>
            <div style={{ fontSize: 15, color: '#e6e9ec' }}>{a.locatie || 'Plek onbekend'}{a.verdieping ? ` · ${a.verdieping}` : ''}</div>
            <div style={{ fontSize: 12, color: '#8a949e', fontFamily: "'JetBrains Mono',monospace" }}>{a.nummer} · {uur(a.tijd)} · {a.project}</div>
          </div>
          {a.open && a.ikGa && <span style={{ flex: 'none', fontSize: 13, fontWeight: 700, color: '#e6e9ec' }}>Je gaat erheen</span>}
          {a.open && !a.ikGa && (
            <button disabled={bezig === a.id} onClick={() => ikGa(a.id)}
              style={{ flex: 'none', minHeight: 48, border: 0, background: ROOD, color: '#0a0c0e', padding: '0 12px', cursor: 'pointer', font: "700 14px Barlow, sans-serif" }}>
              Ik ga erheen
            </button>
          )}
        </div>
      ))}
      {open.length > 0 && <div style={{ fontSize: 13, color: '#8a949e' }}>Tik op Ik ga erheen: de meldkamer ziet het, en onder Mijn acties geef je ter plaatse, foto en notitie door.</div>}
    </section>
  );
}
