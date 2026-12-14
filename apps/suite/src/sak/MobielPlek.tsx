// Locatie bij de hulpknop (Boaz 13-12-2026). Bij elke hulpknop gaat de GPS-plek mee,
// maar alleen als de telefoon dat al mag: de toestemming vragen we hier, op een rustig
// moment, en nooit pas als iemand op Spoed drukt.
//
// Standen (regel 2): aan (niets te zien, of een groen regeltje op Taken), nog niet
// gevraagd (gouden balk met knop), geweigerd (gouden balk met hoe het terug aan kan),
// kan niet (zeggen dat de meldkamer dan alleen de post ziet).
import { useEffect, useState } from 'react';
import { inDeApp, locatieToestemming, vraagLocatie, type Toestemming } from './sensoren';

const GOUD = '#f2b33d', GROEN = '#4fd18b';

export function LocatieKnop({ volledig }: { volledig: boolean }) {
  const [stand, setStand] = useState<Toestemming | 'laden' | 'vraagt'>('laden');
  useEffect(() => { void locatieToestemming().then(setStand); }, []);

  if (stand === 'laden' || stand === 'onbekend') return null;
  if (stand === 'granted') return volledig ? (
    <div data-locatie="aan" style={{ fontSize: 13, color: GROEN }}>● Locatie bij de hulpknop staat aan (alleen op het moment dat je drukt)</div>
  ) : null;

  const app = inDeApp();
  const geweigerd = stand === 'denied';
  return (
    <div role="region" aria-label="Locatie bij de hulpknop" data-locatie={geweigerd ? 'geweigerd' : 'uit'} className="sak-kaart"
      style={{ border: `1px solid ${GOUD}`, background: 'rgba(242,179,61,.08)', padding: '8px 8px 8px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 180px', fontSize: 14, lineHeight: 1.35 }}>
        {geweigerd
          ? (app ? 'Locatie is geweigerd. Zet hem aan bij Instellingen → Apps → SAK → Toestemmingen → Locatie, dan ziet de meldkamer waar je bent als je om hulp vraagt.'
                 : 'Locatie is geweigerd. Zet hem aan bij het slotje of ⋮ → Site-instellingen → Locatie, dan ziet de meldkamer waar je bent als je om hulp vraagt.')
          : 'Zet locatie aan: dan ziet de meldkamer waar je bent als je om hulp vraagt. Alleen op dat moment, nooit tussendoor.'}
      </div>
      {!geweigerd && (
        <button disabled={stand === 'vraagt'} onClick={async () => { setStand('vraagt'); setStand(await vraagLocatie()); }}
          style={{ minHeight: 44, border: 0, background: GOUD, color: '#0a0c0e', cursor: 'pointer', fontSize: 15, fontWeight: 700, padding: '0 14px' }}>
          Locatie aanzetten
        </button>
      )}
    </div>
  );
}
