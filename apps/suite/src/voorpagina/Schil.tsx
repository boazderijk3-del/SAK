// Kop, inlogkeuze en voet van de voorpagina en de artikelpagina's.
// De inlogkeuze is ongewijzigd uit PR 46: tijdelijk (dienstcode, naam en
// pincode) of vast (e-mail, wachtwoord, authenticator), pas na een klik.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import schild from '../beeld/sak-schild-licht.svg';
import { inchecken } from '../sak/api';
import { onthoudenDienstcode, vergeetDienstcode } from '../sak/dienstcode';
import { naar } from './gedeeld';
import '../stijl/voorpagina.css';

type Dienst = { code: string; project: string; opdrachtgever: string } | null;

export function Schil({ opVoorpagina, children }: { opVoorpagina: boolean; children: ReactNode }) {
  // null = geen onthouden dienst, undefined = nog aan het nakijken.
  const [dienst, zetDienst] = useState<Dienst | undefined>(undefined);
  const keuze = useRef<HTMLDialogElement>(null);

  useEffect(() => {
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
  // Op de voorpagina scrollen we; vanaf een artikel gaat de link naar "/#…".
  const sectie = (id: string, tekst: string, klasse?: string) => opVoorpagina
    ? <a href={'#' + id} className={klasse} onClick={e => { e.preventDefault(); naar(id); history.replaceState(null, '', '#' + id); }}>{tekst}</a>
    : <a href={'/#' + id} className={klasse}>{tekst}</a>;

  return (
    <div className="vp">
      <a className="vp-overslaan" href="#vp-inhoud">Naar de inhoud</a>
      <header className="vp-kop">
        <div className="vp-breed vp-kop-binnen">
          <Link className="vp-merk" to="/" aria-label="SAK Security Assistance Kit, naar de voorpagina">
            <img src={schild} alt="" aria-hidden="true" width={24} height={28} />
            <span>SAK <span className="vp-merk-vol">Security Assistance Kit</span></span>
          </Link>
          <nav className="vp-nav" aria-label="Hoofdmenu">
            {sectie('systeem', 'Het Systeem')}
            {sectie('pakketten', 'Pakketten')}
            {sectie('artikelen', 'Praktijk & Artikelen')}
          </nav>
          <div className="vp-kop-acties">
            <button className="vp-tekstlink" onClick={open}>Inloggen</button>
            {sectie('contact', 'Plan een demo', 'vp-knop vp-knop-klein vp-knop-oranje')}
          </div>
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

      <main id="vp-inhoud">{children}</main>

      <footer className="vp-voet">
        <div className="vp-breed vp-voet-binnen">
          <p>SAK Security Assistance Kit. Gegevens staan op servers in de EU (Frankfurt). Voor bezoekers: <a href="https://veiliguit-veiligthuis.nl">Veilig Uit, Veilig Thuis</a>.</p>
          <button className="vp-tekstlink vp-voet-inloggen" onClick={open}>Werk je al met SAK? Inloggen met dienstcode of account →</button>
        </div>
      </footer>
    </div>
  );
}
