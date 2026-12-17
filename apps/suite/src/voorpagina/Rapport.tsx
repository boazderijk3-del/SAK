// Sectie 4: het eindrapport, met een voorbeeldrapport in een dialoog.
// Het voorbeeld is van een verzonnen evenement; dat staat er ook bij.
import { useEffect, useRef, useState } from 'react';
import { I, kortHash, sha256 } from './gedeeld';

const VERLOOP: [string, number, number, string][] = [
  ['19:00–21:00', 4, 0, 'Instroom; twee tassen geweigerd bij Ingang Oost'],
  ['21:00–23:00', 11, 2, 'Drukte bij Bar 2; één vechtpartij, binnen 3 min ter plaatse'],
  ['23:00–01:00', 9, 1, 'Bezoeker onwel bij EHBO-post, overgedragen aan ambulance'],
  ['01:00–03:00', 5, 0, 'Uitstroom; gevonden voorwerpen uitgegeven'],
];

const KNELPUNTEN = [
  'Bar 2: vier van de zes meldingen tussen 22:00 en 23:30. Advies: extra beveiliger op dat tijdvak.',
  'Nooduitgang West twee keer geblokkeerd door statafels; beide keren binnen 10 minuten vrijgemaakt.',
  'Toiletten achter: drie meldingen via WhatsApp, waarvan één anoniem.',
];

const TEKST = JSON.stringify({ VERLOOP, KNELPUNTEN });

export function Rapport({ vraagVoorbeeld }: { vraagVoorbeeld: () => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [hash, zetHash] = useState<string | null | undefined>(undefined);
  useEffect(() => { sha256(TEKST).then(zetHash); }, []);
  const dicht = () => dlg.current?.close();

  return (
    <div className="vp-breed vp-rapport">
      <div className="vp-rapport-tekst">
        <h2>Achteraf aantoonbaar laten zien wat er is gebeurd</h2>
        <ul className="vp-kernpunten">
          <li><I n="fingerprint" /><div><strong>Integriteit en chain of custody</strong> Elk bericht, tijdstempel en logregel krijgt een eigen digitale hash, gekoppeld aan de vorige. Zo is achteraf aantoonbaar dat er niets is gewijzigd, ook als politie of een rechter ernaar vraagt.</div></li>
          <li><I n="visibility" /><div><strong>Eigen klantrapport en live meekijken</strong> De opdrachtgever kijkt live mee en krijgt een eigen rapport, zonder urenoverzicht.</div></li>
          <li><I n="fact_check" /><div><strong>Alleen echte feiten</strong> Geen verzonnen cijfers of risicoscores. Alleen wat er echt is vastgelegd.</div></li>
        </ul>
        <button className="vp-knop" onClick={() => dlg.current?.showModal()}>Bekijk voorbeeld-eindrapport</button>
      </div>

      <button className="vp-rapport-kaart" onClick={() => dlg.current?.showModal()} aria-label="Open het voorbeeld-eindrapport">
        <span className="vp-rapport-kaart-kop"><span>Eindrapport</span><span className="vp-chip-licht">voorbeeld</span></span>
        <strong>Zomerfeest · zaterdag</strong>
        <span className="vp-rapport-cijfers"><span><b>29</b> meldingen</span><span><b>3</b> incidenten</span><span><b>0</b> open</span></span>
        <span className="vp-rapport-balken" aria-hidden="true">{VERLOOP.map(([t, n]) => <i key={t} style={{ height: n * 6 + 'px' }} />)}</span>
        <span className="vp-rapport-hash"><I n="verified" s={16} /> Hashketen intact</span>
      </button>

      <dialog ref={dlg} className="vp-modal" aria-labelledby="vp-rapport-kop" onClick={e => { if (e.target === e.currentTarget) dicht(); }}>
        <div className="vp-modal-binnen">
          <div className="vp-keuze-top">
            <h2 id="vp-rapport-kop">Voorbeeld-eindrapport</h2>
            <button className="vp-sluit" onClick={dicht} aria-label="Sluiten">×</button>
          </div>
          <p className="vp-klein">Geanonimiseerd voorbeeld van een verzonnen evenement, in de opbouw van een echt SAK-rapport.</p>

          <h3>Samenvatting</h3>
          <p>Zomerfeest, zaterdag 19:00 tot 03:00. 29 meldingen, waarvan 3 incidenten. Alle meldingen afgerond; geen open punten bij overdracht. Eén persoon overgedragen aan de ambulance, één ontzegging opgelegd.</p>

          <h3>Verloop</h3>
          <div className="vp-tabel-wrap">
            <table className="vp-tabel">
              <thead><tr><th>Tijdvak</th><th>Meldingen</th><th>Incidenten</th><th>Bijzonderheden</th></tr></thead>
              <tbody>{VERLOOP.map(([t, m, i, b]) => <tr key={t}><td>{t}</td><td>{m}</td><td>{i}</td><td>{b}</td></tr>)}</tbody>
            </table>
          </div>

          <h3>Terugkerende knelpunten</h3>
          <ul>{KNELPUNTEN.map(k => <li key={k}>{k}</li>)}</ul>

          <h3>Verificatie</h3>
          <div className="vp-verificatie">
            <p><I n="link" s={18} /> 214 logregels, elk met een SHA-256-hash over de regel en de vorige hash.</p>
            <p><I n="verified" s={18} /> Keten gecontroleerd bij het afsluiten: intact, geen regel gewijzigd of verwijderd.</p>
            <p className="vp-mono">Controlegetal van dit voorbeeld: {hash === undefined ? 'wordt berekend…' : hash ? kortHash(hash) : 'niet beschikbaar in deze browser'}</p>
          </div>

          <div className="vp-modal-acties">
            <button className="vp-knop vp-knop-oranje" onClick={() => { dicht(); vraagVoorbeeld(); }}>Vraag een eigen PDF-voorbeeld aan</button>
            <button className="vp-knop vp-knop-rustig" onClick={dicht}>Sluiten</button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
