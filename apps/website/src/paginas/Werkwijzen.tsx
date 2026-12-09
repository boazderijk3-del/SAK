import { MeldKnop } from '../Site';

const TRUCS: { titel: string; verhaal: string; herken?: string; doe: string }[] = [
  {
    titel: 'De babbeltruc',
    verhaal: '"Heb je even een vuurtje?" Een praatje, een vraag om de weg, een hand op je schouder. Terwijl jij beleefd bent, verdwijnt je telefoon.',
    herken: 'Iemand komt opvallend dichtbij, en er blijft een tweede persoon in de buurt.',
    doe: 'Stap terug, hand op je spullen, loop door. Onbeleefd mag.',
  },
  {
    titel: 'Gelokt en beroofd',
    verhaal: 'Een leuk gesprek in een app of op de dansvloer. Ze wil snel afspreken, op een rustige plek die zij kiest. Daar wacht niet zij, maar een groep.',
    herken: 'Haast, een plek buiten het zicht, geen videobellen.',
    doe: 'Spreek af waar het druk is, deel je locatie met een vriend, en ga nooit mee naar "nog even een andere plek".',
  },
  {
    titel: 'Iets in je drankje',
    verhaal: 'Je hebt twee biertjes op en voelt je ineens heel ver weg.',
    herken: 'Je voelt je veel dronkener dan je gedronken hebt.',
    doe: 'Waarschuw direct de bar of de beveiliging en blijf bij je vrienden. Laat je glas nooit alleen.',
  },
  {
    titel: 'Iemand volgt je',
    verhaal: 'Dezelfde persoon, al drie straten lang.',
    doe: 'Ga naar een drukke, verlichte plek of een veilige haven, bel iemand, en bel 112 als je je bedreigd voelt.',
  },
  {
    titel: 'Duwen en graaien',
    verhaal: 'Een duw in de rij, een botsing op de dansvloer, en een hand in je zak.',
    doe: 'Telefoon en pas in een binnenzak of voor je lichaam.',
  },
];

export function Werkwijzen() {
  return (
    <>
      <section className="held held-klein">
        <div className="breed held-binnen">
          <h1>Ken de truc, trap er niet in.</h1>
          <p className="held-onder">Criminelen zijn niet creatief. Ze gebruiken steeds dezelfde trucs, omdat die werken. Tot je ze herkent.</p>
        </div>
      </section>
      <section className="smal blok">
        {TRUCS.map((t, i) => (
          <article key={t.titel} className="truc">
            <h2><span>{i + 1}</span>{t.titel}</h2>
            <p>{t.verhaal}</p>
            {t.herken && <p><b>Herken het:</b> {t.herken}</p>}
            <p><b>Doe dit:</b> {t.doe}</p>
            <p className="truc-voet">Overkwam het jou? <strong>Meld het, dan waarschuw je de volgende.</strong> Doe ook aangifte bij de politie.</p>
          </article>
        ))}
        <MeldKnop />
        <p className="stil">Deze tips zijn algemeen en vervangen geen advies van politie of hulpverlening.</p>
      </section>
    </>
  );
}
