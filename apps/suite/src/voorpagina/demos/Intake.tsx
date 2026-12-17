// Tab 1: porto-log met een AI-voorstel, en een WhatsApp-update naar de melder.
// In SAK zet de AI alleen een voorstel klaar; de centralist beslist.
import { useState } from 'react';
import { DemoBadge, I } from '../gedeeld';

const PORTO: [string, string, string][] = [
  ['22:39:58', 'MK', 'Team Noord, stand van zaken bij de ingang?'],
  ['22:40:06', 'Team Noord', 'Rustig, rij van ongeveer twintig man.'],
  ['22:41:12', 'B-12', 'MK, B-12. Duwen bij bar twee, twee man, wordt fysiek.'],
  ['22:41:19', 'MK', 'Begrepen B-12, blijf erbij.'],
];

export function DemoIntake() {
  const [uitgezet, zetUitgezet] = useState(false);
  const [updates, zetUpdates] = useState(0);
  const UPDATES = ['Dank voor je melding. Er is een beveiliger onderweg.', 'Je melding is afgehandeld. Dank je wel.'];

  return (
    <div className="vp-demo" data-demo="intake">
      <DemoBadge />
      <div className="vp-demo-twee">
        <div className="vp-donker vp-paneel">
          <div className="vp-paneel-kop"><I n="settings_voice" s={18} /> Porto-log · kanaal 1 <em>(uitgeschreven)</em></div>
          <ol className="vp-porto">
            {PORTO.map(([t, wie, tekst]) => (
              <li key={t}><span className="vp-log-tijd">{t}</span><strong>{wie}</strong><span>{tekst}</span></li>
            ))}
          </ol>
          <div className={'vp-voorstel' + (uitgezet ? ' klaar' : '')}>
            <span className="vp-voorstel-label"><I n="auto_awesome" s={16} /> AI-voorstelmelding</span>
            <strong>Vechtpartij · Bar 2 · 2 personen</strong>
            <span className="vp-klein-donker">Prioriteit 2 voorgesteld · bron: porto 22:41:12 (B-12)</span>
            {uitgezet
              ? <span className="vp-chip groen">Uitgezet aan Team Noord</span>
              : <button className="vp-knop-mk" onClick={() => zetUitgezet(true)}>Zet uit bij team</button>}
          </div>
        </div>

        <div className="vp-donker vp-paneel">
          <div className="vp-paneel-kop"><I n="chat" s={18} /> WhatsApp · melder</div>
          <div className="vp-chat">
            <p className="vp-bel vp-bel-in">Er ligt iemand op de grond bij de toiletten achter.<span>22:42</span></p>
            <p className="vp-bel vp-bel-uit vp-bel-auto">Ontvangen. Je melding staat in de meldkamer.<span>22:42 · automatisch</span></p>
            {UPDATES.slice(0, updates).map(u => <p key={u} className="vp-bel vp-bel-uit">{u}<span>zojuist</span></p>)}
          </div>
          <button className="vp-knop-mk vp-knop-wa" onClick={() => zetUpdates(u => Math.min(u + 1, UPDATES.length))} disabled={updates >= UPDATES.length}>
            {updates === 0 ? 'Stuur statusupdate: onderweg' : updates === 1 ? 'Stuur statusupdate: afgehandeld' : 'Melder is bijgewerkt'}
          </button>
        </div>
      </div>
    </div>
  );
}
