// Tab 4: een geweigerd ticket oplossen aan de poort, en de ontzeggingenlijst
// met automatische vervaldatum. Initialen in plaats van namen, ook in een demo.
import { useState } from 'react';
import { DemoBadge, I, klok } from '../gedeeld';

type Ontzegging = { id: string; wie: string; reden: string; tot: string; vervalt: string };
const ONTZEGGINGEN: Ontzegging[] = [
  { id: 'a', wie: 'R. de B.', reden: 'Geweld tegen beveiliging', tot: '14-03-2027', vervalt: 'over 87 dagen' },
  { id: 'b', wie: 'T. K.', reden: 'Drugs dealen', tot: '30-06-2027', vervalt: 'over 195 dagen' },
  { id: 'c', wie: 'M. v. D.', reden: 'Ontzegging voor dit evenement', tot: 'einde evenement', vervalt: 'vannacht 03:00' },
];

export function DemoPoort() {
  const [tab, zetTab] = useState<'ticket' | 'lijst'>('ticket');
  const [historie, zetHistorie] = useState(false);
  const [opgelost, zetOpgelost] = useState<string | null>(null);
  const [afgelopen, zetAfgelopen] = useState(false);

  return (
    <div className="vp-demo" data-demo="poort">
      <DemoBadge />
      <div className="vp-donker vp-paneel">
        <div className="vp-schakel" role="group" aria-label="Weergave">
          <button aria-pressed={tab === 'ticket'} onClick={() => zetTab('ticket')}><I n="qr_code_scanner" s={18} /> Ticketscan</button>
          <button aria-pressed={tab === 'lijst'} onClick={() => zetTab('lijst')}><I n="block" s={18} /> Ontzeggingen</button>
        </div>

        {tab === 'ticket' ? (
          <div className="vp-poort">
            <div className="vp-tellers" aria-label="Bezoekers (demo)">
              <div><span>Binnen</span><strong>1.284</strong></div>
              <div><span>Laatste 15 min</span><strong>+96</strong></div>
              <div><span>Ingang Oost</span><strong>Open</strong></div>
            </div>
            <div className={'vp-scan' + (opgelost ? ' ok' : '')}>
              <span className="vp-scan-kop">{opgelost ? 'DOORGELATEN' : 'GEWEIGERD'} · ticket 4821-XK</span>
              <strong>{opgelost ? 'Doorgelaten na controle' : 'Al gescand om 21:14'}</strong>
              <span className="vp-klein-donker">{opgelost ? `Om ${opgelost} door B-09, reden vastgelegd: eerder naar buiten gegaan, polsbandje gecontroleerd` : 'Ingang Oost · scanner B-04'}</span>
              {!opgelost && (
                <div className="vp-rij">
                  <button className="vp-knop-mk vp-knop-mk-rustig" aria-expanded={historie} onClick={() => zetHistorie(h => !h)}>Bekijk historie</button>
                  <button className="vp-knop-mk" onClick={() => zetOpgelost(klok().slice(0, 5))}>Los op &amp; laat door</button>
                </div>
              )}
            </div>
            {historie && (
              <ol className="vp-historie">
                <li><span>19:02</span>Online gekocht</li>
                <li><span>21:14</span>Gescand bij Ingang Oost (B-04)</li>
                <li><span>21:47</span>Uitgegaan bij Ingang Oost, polsbandje om</li>
                <li><span>22:03</span>Opnieuw aangeboden bij Ingang West</li>
              </ol>
            )}
          </div>
        ) : (
          <div className="vp-ontzeggingen">
            <ul>
              {ONTZEGGINGEN.filter(o => !(afgelopen && o.id === 'c')).map(o => (
                <li key={o.id}>
                  <strong>{o.wie}</strong><span>{o.reden}</span>
                  <span className="vp-klein-donker">tot {o.tot} · vervalt {o.vervalt}</span>
                </li>
              ))}
            </ul>
            {afgelopen
              ? <p className="vp-melding-ok"><I n="auto_delete" s={18} /> M. v. D. is automatisch van de lijst gehaald: het evenement is afgelopen.</p>
              : <button className="vp-knop-mk vp-knop-mk-rustig" onClick={() => zetAfgelopen(true)}>Spoel door naar na het evenement</button>}
          </div>
        )}
      </div>
    </div>
  );
}
