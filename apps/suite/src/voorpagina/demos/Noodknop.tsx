// Tab 3: de fysieke noodknop met vier kleuren en wat de meldkamer dan ziet.
import { useState } from 'react';
import { DemoBadge, I, klok } from '../gedeeld';

const KNOPPEN = [
  { id: 'rood', naam: 'Spoed', kort: 'Direct rennen', uitleg: 'Hoogste prioriteit. Het dichtstbijzijnde team rent; de meldkamer kan direct de politie inschakelen.' },
  { id: 'oranje', naam: 'Assistentie', kort: 'Met spoed aanlopen', uitleg: 'Assistentie nodig. Het team komt met spoed, lopend in plaats van rennend.' },
  { id: 'groen', naam: 'Hulp', kort: 'Binnen ~15 minuten', uitleg: 'Hulp nodig, geen haast. Binnen ongeveer een kwartier is op tijd.' },
  { id: 'blauw', naam: 'EHBO', kort: 'EHBO of ambulance', uitleg: 'Medisch ongeval. EHBO gaat direct; de meldkamer schaalt op naar een ambulance als dat nodig is.' },
] as const;

export function DemoNoodknop() {
  const [gedrukt, zetGedrukt] = useState<{ id: (typeof KNOPPEN)[number]['id']; tijd: string } | null>(null);
  const k = gedrukt && KNOPPEN.find(x => x.id === gedrukt.id)!;

  return (
    <div className="vp-demo" data-demo="noodknop">
      <DemoBadge />
      <div className="vp-demo-twee">
        <div className="vp-knopkastje">
          <span className="vp-knopkastje-naam">Noodknop · Café De Kade, deur</span>
          <div className="vp-knopkastje-raster">
            {KNOPPEN.map(x => (
              <button key={x.id} className={'vp-fysiek vp-fysiek-' + x.id} aria-pressed={gedrukt?.id === x.id}
                      onClick={() => zetGedrukt({ id: x.id, tijd: klok() })}>
                <span className="vp-fysiek-dop" aria-hidden="true" />
                <strong>{x.naam}</strong><span>{x.kort}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="vp-donker vp-paneel" aria-live="polite">
          <div className="vp-paneel-kop"><I n="notifications_active" s={18} /> Meldkamer</div>
          {k ? (
            <div className={'vp-alarm vp-alarm-' + k.id}>
              <span className="vp-alarm-kop">{k.naam.toUpperCase()} · noodknop</span>
              <strong>Café De Kade · Havenkade 4 (voordeur)</strong>
              <p>{k.uitleg}</p>
              <span className="vp-klein-donker">Gedrukt om {gedrukt!.tijd} · locatie van de knop bekend</span>
            </div>
          ) : (
            <p className="vp-mk-hint">Druk op een van de vier knoppen. De meldkamer ziet meteen welke knop, waar en hoe laat.</p>
          )}
        </div>
      </div>
    </div>
  );
}
