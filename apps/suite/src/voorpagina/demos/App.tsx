// Tab 5: verdieping uit luchtdruk, en wat de app doet als het bereik wegvalt.
// Ongeveer 0,12 hPa per meter; een verdieping van 3,5 m is zo'n 0,42 hPa.
import { useState } from 'react';
import { DemoBadge, I } from '../gedeeld';
import { Telefoon } from '../Telefoon';

const VERDIEPINGEN = [
  { id: 2, naam: '+2', verschil: -0.84 },
  { id: 1, naam: '+1', verschil: -0.42 },
  { id: 0, naam: 'Begane grond', verschil: 0 },
  { id: -1, naam: 'Kelder', verschil: 0.42 },
];
const INGANG = 1013.21;

const hpa = (n: number) => n.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function DemoApp() {
  const [vd, zetVd] = useState(1);
  const [offline, zetOffline] = useState(false);
  const [wachtrij, zetWachtrij] = useState(0);
  const [verstuurd, zetVerstuurd] = useState(0);
  const [gedaan, zetGedaan] = useState<string[]>([]);
  const v = VERDIEPINGEN.find(x => x.id === vd)!;

  const tik = (taak: string) => {
    if (gedaan.includes(taak)) return;
    zetGedaan(g => [...g, taak]);
    if (offline) zetWachtrij(w => w + 1); else zetVerstuurd(s => s + 1);
  };
  const bereik = (uit: boolean) => {
    zetOffline(uit);
    if (!uit && wachtrij) { zetVerstuurd(s => s + wachtrij); zetWachtrij(0); }
  };

  return (
    <div className="vp-demo" data-demo="app">
      <DemoBadge />
      <div className="vp-demo-twee">
        <div className="vp-donker vp-paneel">
          <div className="vp-paneel-kop"><I n="layers" s={18} /> Verdieping uit luchtdruk</div>
          <div className="vp-gebouw">
            <div className="vp-gebouw-lagen" role="group" aria-label="Kies een verdieping">
              {VERDIEPINGEN.map(x => (
                <button key={x.id} aria-pressed={vd === x.id} onClick={() => zetVd(x.id)} className={x.id < 0 ? 'kelder' : undefined}>
                  <span>{x.naam}</span>
                  {vd === x.id && <span className="vp-gebouw-stip" aria-hidden="true" />}
                </button>
              ))}
            </div>
            <dl className="vp-baro" aria-live="polite">
              <div><dt>Luchtdruk toestel</dt><dd>{hpa(INGANG + v.verschil)} hPa</dd></div>
              <div><dt>Referentie bij de ingang</dt><dd>{hpa(INGANG)} hPa</dd></div>
              <div><dt>Verschil</dt><dd>{v.verschil > 0 ? '+' : v.verschil < 0 ? '−' : ''}{hpa(Math.abs(v.verschil))} hPa</dd></div>
              <div className="vp-baro-uitkomst"><dt>Meldkamer ziet</dt><dd>{v.naam}</dd></div>
            </dl>
          </div>
          <p className="vp-klein-donker">Samen met gps en de digitale vingerafdruk van het gebouw.</p>
        </div>

        <div className="vp-app-demo">
          <label className="vp-toggle">
            <input type="checkbox" checked={offline} onChange={e => bereik(e.target.checked)} />
            <span aria-hidden="true" />Simuleer wegvallend bereik
          </label>
          <Telefoon naam="Sam · Team Zuid" label="SAK-app bij wegvallend bereik (demo)"
                    balk={offline
                      ? <div className="vp-tel-offline" role="status"><I n="cloud_off" s={16} /> Geen verbinding. Je taken staan op dit toestel; wat je doet gaat mee zodra er bereik is.</div>
                      : <div className="vp-tel-online" role="status"><I n="cloud_done" s={16} /> Verbonden{verstuurd ? ` · ${verstuurd} verstuurd` : ''}</div>}>
            <ul className="vp-app-taken">
              {['Ronde nooduitgangen +1', 'Controle garderobe', 'Hek parkeerterrein sluiten'].map(t => (
                <li key={t}>
                  <span>{t}</span>
                  <button onClick={() => tik(t)} disabled={gedaan.includes(t)}>{gedaan.includes(t) ? 'Gedaan' : 'Afvinken'}</button>
                </li>
              ))}
            </ul>
            {wachtrij > 0 && <p className="vp-app-wachtrij">{wachtrij} wacht op verbinding</p>}
          </Telefoon>
        </div>
      </div>
    </div>
  );
}
