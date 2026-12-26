// De noodbalk: een hulpknop rood of EHBO die nog open staat. In de meldkamer, en op elk
// ander scherm van de meldkamer (beeldmuur, portolog, dashboard): wie daarnaar kijkt mag
// een collega in nood niet missen (herindeling stap 3, "de noodbalk op allemaal").
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, ApiFout, geleden, useStroom, type Melding } from './api';
import { Icoon } from './icoon';
import { MEDISCH, NEUTRAAL, noodPerPersoon, type Nood } from './Meldkamer';
import { SCHERMNAAM, toonOpWerkplek } from './Schermen';

export function NoodBalken({ nood, nu, kies, oppakken, fout }: {
  nood: Nood[]; nu: number; kies: (n: Nood) => void; oppakken: (n: Nood) => void; fout: string | null;
}) {
  return (
    <>
      {/* Hooguit drie balken; de rest staat in de lijst (en wordt hier geteld). Eerst wat niemand oppakte. */}
      {nood.slice(0, 3).map(n => {
        const ehbo = n.ehbo && !n.spoed, c = ehbo ? MEDISCH : '#ff5f57';
        const kop = n.spoed && n.ehbo ? 'Spoed en EHBO' : ehbo ? 'EHBO gevraagd' : 'Spoed: hulp nodig';
        const eerste = n.meldingen[n.meldingen.length - 1];
        return (
          <div key={n.sleutel} data-nood={n.meldingen[0].id} data-nood-persoon={n.naam} data-opgepakt={n.opgepakt || undefined}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: n.opgepakt ? '4px 14px' : '8px 14px', borderBottom: `2px solid ${c}`, background: n.opgepakt ? 'rgba(255,255,255,.03)' : ehbo ? 'rgba(92,200,255,.14)' : 'rgba(255,95,87,.16)', color: '#e6e9ec', flex: 'none' }}>
            <button onClick={() => kies(n)} aria-label={`${kop}: ${n.naam}`}
              style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', textAlign: 'left', padding: 0, fontFamily: 'inherit' }}>
              <Icoon n={ehbo ? 'medical_services' : 'e911_emergency'} s={n.opgepakt ? 18 : 22} st={{ color: c }} />
              <span style={{ font: `700 ${n.opgepakt ? 12 : 14}px 'Barlow Condensed',sans-serif`, letterSpacing: '.12em', textTransform: 'uppercase', color: c }}>{kop}</span>
              <span style={{ flex: 1, minWidth: 0, fontSize: n.opgepakt ? 13 : 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {n.naam} · {n.waar}{n.extra ? ' · ' + n.extra : ''}{n.meldingen.length > 1 ? ` · ${n.meldingen.length}× gedrukt` : ''}
              </span>
              <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#c3cad1' }}>{n.meldingen.map(m => m.nummer).join(', ')} · {geleden(eerste.tijd, nu)}</span>
            </button>
            {n.opgepakt
              ? <span data-opgepakt-door style={{ font: "700 12px Barlow, sans-serif", padding: '3px 8px', border: `1px solid ${NEUTRAAL}`, color: NEUTRAAL, whiteSpace: 'nowrap' }}>Opgepakt · {n.opgepakt}</span>
              : <button onClick={() => oppakken(n)}
                  style={{ display: 'flex', alignItems: 'center', gap: 5, border: 0, background: c, color: '#0a0c0e', padding: '6px 12px', cursor: 'pointer', font: "700 13px Barlow, sans-serif", whiteSpace: 'nowrap' }}>
                  <Icoon n="pan_tool" s={16} />Oppakken
                </button>}
          </div>
        );
      })}
      {nood.length > 3 && (
        <div role="alert" style={{ padding: '4px 14px', borderBottom: '2px solid #ff5f57', background: 'rgba(255,95,87,.16)', color: '#ff5f57', font: "700 13px Barlow, sans-serif", flex: 'none' }}>
          Nog {nood.length - 3} {nood.length - 3 === 1 ? 'persoon' : 'personen'} met een open hulpvraag: zie de lijst
        </div>
      )}
      {fout && <div role="alert" style={{ padding: '4px 14px', color: '#ff5f57', fontSize: 13, flex: 'none' }}>Oppakken lukte niet: {fout}</div>}
    </>
  );
}

/** Op de andere schermen. Welk venster een scherm van de meldkamer is, staat in de naam
 *  van het venster (Schermen.tsx): die blijft staan als je binnen dat venster verder klikt. */
export function SchermNoodbalk() {
  const { pathname, search } = useLocation();
  const q = new URLSearchParams(search);
  const project = pathname === '/sak/meldkamer' ? null
    : SCHERMNAAM.exec(window.name)?.[2] ?? (pathname === '/sak/beeld' && q.get('muur') === '1' ? q.get('project') : null);
  return project ? <Balk key={project} project={project} /> : null;
}

function Balk({ project }: { project: string }) {
  const [lijst, setLijst] = useState<Melding[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [oppakFout, setOppakFout] = useState<string | null>(null);
  const [nu, setNu] = useState(Date.now());
  const laad = useCallback(() => {
    api.meldingen({ project }).then(l => { setLijst(l); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [project]);
  useEffect(laad, [laad]);
  useEffect(() => { const t = setInterval(() => setNu(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const verbonden = useStroom(laad);
  const nood = useMemo(() => noodPerPersoon(lijst ?? []), [lijst]);
  const kwijt = fout !== null || (lijst !== null && !verbonden);
  async function oppakken(n: Nood) {
    setOppakFout(null);
    for (const m of n.meldingen.filter(x => x.status === 'Nieuw')) {
      try { await api.behandelen(m.id); }
      catch (e) { if ((e as ApiFout).status !== 409) setOppakFout((e as ApiFout).message); }
    }
    laad(); toonOpWerkplek(project, n.meldingen[0].id);
  }
  if (!nood.length && !kwijt && !oppakFout) return null;
  return (
    <div data-scherm-nood style={{ position: 'sticky', top: 0, zIndex: 60, background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      {kwijt && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', color: '#ff5f57', fontSize: 13 }}>
          <Icoon n="wifi_off" s={16} /><b>Verbinding kwijt</b><span style={{ color: '#e6e9ec' }}>Hulpknoppen komen op dit scherm nu niet binnen. Opnieuw verbinden gaat vanzelf.</span>
        </div>
      )}
      <NoodBalken nood={nood} nu={nu} kies={n => toonOpWerkplek(project, n.meldingen[0].id)} oppakken={oppakken} fout={oppakFout} />
    </div>
  );
}
