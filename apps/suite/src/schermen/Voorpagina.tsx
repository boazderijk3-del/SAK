// Voorpagina van securityassistancekit.nl (Boaz, 15-12-2026): wat SAK is, met
// echte schermen, en bovenin één knop Inloggen. Pas na die klik kies je:
// tijdelijk (naam + pincode) of vast (e-mail, wachtwoord, authenticator).
// Alleen voor wie NIET is ingelogd; ingelogd is "/" de programmakeuze.
//
// Dit is ook wat Meta ziet naast de WhatsApp-weergavenaam
// "SAK Security Assistance Kit"; die naam staat daarom letterlijk in beeld.
// Licht, zoals de publieke site. De schermen zijn uit de e2e-tests, met
// testgegevens: geen echte namen of meldingen.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import schild from '../beeld/sak-schild-licht.svg';
import meldkamer from '../beeld/voorpagina/meldkamer.webp';
import uitgezet from '../beeld/voorpagina/meldkamer-uitgezet.webp';
import taak from '../beeld/voorpagina/mobiel-taak.webp';
import hulp from '../beeld/voorpagina/mobiel-hulp.webp';
import noodbalk from '../beeld/voorpagina/noodbalk.webp';
import gesprek from '../beeld/voorpagina/gesprek.webp';
import rapport from '../beeld/voorpagina/klantrapport.webp';
import { inchecken } from '../sak/api';
import { onthoudenDienstcode, vergeetDienstcode } from '../sak/dienstcode';
import '../stijl/voorpagina.css';

type Dienst = { code: string; project: string; opdrachtgever: string } | null;

type Onderdeel = {
  id: string; kop: string; tekst: string; punten: string[];
  beeld: { src: string; alt: string; telefoon?: boolean; extra?: { src: string; alt: string } };
};

const ONDERDELEN: Onderdeel[] = [
  {
    id: 'meldkamer', kop: 'Eén meldkamer voor alles wat binnenkomt',
    tekst: 'Meldingen van bezoekers, beveiligers en de portofoon komen in één lijst. De centralist neemt aan, zet een taak uit en volgt de taak tot hij is afgerond.',
    punten: ['Dubbele meldingen samenvoegen; vaker gemeld gaat hoger in de lijst', 'Elke stap met tijd vastgelegd, van binnen tot afgerond', 'Valt de verbinding weg, dan zie je dat meteen, niet een lege lijst'],
    beeld: { src: uitgezet, alt: 'De meldkamer van SAK: een melding is uitgezet en wacht op ontvangst' },
  },
  {
    id: 'app', kop: 'De app voor wie op de vloer staat',
    tekst: 'Beveiligers krijgen hun taak op de telefoon, bevestigen met één tik en sturen een kort verslag met foto terug.',
    punten: ['Werkt door als het bereik wegvalt en verstuurt later', 'Tijdelijke krachten checken in met naam en pincode', 'Einde shift met één knop, met de tijden in het rapport'],
    beeld: { src: taak, alt: 'De SAK-app op een telefoon met een nieuwe taak', telefoon: true },
  },
  {
    id: 'hulp', kop: 'Hulp vragen zonder te praten',
    tekst: 'Vaste hulpknoppen in de app, zoals spoed en EHBO. In de meldkamer verschijnt meteen een balk met wie het is en waar.',
    punten: ['Eén klik pakt alle signalen van één persoon op', 'Ook als het signaal pas later binnenkomt, zie je wanneer er gedrukt is'],
    beeld: { src: hulp, alt: 'De hulpknoppen in de SAK-app', telefoon: true, extra: { src: noodbalk, alt: 'De alarmbalk in de meldkamer' } },
  },
  {
    id: 'bezoekers', kop: 'Bezoekers melden, en je kunt terugpraten',
    tekst: 'Via een meldpagina met QR-code of via WhatsApp. De melding staat direct in de meldkamer, en de melder krijgt antwoord en een update als het is afgehandeld.',
    punten: ['Anoniem melden kan', 'Vaste antwoorden met knoppen, zodat het snel gaat'],
    beeld: { src: gesprek, alt: 'Het gesprek met een melder in de meldkamer, met vaste antwoorden' },
  },
  {
    id: 'rapport', kop: 'Achteraf laten zien wat er is gebeurd',
    tekst: 'Het beveiligingsrapport bouwt zichzelf op uit wat er echt is vastgelegd. De opdrachtgever krijgt een eigen rapport en kan live meekijken.',
    punten: ['Een apart klantrapport, zonder urenoverzicht', 'Geen verzonnen cijfers of risicoscores: alleen wat er is gebeurd'],
    beeld: { src: rapport, alt: 'Het klantrapport van SAK' },
  },
];

const STAPPEN: [string, string][] = [
  ['Melding binnen', 'Via de app, de meldpagina, WhatsApp of de portofoon.'],
  ['Uitgezet', 'De centralist stuurt de juiste mensen erop af.'],
  ['Ter plaatse', 'De beveiliger bevestigt en meldt wat hij aantreft.'],
  ['Afgerond', 'Met afloop en verslag, en het staat in het rapport.'],
];

