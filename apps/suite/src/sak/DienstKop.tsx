// De dienst in de kop van de meldkamer: zien of hij open is, en hem hier sluiten met
// langslopen en rapport (herindeling stap 3; eerst zes klikken via Beheer, nu drie).
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { tijd } from './api';
import { Diensten, type Dienst } from './Diensten';
import { Icoon } from './icoon';
import { kopKnop } from './MeldkamerMenu';

export function DienstKnop({ project, naam, open, wissel, ververs }: { project: string | null; naam: string; open: boolean; wissel: () => void; ververs: number }) {
  const [st, setSt] = useState<{ project: string; dienst: Dienst | null } | 'stuk' | null>(null);
  useEffect(() => {
    if (!project) return;
    let weg = false;
    const haal = () => fetch(`/api/sak/beheer/${project}/diensten`, { credentials: 'same-origin' })
      .then(async r => { if (!r.ok) throw new Error(); const x = await r.json(); if (!weg) setSt({ project, dienst: x.open }); })
      .catch(() => { if (!weg) setSt('stuk'); });
    void haal();
    const t = setInterval(haal, 60_000);
    return () => { weg = true; clearInterval(t); };
  }, [project, ververs]);
  if (!project) return <span title="Wie bedient de meldkamer: wordt bij elke handeling vastgelegd" style={{ fontSize: 13, color: '#c3cad1', whiteSpace: 'nowrap' }}>{naam}</span>;
  const nu = st && st !== 'stuk' && st.project === project ? st : null;
  const d = nu?.dienst;
  // "Geen dienst open" is een antwoord; "onbekend" is een storing en ziet er dus anders uit.
  const [tekst, kleur] = st === 'stuk' ? ['Dienst onbekend', '#ff5f57'] : !nu ? ['Dienst laden…', '#8a949e'] : d ? [`Dienst sinds ${tijd(d.geopend)}`, '#4fd18b'] : ['Geen dienst open', '#c3cad1'];
  return (
    <button data-dienst-knop={st === 'stuk' ? 'stuk' : !nu ? 'laden' : d ? 'open' : 'geen'} aria-expanded={open} onClick={wissel}
      title={`${d ? 'Einde dienst: langslopen, sluiten en het rapport vastleggen' : 'Dienst openen of sluiten'}. ${naam} bedient de meldkamer; dat staat bij elke handeling.`}
      style={{ ...kopKnop, borderColor: open ? '#f2b33d' : '#2c343c', maxWidth: 270 }}>
      <Icoon n="schedule" st={{ color: kleur }} /><span style={{ color: st === 'stuk' ? kleur : undefined }}>{tekst}</span>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', color: '#8a949e' }}>· {naam}</span>
    </button>
  );
}

/** Over de werkplek, onder de kop en de noodbalken: een hulpvraag blijft altijd in beeld. */
export function DienstPaneel({ project, sluit, gewijzigd }: { project: string; sluit: () => void; gewijzigd: () => void }) {
  const nav = useNavigate();
  const vak = useRef<HTMLDivElement>(null);
  const dicht = useRef(sluit); dicht.current = sluit;
  useEffect(() => {
    vak.current?.focus();
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') dicht.current(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return (
    <div data-dienstpaneel style={{ position: 'absolute', inset: 0, zIndex: 20, background: 'rgba(5,7,9,.72)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: 16, overflowY: 'auto' }}
      onPointerDown={e => { if (e.target === e.currentTarget) sluit(); }}>
      <div ref={vak} role="dialog" aria-label="Dienst" tabIndex={-1} className="sak-kaart" style={{ width: 'min(760px, 100%)', background: '#0d1013', border: '1px solid #2c343c', boxShadow: '0 16px 40px rgba(0,0,0,.5)', outline: 'none', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '10px 14px', borderBottom: '1px solid #232a31' }}>
          <span style={{ font: "700 16px Barlow, sans-serif", flex: 1 }}>Dienst</span>
          <button onClick={sluit} aria-label="Dienst dichtklappen" style={{ border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer', padding: 6, display: 'flex' }}><Icoon n="close" s={20} /></button>
        </div>
        <Diensten pid={project} gewijzigd={gewijzigd} klaar={did => nav(`/sak/rapport?dienst=${did}`)} />
      </div>
    </div>
  );
}
