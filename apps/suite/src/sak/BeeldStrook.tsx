// In de meldkamer: een bodycam (of drone, telefoon) die live gaat staat hier in goud
// tot een mens keek (regel 4), en een dode mediadienst staat er in rood (regel 2).
// Staat beeld uit voor dit evenement, of mag deze rol het niet zien, dan niets.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { beeld, SOORTICOON, type Beeld } from './beeld-api';

const GOUD = '#f2b33d', ROOD = '#ff5f57';
const icoon = (n: string) => <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: 17, lineHeight: 1, fontFeatureSettings: "'liga'" }}>{n}</span>;
const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function BeeldStrook({ project }: { project: string }) {
  const [stand, setStand] = useState<Beeld | null>(null);
  useEffect(() => {
    let weg = false;
    const laad = () => beeld.overzicht(project).then(x => { if (!weg) setStand(x); }).catch(() => { if (!weg) setStand(null); });
    laad();
    const t = setInterval(() => { if (document.visibilityState === 'visible') laad(); }, 4000);
    return () => { weg = true; clearInterval(t); };
  }, [project]);
  if (!stand?.aan) return null;
  const live = stand.bronnen.filter(b => b.actief && b.live && !b.gezien && b.soort !== 'vast');
  const kwijt = stand.mediadienst.stand === 'kwijt';
  if (!live.length && !kwijt) return null;
  return (
    <div aria-label="Camerabeeld" style={{ display: 'flex', flexDirection: 'column' }}>
      {kwijt && (
        <Link to={`/sak/beeld?project=${project}`} data-strook-beeld-kwijt role="alert"
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, color: '#e6e9ec', textDecoration: 'none', fontSize: 13 }}>
          {icoon('videocam_off')}<span><b>Beeld kwijt:</b> de mediadienst antwoordt niet. Camera's en bodycams komen nu niet binnen.</span>
        </Link>
      )}
      {live.map(b => (
        <Link key={b.id} to={`/sak/beeld?project=${project}&bron=${b.id}`} data-strook-beeld={b.naam}
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: 'rgba(242,179,61,.12)', borderBottom: `1px solid ${GOUD}`, color: '#e6e9ec', textDecoration: 'none', fontSize: 13 }}>
          <span style={{ color: GOUD }}>{icoon(SOORTICOON[b.soort])}</span>
          <span style={{ flex: 1 }}><b>{b.naam} live</b>{b.roepnaam || b.drager ? `, ${[b.roepnaam, b.drager].filter(Boolean).join(' · ')}` : ''}{b.positie ? ` (${b.positie})` : ''}{b.liveSinds ? ` · ${tijd(b.liveSinds)}` : ''}</span>
          <span style={{ color: GOUD, fontWeight: 700 }}>Bekijk</span>
        </Link>
      ))}
    </div>
  );
}
