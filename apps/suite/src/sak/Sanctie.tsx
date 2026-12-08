// Sanctie opleggen en tonen, bij een persoon (01-…, "Sanctie opleggen";
// Boaz, 08-12-2026). Een ontzegging krijgt een begindatum en een duur, en gaat
// daarna vanzelf van de deurlijst. Wij innen een boete niet.
import { useState, type CSSProperties } from 'react';
import { ApiFout } from './api';
import { sancties as sa, type Sanctie, type SanctieSoort } from './incident-api';
import { uuid7 } from './uuid7';

const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '5px 7px', fontSize: 13, minWidth: 0, fontFamily: 'inherit' };
const knop = (sterk = false, kleur = '#f2b33d'): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '4px 9px', cursor: 'pointer', fontSize: 12, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});
export const TOESTANDKLEUR: Record<Sanctie['toestand'], string> = {
  Actief: '#ff5f57', 'Gaat in': '#ff9f43', 'Boete open': '#f2b33d', Afgelopen: '#5b646d', Ingetrokken: '#5b646d',
};
const datum = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
export const sanctieTekst = (s: Sanctie) =>
  `${s.soort}${s.bedrag ? ` € ${s.bedrag.toFixed(2).replace('.', ',')}` : ''} · ${s.soort === 'Royement' ? `vanaf ${datum(s.van)}, tot intrekking` : s.tot ? `${datum(s.van)} t/m ${datum(s.tot)}` : `opgelegd ${datum(s.van)}`}`;

export function Sancties({ persoon, incident, lijst, opNieuw }: { persoon: string; incident?: string; lijst: Sanctie[]; opNieuw: (s: Sanctie[]) => void }) {
  const [open, setOpen] = useState(false);
  const [soort, setSoort] = useState<SanctieSoort>('Ontzegging');
  const [van, setVan] = useState(new Date().toLocaleDateString('sv-SE'));
  const [dagen, setDagen] = useState('3');
  const [bedrag, setBedrag] = useState('');
  const [doorgegeven, setDoorgegeven] = useState('');
  const [reden, setReden] = useState('');
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const ontzegging = soort === 'Ontzegging' || soort === 'Ontzegging en boete';
  const boete = soort === 'Boete' || soort === 'Ontzegging en boete';

  async function doe(f: () => Promise<Sanctie[]>, na?: () => void) {
    setBezig(true);
    try { opNieuw(await f()); setFout(null); na?.(); } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  return (
    <div style={{ border: '1px solid #232a31', padding: '8px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <span style={{ font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', flex: 1 }}>Sancties</span>
        <button onClick={() => setOpen(!open)} aria-expanded={open} style={knop()}>Sanctie opleggen</button>
      </div>
      {lijst.length === 0 && !open && <div style={{ fontSize: 12, color: '#8a949e' }}>Geen sancties.</div>}
      {lijst.map(s => (
        <div key={s.id} data-sanctie={s.soort} style={{ display: 'flex', gap: 8, alignItems: 'baseline', padding: '4px 0', borderTop: '1px solid #161b20', fontSize: 13 }}>
          <span style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: TOESTANDKLEUR[s.toestand], minWidth: 70 }}>{s.toestand}</span>
          <span style={{ flex: 1 }}>{sanctieTekst(s)}<span style={{ color: '#8a949e' }}> · {s.reden}{s.doorgegevenAan ? ` · doorgegeven aan ${s.doorgegevenAan}` : ''}{s.ingetrokken ? ` · ingetrokken: ${s.ingetrokken.reden}` : ''}</span></span>
          {s.toestand === 'Boete open' || (s.bedrag && !s.betaald && !s.ingetrokken)
            ? <button disabled={bezig} onClick={() => doe(() => sa.betaald(s.id))} style={knop()}>Betaald</button> : null}
          {!s.ingetrokken && s.toestand !== 'Afgelopen' && (
            <button disabled={bezig} onClick={() => { const r = window.prompt('Waarom intrekken?'); if (r?.trim()) doe(() => sa.intrekken(s.id, r.trim())); }} style={knop()}>Intrekken</button>
          )}
        </div>
      ))}
      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
          <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
            {(['Boete', 'Ontzegging', 'Ontzegging en boete', 'Royement'] as const).map(x => (
              <button key={x} aria-pressed={soort === x} onClick={() => setSoort(x)}
                style={{ ...knop(), borderColor: soort === x ? '#ff5f57' : '#2c343c', color: soort === x ? '#ff5f57' : '#c3cad1' }}>{x}</button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, color: '#8a949e' }}>
            <span>{soort === 'Boete' ? 'Opgelegd op' : 'Gaat in op'}</span>
            <input aria-label="Begindatum" type="date" value={van} onChange={e => setVan(e.target.value)} style={invoer} />
            {ontzegging && <><span>voor</span><input aria-label="Aantal dagen" type="number" min={1} value={dagen} onChange={e => setDagen(e.target.value)} style={{ ...invoer, width: 70 }} /><span>dagen{dagen && van ? ` (t/m ${datum(new Date(new Date(van + 'T12:00').getTime() + (Number(dagen) - 1) * 864e5).toLocaleDateString('sv-SE'))}, dan vanzelf van de deurlijst)` : ''}</span></>}
            {soort === 'Royement' && <span>Geldt tot intrekking.</span>}
          </div>
          {boete && (
            <div style={{ display: 'flex', gap: 6 }}>
              <input aria-label="Bedrag" type="number" min={1} step="0.01" value={bedrag} onChange={e => setBedrag(e.target.value)} placeholder="Bedrag €" style={{ ...invoer, width: 110 }} />
              <input aria-label="Doorgeven aan" value={doorgegeven} onChange={e => setDoorgegeven(e.target.value)} placeholder="Doorgeven aan (bijv. bestuur). Wij innen de boete niet." style={{ ...invoer, flex: 1 }} />
            </div>
          )}
          <input aria-label="Reden" value={reden} onChange={e => setReden(e.target.value)} placeholder="Reden, bijv. vechten in de foyer" style={invoer} />
          {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 12 }}>{fout}</div>}
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button onClick={() => setOpen(false)} style={knop()}>Annuleren</button>
            <button disabled={bezig || !reden.trim()} onClick={() => doe(() => sa.opleggen(persoon, {
              id: uuid7(), soort, van, reden: reden.trim(), incident,
              ...(ontzegging ? { dagen: Number(dagen) } : {}), ...(boete ? { bedrag: Number(bedrag), doorgegevenAan: doorgegeven } : {}),
            }), () => { setOpen(false); setReden(''); setBedrag(''); })} style={knop(true, '#ff5f57')}>Opleggen</button>
          </div>
        </div>
      )}
    </div>
  );
}
