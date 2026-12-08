// Sanctieregister en de zwarte lijst van vanavond (01-…, M5; Boaz, 08-12-2026).
// Actief: wie nu niet binnen mag, plus openstaande boetes. Alle: ook afgelopen
// en ingetrokken. De deur ziet een kleinere versie op de telefoon.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, useStroom, type Opdrachtgever } from './api';
import { sancties as sa, type Sanctie } from './incident-api';
import { sanctieTekst, TOESTANDKLEUR } from './Sanctie';

const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0 };
const knop: CSSProperties = { border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '5px 9px', cursor: 'pointer', fontSize: 13, textDecoration: 'none' };

export function Sancties() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [lijst, setLijst] = useState<Sanctie[] | null>(null);
  const [stand, setStand] = useState<'actief' | 'alle'>('actief');
  const [fout, setFout] = useState<string | null>(null);
  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;
  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); document.title = 'SAK · Sancties'; }, []);
  const laad = useCallback(() => { if (pid) sa.register(pid, stand).then(x => { setLijst(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message)); }, [pid, stand]);
  useEffect(laad, [laad]);
  useStroom(laad);
  const nietBinnen = (lijst ?? []).filter(s => s.toestand === 'Actief' && s.soort !== 'Boete');

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: '#f2b33d', letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Sanctieregister</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => setZoek({ project: e.target.value }, { replace: true })} style={{ ...invoer, maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <div style={{ flex: 1 }} />
        <Link to={pid ? `/sak/incidenten?project=${pid}` : '/sak/incidenten'} style={knop}>Incidenten</Link>
        <Link to={pid ? `/sak/meldkamer?project=${pid}` : '/sak/meldkamer'} style={knop}>Meldkamer</Link>
      </header>
      {fout && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', fontSize: 13 }}>{fout} Wat je ziet kan verouderd zijn.</div>}
      <main style={{ padding: 16, maxWidth: 1100 }}>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 10 }}>
          {(['actief', 'alle'] as const).map(s => (
            <button key={s} aria-pressed={stand === s} onClick={() => setStand(s)} style={{ ...knop, borderColor: stand === s ? '#f2b33d' : '#2c343c', color: stand === s ? '#f2b33d' : '#c3cad1' }}>{s === 'actief' ? 'Actief' : 'Alle'}</button>
          ))}
          <span style={{ fontSize: 13, color: '#8a949e', marginLeft: 8 }}>{lijst ? `${nietBinnen.length} mag vanavond niet binnen` : ''}</span>
        </div>
        <div style={{ fontSize: 12, color: '#8a949e', marginBottom: 10 }}>Een ontzegging gaat na de einddatum vanzelf van de deurlijst. Het deurteam ziet alleen naam, vereniging, lidnummer, foto en tot wanneer; geen reden.</div>
        {!lijst ? <div style={{ color: '#8a949e' }}>{fout ? '' : 'Laden…'}</div>
          : lijst.length === 0 ? <div style={{ color: '#8a949e', fontSize: 13 }}>{stand === 'actief' ? 'Er loopt geen sanctie: niemand staat op de deurlijst.' : 'Nog geen sancties opgelegd.'}</div>
          : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr>{['', 'Persoon', 'Sanctie', 'Reden', 'Incident', 'Door'].map(k => <th key={k} style={{ textAlign: 'left', padding: '4px 6px', borderBottom: '1px solid #2c343c', color: '#8a949e', fontWeight: 600 }}>{k}</th>)}</tr></thead>
              <tbody>{lijst.map(s => (
                <tr key={s.id} data-sanctie={s.naam}>
                  <td style={{ padding: '6px', borderBottom: '1px solid #161b20' }}><span style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: TOESTANDKLEUR[s.toestand] }}>{s.toestand}</span></td>
                  <td style={{ padding: '6px', borderBottom: '1px solid #161b20' }}>{s.naam}<div style={{ color: '#8a949e', fontSize: 12 }}>{[s.vereniging, s.lidnummer && `lid ${s.lidnummer}`].filter(Boolean).join(' · ')}</div></td>
                  <td style={{ padding: '6px', borderBottom: '1px solid #161b20' }}>{sanctieTekst(s)}{s.projectId ? ' · alleen dit evenement' : ''}</td>
                  <td style={{ padding: '6px', borderBottom: '1px solid #161b20', color: '#c3cad1' }}>{s.reden}{s.ingetrokken ? ` · ingetrokken: ${s.ingetrokken.reden}` : ''}</td>
                  <td style={{ padding: '6px', borderBottom: '1px solid #161b20' }}>{s.incident && s.incidentId ? <Link to={`/sak/incidenten?project=${pid}&id=${s.incidentId}`} style={{ color: '#f2b33d' }}>{s.incident}</Link> : '–'}</td>
                  <td style={{ padding: '6px', borderBottom: '1px solid #161b20', color: '#8a949e' }}>{s.door}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
      </main>
    </div>
  );
}
