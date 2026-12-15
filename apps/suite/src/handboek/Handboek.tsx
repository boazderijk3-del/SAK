// /sak/handboek: het handboek in de app, en printbaar (of "bewaar als PDF") per
// hoofdstuk. /sak/handboek/spiekbriefje: één A4 voor dagkrachten.
import { useEffect } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { SakSchild } from '../onderdelen/SakSchild';
import { HOOFDSTUKKEN } from './inhoud';
import { Markdown } from './Markdown';
import { zetRondleidingOpnieuw } from './Rondleiding';
import './handboek.css';

export function Handboek() {
  const [zoek] = useSearchParams();
  const { hash } = useLocation();
  // ?h=telefoon: alleen dat hoofdstuk (om te printen of te delen).
  const alleen = zoek.get('h');
  const getoond = alleen ? HOOFDSTUKKEN.filter(h => h.id === alleen) : HOOFDSTUKKEN;
  useEffect(() => { document.title = 'SAK · Handboek'; }, []);
  // Een anker (#telefoon-de-hulpknoppen) pas na het tekenen opzoeken.
  useEffect(() => { if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView(); }, [hash]);

  return (
    <div className="hb">
      <header className="hb-kop">
        <Link to="/sak/mobiel" className="hb-terug" aria-label="Terug naar de app">
          <span aria-hidden="true" className="hb-icoon">arrow_back</span>
        </Link>
        <SakSchild h={22} />
        <span className="hb-merk">SAK</span>
        <span className="hb-titel">Handboek</span>
        <button className="hb-print" onClick={() => window.print()}>
          <span aria-hidden="true" className="hb-icoon">print</span>Printen of PDF
        </button>
      </header>
      <main className="hb-tekst">
        <h1 className="hb-print-titel">SAK · Handboek</h1>
        <nav aria-label="Inhoud" className="hb-inhoud">
          <div className="hb-label">Inhoud</div>
          <ol>
            {HOOFDSTUKKEN.map(h => (
              <li key={h.id}>
                <a href={`#${h.id}`} onClick={e => { if (alleen) return; e.preventDefault(); document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth' }); }}>{h.titel}</a>
                <span> · {h.voor}</span>
              </li>
            ))}
          </ol>
          <div className="hb-acties">
            <Link to="/sak/mobiel" onClick={zetRondleidingOpnieuw} className="hb-knop">
              <span aria-hidden="true" className="hb-icoon">tour</span>Rondleiding opnieuw doen
            </Link>
            <Link to="/sak/handboek/spiekbriefje" className="hb-knop">
              <span aria-hidden="true" className="hb-icoon">description</span>Spiekbriefje (A4)
            </Link>
          </div>
        </nav>
        {getoond.map(h => (
          <article key={h.id} className="hb-hoofdstuk" aria-labelledby={h.id}>
            <div className="hb-voor">{h.voor}</div>
            <Markdown tekst={h.tekst} voorvoegsel={h.id} />
          </article>
        ))}
        {getoond.length === 0 && <p>Dit hoofdstuk bestaat niet (meer). <Link to="/sak/handboek">Naar het hele handboek</Link>.</p>}
      </main>
    </div>
  );
}

/** Eén A4 voor dagkrachten: wat je moet weten voor je eerste opdracht. Om op te
 *  hangen bij het inchecken of mee te geven. */
export function Spiekbriefje() {
  useEffect(() => { document.title = 'SAK · Spiekbriefje'; }, []);
  return (
    <div className="hb hb-a4">
      <div className="hb-geen-print hb-a4-balk">
        <Link to="/sak/handboek" className="hb-knop">← Handboek</Link>
        <button className="hb-knop" onClick={() => window.print()}>Printen of PDF</button>
      </div>
      <article className="hb-blad" aria-label="Spiekbriefje">
        <header className="hb-blad-kop">
          <SakSchild h={34} />
          <div>
            <div className="hb-blad-titel">SAK op je telefoon</div>
            <div className="hb-blad-sub">Spiekbriefje voor je eerste dienst</div>
          </div>
        </header>
        <div className="hb-blad-raster">
          <section>
            <h3>1 · Inchecken</h3>
            <ol>
              <li>Scan de QR-code van de dienst.</li>
              <li><b>Eerste keer:</b> voor- en achternaam, pincode van 5 cijfers (twee keer).</li>
              <li><b>Volgende dagen:</b> Al aangemeld, naam en pincode.</li>
              <li>Wacht tot de centralist je een rol geeft. Het scherm gaat vanzelf verder.</li>
            </ol>
          </section>
          <section>
            <h3>2 · Telefoon klaarzetten</h3>
            <ul>
              <li><b>Meldingen aan</b>, en doe een proefmelding.</li>
              <li><b>Locatie aan</b>: alleen gebruikt als je om hulp vraagt.</li>
              <li>iPhone: Deel → Zet op beginscherm, open SAK vanaf daar.</li>
            </ul>
          </section>
          <section>
            <h3>3 · Een nieuwe opdracht</h3>
            <ul>
              <li>Het scherm wordt geel. Tik <b>Ontvangen, ik ga</b>.</li>
              <li>Binnen 3 minuten, anders gaat hij naar je teamleider.</li>
              <li>Daarna de grote knop: <b>Onderweg</b> → <b>Ter plaatse</b> → <b>Afronden</b>.</li>
              <li>Afronden: kies hoe het afliep. Groen omrand sluit de melding.</li>
            </ul>
          </section>
          <section>
            <h3>4 · Hulpknoppen</h3>
            <table>
              <tbody>
                <tr><td className="hb-rood">Spoed</td><td>P1 · het team komt rennen</td></tr>
                <tr><td className="hb-oranje">Assistentie</td><td>P2 · het team komt lopend</td></tr>
                <tr><td className="hb-groen">Hulp</td><td>P3 · geen haast</td></tr>
                <tr><td>Sanitair</td><td>pauze, wc, eten · wacht op akkoord</td></tr>
                <tr><td className="hb-blauw">EHBO</td><td>ongeval · EHBO komt naar je positie</td></tr>
              </tbody>
            </table>
          </section>
          <section>
            <h3>5 · Geen bereik?</h3>
            <ul>
              <li>Rechtsboven <b>OFFLINE</b>: er komt niets binnen. <b>Gebruik de portofoon.</b></li>
              <li>Wat je tikt, wacht en gaat vanzelf als er weer bereik is.</li>
              <li>Spoedmelding nog niet aangekomen? <b>Roep het om.</b></li>
            </ul>
          </section>
          <section>
            <h3>6 · Klaar</h3>
            <ul>
              <li>Rond open taken af, lever je spullen in.</li>
              <li>Tik <b>Einde shift</b>.</li>
            </ul>
          </section>
        </div>
        <footer className="hb-blad-voet">
          De portofoon blijft leidend. De centralist is de waarheid. Het hele handboek staat in de app onder het vraagteken.
        </footer>
      </article>
    </div>
  );
}
