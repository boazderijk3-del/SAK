// Tab 2: schakelen tussen bodycam, vaste camera en drone. Het "beeld" is
// getekend met CSS: geen stockfoto's, geen echte opnamen.
import { useState } from 'react';
import { DemoBadge, I, mmss, useLooptijd } from '../gedeeld';

const BRONNEN = [
  { id: 'bodycam', naam: 'Bodycam Podium A', icoon: 'videocam', status: 'LIVE · REC', regel: 'B-07 · opname gestart met de knop op de camera' },
  { id: 'vast', naam: 'Vaste Camera Hoofdingang', icoon: 'photo_camera', status: 'LIVE', regel: 'Hoofdingang · instroom zichtbaar' },
  { id: 'drone', naam: 'Drone Periferie (Noordzijde)', icoon: 'flight', status: 'LIVE · IN DE LUCHT', regel: 'Droneteam · periferie noordzijde, hek en parkeerterrein' },
] as const;

export function DemoBeeld() {
  const [bron, zetBron] = useState<(typeof BRONNEN)[number]['id']>('bodycam');
  const [start] = useState(() => Date.now());
  const t = useLooptijd(start);
  const b = BRONNEN.find(x => x.id === bron)!;

  return (
    <div className="vp-demo" data-demo="beeld">
      <DemoBadge />
      <div className="vp-donker vp-paneel">
        <div className="vp-bronnen" role="group" aria-label="Kies een beeldbron">
          {BRONNEN.map(x => (
            <button key={x.id} aria-pressed={bron === x.id} onClick={() => zetBron(x.id)}>
              <I n={x.icoon} s={18} /> {x.naam}
            </button>
          ))}
        </div>
        <div className={'vp-feed vp-feed-' + bron} role="img" aria-label={b.naam + ' (nagebootst beeld)'}>
          <div className="vp-feed-boven">
            <span className="vp-rec"><span aria-hidden="true" />{b.status}</span>
            <span className="vp-feed-timer">{mmss(t)}</span>
          </div>
          {bron === 'drone' && <div className="vp-feed-kruis" aria-hidden="true" />}
          <div className="vp-feed-onder"><strong>{b.naam}</strong> · {b.regel}</div>
        </div>
      </div>
    </div>
  );
}
