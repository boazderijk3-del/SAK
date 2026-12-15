import logo from '../beeld/vu-logo.svg';
import { Link, MeldKnop } from '../Site';
import { KaartBlok } from './Kaart';

const VOOR_WIE: [string, string][] = [
  ['Ondernemers', 'Weet wat er vóór en ná de deur gebeurt. Met een rapport dat je helpt knelpunten echt op te lossen.'],
  ['Buurt- en burgerwachten', 'Meldingen uit je wijk komen direct bij jullie binnen. Zo loop je waar het telt.'],
  ['Beveiligers', "Meldkamer en app in één. Taken, foto's, verslag en rapport, ook als het bereik slecht is."],
  ['Wie zich onveilig voelt', 'Meld anoniem, vind de dichtstbijzijnde veilige haven, en zie welke plekken je beter mijdt.'],
];

export function Home() {
  return (
    <>
      <section className="held">
        <div className="breed held-binnen met-logo">
          <div>
            <h1>Veilig uit. Veilig thuis.</h1>
            <p className="held-onder">
              Zie je iets, voel je je niet veilig, of gaat het mis? Meld het.
              Binnen een minuut weet de beveiliging ervan.
            </p>
            <div className="knoppen">
              <MeldKnop groot />
              <Link naar="/kaart" className="knop knop-rustig groot">Bekijk de meldkaart</Link>
            </div>
          </div>
          {/* Het logo van Boaz (15-12-2026). Op de telefoon staat alleen het embleem in de kop. */}
          <img src={logo} alt="Veilig Uit, Veilig Thuis: meldingen en veiligheid onderweg" className="held-logo" width={220} height={302} />
        </div>
      </section>

      <section className="breed blok twee">
        <div>
          <h2>Waarom wij er zijn</h2>
          <p>
            's Nachts is de stad van iedereen, maar niet altijd veilig. De politie heeft weinig mensen
            op straat en een melding bij de gemeente komt pas dagen later aan. Daarom brengen wij jouw
            melding direct naar wie <em>nú</em> kan helpen: de portier, de beveiliging, de buurtwacht.
          </p>
        </div>
        <div>
          <h2>Van melding naar voorsprong</h2>
          <p>
            Eén melding helpt jou vannacht. Honderd meldingen laten zien waar het steeds misgaat. Daar
            zetten wij extra ogen neer, met die cijfers gaan we in gesprek met gemeente en politie, en
            jij kiest je route naar huis met open ogen. Wij reageren niet alleen, wij zien het aankomen.
          </p>
        </div>
      </section>

      <section className="zacht">
        <ol className="breed blok stappen">
          <li><span>1</span><div><strong>Je meldt</strong>Anoniem als je wilt, in een minuut.</div></li>
          <li><span>2</span><div><strong>Wie dienst heeft, komt in actie</strong>De portier, de beveiliging of de buurtwacht.</div></li>
          <li><span>3</span><div><strong>Jouw melding maakt de kaart slimmer</strong>Zo zien we aankomen waar het misgaat.</div></li>
        </ol>
      </section>

      <section className="breed blok">
        <h2>Waar gaat het mis?</h2>
        <p className="lead">Meldingen van de afgelopen drie maanden, per blok van 150 meter. Je ziet nooit wie er meldde of waar precies.</p>
        <KaartBlok compact />
        <p><Link naar="/kaart">Naar de hele meldkaart</Link></p>
      </section>

      <section className="zacht">
        <div className="breed blok">
          <h2>Voor wie</h2>
          <div className="tegels">
            {VOOR_WIE.map(([t, x]) => <div key={t} className="tegel"><h3>{t}</h3><p>{x}</p></div>)}
          </div>
        </div>
      </section>

      <section className="breed blok haven-blok">
        <span className="haven-icoon groot" aria-hidden="true" />
        <div>
          <h2>Alleen en geen idee waar je heen moet?</h2>
          <p>Klop aan bij een veilige haven. Daar staat altijd een portier, en meestal iemand met EHBO.
            Op de meldkaart zie je welke veilige havens nu open zijn.</p>
        </div>
      </section>
    </>
  );
}
