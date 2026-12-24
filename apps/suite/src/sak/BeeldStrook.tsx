// In de meldkamer: een bodycam (of drone, telefoon) die live gaat staat hier in goud
// tot een mens keek (regel 4), en een dode mediadienst staat er in rood (regel 2).
// Staat beeld uit voor dit evenement, of mag deze rol het niet zien, dan niets.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { beeld, SOORTICOON, type Beeld } from './beeld-api';

const GOUD = '#f2b33d', ROOD = '#ff5f57';
const icoon = (n: string) => <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: 17, lineHeight: 1, fontFeatureSettings: "'liga'" }}>{n}</span>;
const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// `mobiel`: in de mobiele meldkamer staat er ook een rustige regel "Beeld" zolang beeld aan staat,
// zodat je er komt zonder dat er iets live is; en de pagina Beeld wijst terug naar de mobiele meldkamer.
export function BeeldStrook({ project, mobiel = false }: { project: string; mobiel?: boolean }) {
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
  // Opslaan stokt of de schijf van de beeldserver is bijna vol: rood, ook als niemand kijkt.
  const stokt = kwijt ? [] : stand.bronnen.filter(b => b.actief && b.opslag === 'stokt');
  const krap = stand.mediadienst.stand === 'ok' && stand.mediadienst.schijf === 'krap';
  const naar = (extra = '') => `/sak/beeld?project=${project}${extra}${mobiel ? '&van=mobiel' : ''}`;
  const aantalLive = stand.bronnen.filter(b => b.actief && b.live).length;
  if (!live.length && !kwijt && !stokt.length && !krap && !mobiel) return null;
  return (
    <div aria-label="Camerabeeld" style={{ display: 'flex', flexDirection: 'column' }}>
      {kwijt && (
        <Link to={naar()} data-strook-beeld-kwijt role="alert"
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, color: '#e6e9ec', textDecoration: 'none', fontSize: 13 }}>
          {icoon('videocam_off')}<span><b>Beeld kwijt:</b> de mediadienst antwoordt niet. Camera's en bodycams komen nu niet binnen.</span>
        </Link>
      )}
      {(stokt.length > 0 || krap) && (
        <Link to={naar()} data-strook-opslag role="alert"
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, color: '#e6e9ec', textDecoration: 'none', fontSize: 13 }}>
          {icoon('save')}<span><b>Opslaan stokt:</b> {stokt.length ? `${stokt.map(b => b.naam).join(', ')} ${stokt.length === 1 ? 'wordt' : 'worden'} nu niet bewaard.` : ''}{krap ? ' De schijf van de beeldserver is bijna vol.' : ''}</span>
        </Link>
      )}
      {live.map(b => (
        <Link key={b.id} to={naar(`&bron=${b.id}`)} data-strook-beeld={b.naam}
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: 'rgba(242,179,61,.12)', borderBottom: `1px solid ${GOUD}`, color: '#e6e9ec', textDecoration: 'none', fontSize: 13 }}>
          <span style={{ color: GOUD }}>{icoon(SOORTICOON[b.soort])}</span>
          <span style={{ flex: 1 }}><b>{b.naam} live</b>{b.roepnaam || b.drager ? `, ${[b.roepnaam, b.drager].filter(Boolean).join(' · ')}` : ''}{b.positie ? ` (${b.positie})` : ''}{b.liveSinds ? ` · ${tijd(b.liveSinds)}` : ''}</span>
          <span style={{ color: GOUD, fontWeight: 700 }}>Bekijk</span>
        </Link>
      ))}
      {mobiel && !kwijt && (
        <Link to={naar()} data-beeld-mobiel
          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', border: '1px solid #2c343c', color: '#e6e9ec', textDecoration: 'none', fontSize: 15, minHeight: 44 }}>
          {icoon('videocam')}<span style={{ flex: 1 }}>Beeld · {aantalLive === 0 ? 'nu zendt niemand' : aantalLive === 1 ? '1 bron live' : `${aantalLive} bronnen live`}</span>
          <span style={{ color: '#8a949e' }}>Camera's en opnames ›</span>
        </Link>
      )}
    </div>
  );
}
