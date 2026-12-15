// Voorpagina van securityassistancekit.nl (Boaz, 15-12-2026): wat SAK is, en de
// weg naar binnen voor medewerkers. Alleen voor wie NIET is ingelogd; wie wel
// is ingelogd krijgt op "/" de programmakeuze, zoals altijd.
//
// Deze pagina is ook wat Meta ziet naast de WhatsApp-weergavenaam
// "SAK Security Assistance Kit". Die naam staat daarom letterlijk in beeld.
// Licht, zoals de publieke site: wie hier komt, is (nog) geen centralist.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import schild from '../beeld/sak-schild-licht.svg';
import { inchecken } from '../sak/api';
import { onthoudenDienstcode, vergeetDienstcode } from '../sak/dienstcode';
import '../stijl/voorpagina.css';

const ONDERDELEN: [string, string][] = [
  ['Meldkamer', 'Alle meldingen op één scherm, live. Zet een taak uit naar wie het dichtst bij is en volg hem tot hij is afgerond.'],
  ['App voor beveiligers', 'Taken ontvangen, foto en verslag sturen, hulp vragen met één knop. Werkt door als het bereik wegvalt.'],
  ['Meldingen van bezoekers', 'Via de meldpagina of WhatsApp komt een melding direct in de meldkamer, met de melder erbij om mee te chatten.'],
  ['Materiaal', "Porto's, oortjes en hesjes: wie heeft wat, en wat is er terug."],
  ['Rapportage', 'Het beveiligingsrapport en een apart klantrapport, opgebouwd uit wat er echt is gebeurd.'],
];

type Dienst = { code: string; project: string; opdrachtgever: string } | null;

export function Voorpagina() {
  // null = geen onthouden dienst, undefined = nog aan het nakijken.
  const [dienst, zetDienst] = useState<Dienst | undefined>(undefined);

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

  return (
    <div className="vp">
      <header className="vp-kop">
        <div className="vp-breed vp-kop-binnen">
          <span className="vp-merk">
            <img src={schild} alt="" aria-hidden="true" width={24} height={28} />
            <span>SAK <span className="vp-merk-vol">Security Assistance Kit</span></span>
          </span>
          <a className="vp-knop vp-knop-klein" href="#inloggen">Inloggen</a>
        </div>
      </header>

      <main>
        <section className="vp-held">
          <div className="vp-breed">
            <p className="vp-eyebrow">SAK · Security Assistance Kit</p>
            <h1>De meldkamer en app voor beveiliging op evenementen</h1>
            <p className="vp-lead">
              SAK brengt meldkamer, beveiligers, bezoekers en opdrachtgever samen in één systeem.
              Elke melding, taak en afloop wordt vastgelegd, zodat je ziet wat er gebeurt en
              achteraf kunt laten zien wat je hebt gedaan.
            </p>
          </div>
        </section>

        <section id="inloggen" className="vp-breed vp-blok">
          <h2>Inloggen voor medewerkers</h2>
          <div className="vp-twee">
            <div className="vp-kaart">
              <h3>Tijdelijke medewerker</h3>
              <p>Je werkt een dienst mee. Je logt in met je naam en een pincode van vijf cijfers.</p>
              {dienst === undefined ? null : dienst ? (
                <>
                  <Link className="vp-knop" to={`/inchecken/${dienst.code}`}>Verder bij {dienst.project}</Link>
                  <p className="vp-klein">{dienst.opdrachtgever}. Je vult alleen je naam en pincode in.
                    {' '}<Link to="/inchecken">Andere dienst</Link></p>
                </>
              ) : (
                <>
                  <p className="vp-klein">Scan de QR-code bij de ingang; die opent meteen de goede dienst. Geen QR bij de hand? Vraag de centralist om de dienstcode.</p>
                  <Link className="vp-knop" to="/inchecken">Dienstcode invullen</Link>
                </>
              )}
            </div>
            <div className="vp-kaart">
              <h3>Vaste medewerker of beheerder</h3>
              <p>Meldkamer, beheer en rapportage. Je logt in met je e-mailadres, je wachtwoord en de code uit je authenticator-app.</p>
              <Link className="vp-knop" to="/inloggen">Inloggen met e-mail</Link>
            </div>
          </div>
        </section>

        <section className="vp-zacht">
          <div className="vp-breed vp-blok">
            <h2>Wat SAK doet</h2>
            <ul className="vp-onderdelen">
              {ONDERDELEN.map(([kop, tekst]) => <li key={kop}><strong>{kop}</strong>{tekst}</li>)}
            </ul>
          </div>
        </section>
      </main>

      <footer className="vp-voet">
        <div className="vp-breed">
          SAK Security Assistance Kit. Voor bezoekers: <a href="https://veiliguit-veiligthuis.nl">Veilig Uit, Veilig Thuis</a>.
        </div>
      </footer>
    </div>
  );
}
