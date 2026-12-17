// Hero-demo: bodycam gaat aan → groot in de meldkamer → versterking uitzetten
// → spoedopdracht op de telefoon → "Ontvangen, ik ga" → onderweg + hashregel.
// Alleen demodata in de browser; niets gaat naar de server.
import { useRef, useState } from 'react';
import { DemoBadge, I, Logboek, mmss, useHashLog, useLooptijd } from './gedeeld';
import { Telefoon } from './Telefoon';

type Fase = 'rust' | 'live' | 'uitgezet' | 'wacht' | 'onderweg' | 'ter-plaatse';

const STATUS: Record<Fase, { tekst: string; kleur: string }> = {
  rust: { tekst: 'Rustig', kleur: 'grijs' },
  live: { tekst: 'Bodycam live', kleur: 'rood' },
  uitgezet: { tekst: 'Uitgezet · wacht op ontvangst', kleur: 'goud' },
  wacht: { tekst: 'Ontvangen · kan nog niet weg', kleur: 'goud' },
  onderweg: { tekst: 'Onderweg', kleur: 'groen' },
  'ter-plaatse': { tekst: 'Ter plaatse', kleur: 'groen' },
};

export function Sandbox() {
  const [fase, zetFase] = useState<Fase>('rust');
  const [start, zetStart] = useState<number | null>(null);
  const looptijd = useLooptijd(start);
  const log = useHashLog();
  const telefoon = useRef<HTMLDivElement>(null);

  const trigger = () => {
    if (fase !== 'rust') return;
    zetFase('live'); zetStart(Date.now());
    log.voegToe('Bodycam B-07 (Podium A) gestart door drager', 'rood');
  };
  const versterking = () => {
    zetFase('uitgezet');
    log.voegToe('Spoed uitgezet aan Team Noord: versterking Podium A', 'goud');
    // Op een telefoon staat de app-mockup onder de meldkamer: laat zien waar
    // de opdracht binnenkomt, anders lijkt er niets te gebeuren.
    if (window.matchMedia('(max-width: 559px)').matches) {
      requestAnimationFrame(() => telefoon.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    }
  };
  const ikGa = () => { zetFase('onderweg'); log.voegToe('Team Noord: ontvangen, onderweg', 'groen'); };
  const nogNiet = () => { zetFase('wacht'); log.voegToe('Team Noord: ontvangen, kan nog niet weg', 'goud'); };
  const terPlaatse = () => { zetFase('ter-plaatse'); log.voegToe('Team Noord ter plaatse bij Podium A', 'groen'); };
  const reset = () => { zetFase('rust'); zetStart(null); log.wis(); };

  const s = STATUS[fase];
  const live = fase !== 'rust';

  return (
    <div className="vp-sandbox" data-demo="hero">
      <div className="vp-sandbox-balk">
        <DemoBadge />
        <div className="vp-sandbox-knoppen">
          <button className="vp-trigger" onClick={trigger} disabled={live}>
            <I n="radio_button_checked" /> Test Bodycam-trigger
          </button>
          <button className="vp-reset" onClick={reset} disabled={!live} aria-label="Demo opnieuw beginnen">
            <I n="restart_alt" /> <span>Opnieuw</span>
          </button>
        </div>
      </div>

      <div className="vp-sandbox-raster">
        <section className="vp-mk" aria-label="Meldkamer (demo)">
          <header className="vp-mk-kop">
            <span className="vp-mk-titel"><I n="shield" s={16} /> Meldkamer op locatie · Zomerfeest <em>(demo)</em></span>
            <span className="vp-verbonden"><span aria-hidden="true" />Verbonden</span>
          </header>

          {live ? (
            <div className="vp-feed vp-feed-bodycam vp-feed-groot" role="img" aria-label="Live bodycambeeld van B-07 bij Podium A (nagebootst)">
              <div className="vp-feed-boven">
                <span className="vp-rec"><span aria-hidden="true" />LIVE · REC</span>
                <span className="vp-feed-timer" data-timer>{mmss(looptijd)}</span>
              </div>
              <div className="vp-feed-onder">
                <strong>Bodycam B-07</strong> · Podium A, linkerkant
              </div>
            </div>
          ) : (
            <div className="vp-mk-lijst">
              <div className="vp-mk-rij"><span className="vp-prio p3">P3</span><span>Glas op de vloer · Bar 2</span><span className="vp-chip grijs">Afgerond</span></div>
              <div className="vp-mk-rij"><span className="vp-prio p2">P2</span><span>Bezoeker onwel · EHBO-post</span><span className="vp-chip groen">Ter plaatse</span></div>
              <p className="vp-mk-hint">Geen open spoedmeldingen. Druk op <strong>Test Bodycam-trigger</strong>.</p>
            </div>
          )}

          <div className="vp-mk-actie">
            <span className={'vp-chip ' + s.kleur} data-status>{s.tekst}</span>
            {fase === 'live' && (
              <button className="vp-knop-mk" onClick={versterking}>Stuur direct versterking →</button>
            )}
          </div>
          <div className="vp-mk-log">
            <Logboek regels={log.regels} leeg="Logboek: nog niets vastgelegd." />
          </div>
        </section>

        <div ref={telefoon} className="vp-sandbox-tel">
        <Telefoon naam="Eva · Team Noord" label="SAK-app van een beveiliger (demo)">
          {fase === 'rust' || fase === 'live' ? (
            <div className="vp-app-leeg">
              <I n="task_alt" s={28} />
              <p>Geen open taken</p>
              <span>Je staat op Podium A</span>
            </div>
          ) : (
            <div className={'vp-app-taak' + (fase === 'uitgezet' ? ' vp-app-nieuw' : '')}>
              <span className="vp-app-label">SPOED · nieuwe opdracht</span>
              <strong>Versterking Podium A</strong>
              <p>Bodycam B-07 loopt. Ga naar de linkerkant van het podium.</p>
              {fase === 'uitgezet' && (
                <>
                  <button className="vp-app-knop" onClick={ikGa}>Ontvangen, ik ga</button>
                  <button className="vp-app-knop vp-app-knop-rustig" onClick={nogNiet}>Alleen ontvangen, ik kan nog niet weg</button>
                </>
              )}
              {fase === 'wacht' && <button className="vp-app-knop" onClick={ikGa}>Ik ga nu</button>}
              {fase === 'onderweg' && <button className="vp-app-knop" onClick={terPlaatse}>Ter plaatse</button>}
              {fase === 'ter-plaatse' && <p className="vp-app-klaar"><I n="check_circle" s={18} /> Ter plaatse gemeld</p>}
            </div>
          )}
        </Telefoon>
        </div>
      </div>
    </div>
  );
}
