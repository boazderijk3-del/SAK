// Live beeld naar de meldkamer met één knop (Boaz 24-12-2026: "als je een personeels account
// heb dan moet je met 1 knop kunnen gaan streamen"). Geen bron, geen link: SAK maakt bij elke
// start een eigen telefoonbron met een verse sleutel (beeld.py, zelf_starten).
// De twee knoppen zijn de vraag om de microfoon (bij elke start); één tik en hij zendt.
// Staat beeld uit voor het evenement, dan staat deze kaart er niet.
import { useEffect, useState } from 'react';
import { beeld } from './beeld-api';
import { Zender } from './BeeldZenden';

const GOUD = '#f2b33d', GRIJS = '#8a949e', ROOD = '#ff5f57';

export function BeeldKnop({ projectId }: { projectId: string | undefined }) {
  const [stand, setStand] = useState<{ aan: boolean; kan: boolean; waarom: string | null } | null>(null);
  const [zend, setZend] = useState<{ microfoon: boolean; geluidMag: boolean } | null>(null);
  useEffect(() => {
    if (!projectId) return;
    let weg = false;
    const laad = () => beeld.mijn().then(x => { if (!weg) setStand(x.evenementen.find(e => e.projectId === projectId) ?? null); }).catch(() => {});
    laad();
    const t = setInterval(laad, 30000);
    return () => { weg = true; clearInterval(t); };
  }, [projectId]);
  if (!projectId || !stand?.aan) return null;
  if (zend) return (
    <div data-zelf-zenden style={{ position: 'fixed', inset: 0, zIndex: 50, background: '#0a0c0e', color: '#e6e9ec', overflowY: 'auto', padding: 16 }}>
      <div style={{ font: "700 15px Barlow, sans-serif", color: GOUD, marginBottom: 10 }}>Live beeld naar de meldkamer</div>
      <Zender meteen={zend.microfoon} geluidMag={zend.geluidMag} klaar={() => setZend(null)}
        verbind={async () => { const x = await beeld.zelf(projectId); return { whip: x.whip, sleutel: x.sleutel, geluid: x.geluid }; }} />
    </div>
  );
  const knop = { flex: 1, minHeight: 56, border: 0, padding: '10px 8px', fontSize: 16, fontWeight: 700, cursor: 'pointer' } as const;
  return (
    <div className="sak-kaart" data-beeld-knop style={{ padding: 12, border: '1px solid #2c343c', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', color: GRIJS }}>Live beeld naar de meldkamer</div>
      {stand.kan ? (
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setZend({ microfoon: true, geluidMag: true })} style={{ ...knop, background: GOUD, color: '#0a0c0e' }}>Live met geluid</button>
          <button onClick={() => setZend({ microfoon: false, geluidMag: true })} style={{ ...knop, background: 'transparent', color: GOUD, border: `2px solid ${GOUD}` }}>Live zonder geluid</button>
        </div>
      ) : <div style={{ fontSize: 14, color: ROOD }}>Kan nu niet: {stand.waarom}</div>}
    </div>
  );
}
