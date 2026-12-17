// Sectie 5 (checklist) en 6 (de vier pakketten).
import { I } from './gedeeld';

export const PAKKETTEN = [
  {
    id: 'Pakket 1: Software', nummer: 1, naam: 'SAK Software', voor: 'Voor beveiligingsbedrijven en organisaties die hun eigen meldkamer draaien.',
    in: ['Je draait met SAK je eigen meldkamer, voor directe aansturing binnen je eigen operatie', 'De app voor je beveiligers en het eindrapport', 'Publieke meldpagina met QR-code', 'Werkt op eigen apparatuur; dedicated apparatuur optioneel'],
    optie: 'Optioneel, met meerprijs vanwege verbruikskosten: WhatsApp-koppeling, telefoonlijn voor het evenement, live porto-log.',
    knop: 'Kies dit pakket',
  },
  {
    id: 'Pakket 2: + Centralisten', nummer: 2, naam: 'SAK + Centralisten', voor: 'Voor strakke regie zonder van vaste beveiliger te wisselen.',
    in: ['Alles uit Pakket 1', 'Ervaren centralisten in de meldkamer op locatie: vanuit onze commandowagen of een post op of naast het terrein', 'Getraind in het aansturen van teams in drukke, hectische omgevingen'],
    knop: 'Kies dit pakket', uitgelicht: 'Aanbevolen instap',
  },
  {
    id: 'Pakket 3: + Specialisten', nummer: 3, naam: 'SAK + Specialisten', voor: 'Modulair opschalen waar je versterking nodig hebt.',
    in: ['Alles uit Pakket 2', 'Losse diensten naar keuze: verkeersregelaars, ticketscanners en gastenlijstbeheer', 'Ons droneteam voor de periferie'],
    knop: 'Kies dit pakket',
  },
  {
    id: 'Pakket 4: Volledige Productie', nummer: 4, naam: 'Volledige Productie', voor: 'Eén aanspreekpunt voor veiligheid en service op en om het evenement.',
    in: ['Levering én aansturing van beveiliging en toegang', 'Verkeersregelaars, EHBO en de meldkamer op locatie', 'Drone en noodknoppen'],
    knop: 'Vraag demo aan',
  },
] as const;

export type PakketId = (typeof PAKKETTEN)[number]['id'];

export function Pakketten({ kies }: { kies: (p: PakketId) => void }) {
  return (
    <div className="vp-breed vp-blok">
      <p className="vp-eyebrow">Pakketten</p>
      <h2>Begin met software, of laat de hele keten regelen</h2>
      <p className="vp-intro">Je vaste beveiligingspartner hoeft niet weg. Je kiest zelf hoeveel SAK erbij komt.</p>
      <div className="vp-pakketten">
        {PAKKETTEN.map(p => (
          <article key={p.id} className={'vp-pakket' + ('uitgelicht' in p ? ' vp-pakket-uit' : '')} aria-labelledby={'vp-pk-' + p.nummer}>
            {'uitgelicht' in p && <span className="vp-pakket-badge">{p.uitgelicht}</span>}
            <span className="vp-pakket-nr">Pakket {p.nummer}</span>
            <h3 id={'vp-pk-' + p.nummer}>{p.naam}</h3>
            <p className="vp-pakket-voor">{p.voor}</p>
            <ul>{p.in.map(x => <li key={x}><I n="check" s={18} />{x}</li>)}</ul>
            {'optie' in p && <p className="vp-pakket-optie">{p.optie}</p>}
            <button className={'vp-knop ' + ('uitgelicht' in p ? 'vp-knop-oranje' : 'vp-knop-rustig')} onClick={() => kies(p.id)}
                    aria-label={`${p.knop}: Pakket ${p.nummer}, ${p.naam}`}>{p.knop}</button>
          </article>
        ))}
      </div>
      <p className="vp-pakketten-balk"><I n="description" /> In alle vier de pakketten inbegrepen: één strak gedocumenteerd eindrapport met het volledige verloop van je evenement.</p>
    </div>
  );
}

const PRAKTIJK: [string, string, string][] = [
  ['warning', 'Onveilige situaties', 'Losse kabels, gladde vloeren of geblokkeerde nooduitgangen direct loggen en laten oplossen.'],
  ['inventory_2', 'Gevonden voorwerpen', 'Eén centrale fotolijst voor het hele terrein, met vastgelegde uitgifte aan de eigenaar.'],
  ['groups', 'Externe teams via WhatsApp', 'Stuur ook techniek, bar of schoonmaak aan; melders krijgen automatisch updates.'],
  ['call_merge', 'Dubbele meldingen samenvoegen', 'Vaker gemeld wordt gebundeld en stijgt vanzelf in prioriteit.'],
  ['devices', 'Geen verplichte hardware', 'Direct op eigen telefoons en laptops, of huur onze apparatuur erbij.'],
  ['dns', 'EU-hosting (Frankfurt)', 'Alle gegevens staan op servers in de Europese Unie.'],
];

export function Praktijk() {
  return (
    <div className="vp-breed vp-blok">
      <h2>Gebouwd voor de praktijk</h2>
      <ul className="vp-praktijk">
        {PRAKTIJK.map(([icoon, kop, tekst]) => (
          <li key={kop}><I n={icoon} s={22} /><div><strong>{kop}</strong><span>{tekst}</span></div></li>
        ))}
      </ul>
    </div>
  );
}
