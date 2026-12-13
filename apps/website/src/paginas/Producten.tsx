import { Link } from '../Site';
import sakLogo from '../beeld/sak-logo-licht.svg';

const DELEN: [string, string][] = [
  ['Melden', 'Een QR-code aan de muur, een melding in een minuut. Anoniem, of met je 06 zodat we je terugbellen.'],
  ['Meldkamer', 'Elke melding meteen op het scherm, en met één klik uitgezet naar beveiliging of EHBO.'],
  ['De app voor het team', "Taken, berichten, foto's en verslag op de telefoon. Werkt door als het bereik wegvalt."],
  ['Rapporten', 'Na elke dienst een compleet rapport. Voor de opdrachtgever een versie zonder persoonsgegevens, met de knelpunten die terugkomen.'],
  ['Meldkaart en veilige havens', 'Het openbare beeld van waar het misgaat, en waar je terecht kunt.'],
];

export function Producten() {
  return (
    <>
      <section className="held held-klein">
        <div className="breed held-binnen">
          {/* Lichte variant van het SAK-logo: de site blijft licht (Boaz, 09-12-2026). */}
          <img src={sakLogo} alt="SAK, Security Assistance Kit" width={120} height={176} style={{ display: 'block', marginBottom: 20 }} />
          <h1>Alles wat een veilige nacht nodig heeft, in één systeem.</h1>
        </div>
      </section>
      <section className="breed blok">
        <div className="tegels">
          {DELEN.map(([t, x]) => <div key={t} className="tegel"><h2>{t}</h2><p>{x}</p></div>)}
        </div>
      </section>
      <section className="zacht">
        <div className="smal blok midden">
          <h2>Word lanceerpartner</h2>
          <p>In februari 2027 draaien we onze eerste pilot. Wil je erbij zijn als lanceerpartner, of wil je
            met je zaak een veilige haven worden?</p>
          <Link naar="/contact" className="knop knop-melden groot">Neem contact op</Link>
        </div>
      </section>
    </>
  );
}