export function Voorpagina() {
  // null = geen onthouden dienst, undefined = nog aan het nakijken.
  const [dienst, zetDienst] = useState<Dienst | undefined>(undefined);
  const keuze = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    document.title = 'SAK Security Assistance Kit';
    document.documentElement.classList.add('voorpagina');
    return () => document.documentElement.classList.remove('voorpagina');
  }, []);

  useEffect(() => {
    const code = onthoudenDienstcode();
    if (!code) { zetDienst(null); return; }
    inchecken.info(code)
      .then(i => zetDienst({ code, project: i.project, opdrachtgever: i.opdrachtgever }))
      // Code vervallen of onbekend: niet meer aanbieden. Een storing laat hem
      // staan; dan valt hij hier alleen weg, de volgende keer komt hij terug.
      .catch((e: { status?: number }) => { if (e.status === 404) vergeetDienstcode(); zetDienst(null); });
  }, []);

  const open = () => keuze.current?.showModal();
  const dicht = () => keuze.current?.close();

  return (
    <div className="vp">
      <header className="vp-kop">
        <div className="vp-breed vp-kop-binnen">
          <span className="vp-merk">
            <img src={schild} alt="" aria-hidden="true" width={24} height={28} />
            <span>SAK <span className="vp-merk-vol">Security Assistance Kit</span></span>
          </span>
          <nav className="vp-nav" aria-label="Op deze pagina">
            <a href="#meldkamer">Meldkamer</a>
            <a href="#app">App</a>
            <a href="#rapport">Rapportage</a>
          </nav>
          <button className="vp-knop vp-knop-klein" onClick={open}>Inloggen</button>
        </div>
      </header>

      <dialog ref={keuze} className="vp-keuze" aria-labelledby="vp-keuze-kop"
              onClick={e => { if (e.target === e.currentTarget) dicht(); }}>
        <div className="vp-keuze-binnen">
          <div className="vp-keuze-top">
            <h2 id="vp-keuze-kop">Inloggen</h2>
            <button className="vp-sluit" onClick={dicht} aria-label="Sluiten">×</button>
          </div>
          <div className="vp-keuze-optie">
            <h3>Ik werk een dienst mee</h3>
            <p>Tijdelijke medewerker: je logt in met je naam en een pincode van vijf cijfers.</p>
            {dienst === undefined ? null : dienst ? (
              <>
                <Link className="vp-knop" to={`/inchecken/${dienst.code}`}>Verder bij {dienst.project}</Link>
                <p className="vp-klein">{dienst.opdrachtgever}. Je vult alleen je naam en pincode in. <Link to="/inchecken">Andere dienst</Link></p>
              </>
            ) : (
              <>
                <Link className="vp-knop" to="/inchecken">Dienstcode invullen</Link>
                <p className="vp-klein">Of scan de QR-code bij de ingang: die opent meteen de goede dienst.</p>
              </>
            )}
          </div>
          <div className="vp-keuze-optie">
            <h3>Vaste medewerker of beheerder</h3>
            <p>Meldkamer, beheer en rapportage: met je e-mailadres, wachtwoord en de code uit je authenticator-app.</p>
            <Link className="vp-knop vp-knop-rustig" to="/inloggen">Inloggen met e-mail</Link>
          </div>
        </div>
      </dialog>

      <main>
        <section className="vp-held">
          <div className="vp-breed vp-held-binnen">
            <div>
              <p className="vp-eyebrow">SAK · Security Assistance Kit</p>
              <h1>De meldkamer en app voor beveiliging op evenementen</h1>
              <p className="vp-lead">
                SAK brengt meldkamer, beveiligers, bezoekers en opdrachtgever samen in één systeem.
                Je ziet wat er gebeurt terwijl het gebeurt, en achteraf kun je laten zien wat je hebt gedaan.
              </p>
              <a className="vp-knop vp-knop-rustig" href="#meldkamer">Bekijk wat SAK doet</a>
            </div>
            <div className="vp-held-beeld">
              <img className="vp-scherm" src={meldkamer} alt="De meldkamer van SAK" width={1440} height={900} />
              <img className="vp-scherm vp-telefoon vp-held-telefoon" src={taak} alt="De SAK-app op een telefoon" width={390} height={844} />
            </div>
          </div>
        </section>

        <section className="vp-zacht">
          <div className="vp-breed vp-blok">
            <h2>Zo loopt een melding</h2>
            <ol className="vp-stappen">
              {STAPPEN.map(([kop, tekst], i) => <li key={kop}><span>{i + 1}</span><strong>{kop}</strong>{tekst}</li>)}
            </ol>
          </div>
        </section>

        {ONDERDELEN.map((o, i) => (
          <section key={o.id} id={o.id} className={i % 2 ? 'vp-onderdeel vp-omgekeerd' : 'vp-onderdeel'}>
            <div className="vp-breed vp-onderdeel-binnen">
              <div className="vp-onderdeel-tekst">
                <h2>{o.kop}</h2>
                <p>{o.tekst}</p>
                <ul>{o.punten.map(p => <li key={p}>{p}</li>)}</ul>
              </div>
              <div className={'vp-onderdeel-beeld' + (o.beeld.telefoon ? ' vp-met-telefoon' : '') + (o.beeld.extra ? ' vp-met-extra' : '')}>
                {o.beeld.extra && <img className="vp-scherm" src={o.beeld.extra.src} alt={o.beeld.extra.alt} />}
                <img className={o.beeld.telefoon ? 'vp-scherm vp-telefoon' : 'vp-scherm'} src={o.beeld.src} alt={o.beeld.alt} />
              </div>
            </div>
          </section>
        ))}

        <section className="vp-slot">
          <div className="vp-breed vp-blok">
            <h2>Werk je met SAK?</h2>
            <p>Log in met je dienstcode of met je eigen account.</p>
            <button className="vp-knop" onClick={open}>Inloggen</button>
          </div>
        </section>
      </main>

      <footer className="vp-voet">
        <div className="vp-breed">
          SAK Security Assistance Kit. Gegevens staan op servers in de EU (Frankfurt). Voor bezoekers: <a href="https://veiliguit-veiligthuis.nl">Veilig Uit, Veilig Thuis</a>.
        </div>
      </footer>
    </div>
  );
}
