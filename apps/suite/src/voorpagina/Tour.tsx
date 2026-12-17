// Systeem-tour: vijf tabbladen, elk met korte uitleg en een eigen demo.
// Tabbladen volgens het ARIA-patroon: pijltjes wisselen, Tab gaat naar de inhoud.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { I } from './gedeeld';
import { DemoIntake } from './demos/Intake';
import { DemoBeeld } from './demos/Beeld';
import { DemoNoodknop } from './demos/Noodknop';
import { DemoPoort } from './demos/Poort';
import { DemoApp } from './demos/App';

type Tab = { id: string; icoon: string; kort: string; kop: string; tekst: string; punten: string[]; demo: () => ReactNode };

const TABS: Tab[] = [
  {
    id: 'intake', icoon: 'settings_voice', kort: 'AI-intake & porto-log', kop: 'Elke melding komt binnen, langs elke weg',
    tekst: 'Meldingen komen in één lijst in de meldkamer, waar ze ook vandaan komen. De AI zet een voorstel klaar; de centralist beslist.',
    punten: [
      'WhatsApp: de AI maakt er een melding van en de melder krijgt automatisch statusupdates',
      'Publieke meldpagina via QR-code, ook anoniem',
      'Eigen telefoonlijn voor het evenement',
      'Mond-op-mond: beveiligers voeren in vanaf de vloer',
      'Live porto-log: het lokale portofoonverkeer uitgeschreven, met tijd',
    ],
    demo: () => <DemoIntake />,
  },
  {
    id: 'beeld', icoon: 'videocam', kort: 'Live beeld & drone', kop: 'Meekijken op het moment dat het ertoe doet',
    tekst: 'Een beveiliger drukt op de opnameknop van de bodycam en het beeld staat direct groot in de meldkamer op locatie. De centralist ziet wat er speelt, een paar honderd meter verderop.',
    punten: [
      'Bodycams op trigger: knop in = beeld in de meldkamer',
      'Vaste en mobiele camera’s in hetzelfde scherm',
      'Droneteam voor de periferie en directe luchtsteun bij calamiteiten',
    ],
    demo: () => <DemoBeeld />,
  },
  {
    id: 'noodknop', icoon: 'emergency', kort: 'Noodknop met 4 knoppen', kop: 'Eén knop, en iedereen weet wat er nodig is',
    tekst: 'Een fysieke noodknop voor portiers en horecaondernemers, gekoppeld aan de meldkamer en ingericht voor een directe lijn naar de politie. Voor stadsbrede evenementen en uitgaansgebieden.',
    punten: [
      'Rood · Spoed: direct rennen, hoogste prioriteit',
      'Oranje · Assistentie: met spoed aanlopen, lopen in plaats van rennen',
      'Groen · Hulp: geen haast, binnen ongeveer 15 minuten',
      'Blauw · EHBO: medisch, direct EHBO of opschalen naar een ambulance',
    ],
    demo: () => <DemoNoodknop />,
  },
  {
    id: 'poort', icoon: 'qr_code_scanner', kort: 'Poort, tickets & ontzeggingen', kop: 'Toegang door de mensen die er toch al staan',
    tekst: 'Online kaartverkoop en scannen door de beveiliging, die toch al ID en tassen controleert. Zie direct waarom een ticket weigert en los het ter plekke op.',
    punten: [
      'Geen apart scanpersoneel nodig',
      'Live bezoekersaantallen en instroom in de meldkamer',
      'Meldingen over dezelfde persoon in één dossier, met sancties',
      'Ontzeggingen zichtbaar bij de deur; na afloop van de termijn automatisch van de lijst, zodat niets langer blijft staan dan nodig',
    ],
    demo: () => <DemoPoort />,
  },
  {
    id: 'app', icoon: 'smartphone', kort: 'App & apparatuur', kop: 'Op je eigen telefoon, tot op de verdieping',
    tekst: 'SAK draait op eigen apparatuur. Onze kant-en-klare apparatuur is een optie, geen voorwaarde.',
    punten: [
      'Android-app beschikbaar; iOS en Windows in ontwikkeling',
      'Verdieping uit luchtdruk, gps en de digitale vingerafdruk van het gebouw',
      'Werkt door zonder bereik en verstuurt later',
      'Tijdelijke krachten checken in met naam en pincode; einde shift met één knop',
    ],
    demo: () => <DemoApp />,
  },
];

export function Tour() {
  const [actief, zetActief] = useState(0);
  const knoppen = useRef<(HTMLButtonElement | null)[]>([]);

  const toets = (e: KeyboardEvent) => {
    const stap = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const naar = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : stap ? (actief + stap + TABS.length) % TABS.length : -1;
    if (naar < 0) return;
    e.preventDefault();
    zetActief(naar);
    knoppen.current[naar]?.focus();
  };

  const t = TABS[actief];
  return (
    <div className="vp-tour">
      <div className="vp-tabs" role="tablist" aria-label="Onderdelen van SAK" onKeyDown={toets}>
        {TABS.map((x, i) => (
          <button key={x.id} ref={el => { knoppen.current[i] = el; }} role="tab" id={'vp-tab-' + x.id}
                  aria-selected={i === actief} aria-controls={'vp-paneel-' + x.id} tabIndex={i === actief ? 0 : -1}
                  onClick={() => zetActief(i)}>
            <I n={x.icoon} s={20} /><span>{x.kort}</span>
          </button>
        ))}
      </div>
      <div className="vp-tab-paneel" role="tabpanel" id={'vp-paneel-' + t.id} aria-labelledby={'vp-tab-' + t.id}>
        {/* Drie stukken in een raster: op een telefoon staat de demo direct
            onder de inleiding, de opsomming erna; breed staat de demo rechts. */}
        <div className="vp-tab-tekst">
          <h3>{t.kop}</h3>
          <p>{t.tekst}</p>
        </div>
        <div className="vp-tab-demo" key={t.id}>{t.demo()}</div>
        <ul className="vp-tab-punten">{t.punten.map(p => <li key={p}>{p}</li>)}</ul>
      </div>
    </div>
  );
}
