// Bediening: alle schakelaars van een evenement op één plek (Boaz 25-12-2026: "de aan uit toggle
// moet vanaf een soort controle paneel. waar je makkelijk ai, toestemming en dergelijken aan en uit
// zet"). Per onderdeel een eigen deel (?deel=beeld); de pagina's zelf zijn voor het werk.
// Nu alleen Beeld; de andere delen (portolog, AI, berichten, meldingen) komen met de herindeling
// van de meldkamer.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, type Opdrachtgever } from './api';
import { BeeldBediening } from './BeeldBediening';

const GOUD = '#f2b33d', ROOD = '#ff5f57', GRIJS = '#8a949e';
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, fontFamily: 'inherit' };
const knop: CSSProperties = { border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '5px 9px', fontSize: 13, whiteSpace: 'nowrap', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 6 };
const ms = (n: string, s: number) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'" }}>{n}</span>;

const DELEN = [{ id: 'beeld', naam: 'Beeld', icoon: 'videocam' }] as const;
type Deel = typeof DELEN[number]['id'];

export function Bediening() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;
  const deel = (zoek.get('deel') ?? 'beeld') as Deel;
  const vanMobiel = zoek.get('van') === 'mobiel';
  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); document.title = 'SAK · Bediening'; }, []);
  const zet = (x: Record<string, string>) => setZoek({ ...(pid ? { project: pid } : {}), deel, ...(vanMobiel ? { van: 'mobiel' } : {}), ...x }, { replace: true });
  const terug = deel === 'beeld' ? `/sak/beeld${pid ? `?project=${pid}` : ''}${vanMobiel ? `${pid ? '&' : '?'}van=mobiel` : ''}` : '/sak/meldkamer';

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD, letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: GRIJS }}>Bediening</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => zet({ project: e.target.value })} style={{ ...invoer, maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <nav aria-label="Onderdelen" style={{ display: 'flex', gap: 4 }}>
          {DELEN.map(d => (
            <button key={d.id} aria-current={deel === d.id ? 'page' : undefined} onClick={() => zet({ deel: d.id })}
              style={{ ...knop, cursor: 'pointer', borderColor: deel === d.id ? GOUD : '#2c343c', color: deel === d.id ? GOUD : '#c3cad1' }}>
              {ms(d.icoon, 16)}{d.naam}
            </button>))}
        </nav>
        <div style={{ flex: 1 }} />
        <Link to={terug} data-terug-naar-beeld style={knop}>{ms('arrow_back', 16)}Naar {deel === 'beeld' ? 'Beeld' : 'de meldkamer'}</Link>
      </header>
      {fout && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>Evenementen laden mislukt: {fout}</div>}
      <main style={{ padding: 'clamp(8px, 2vw, 16px)' }}>
        {!pid ? <div style={{ color: GRIJS, fontSize: 13 }}>{ogs ? 'Er is nog geen evenement.' : fout ? '' : 'Laden…'}</div>
          : deel === 'beeld' ? <BeeldBediening key={pid} project={pid} />
          : <div style={{ color: GRIJS, fontSize: 13 }}>Dit onderdeel staat nog niet in Bediening.</div>}
      </main>
    </div>
  );
}
