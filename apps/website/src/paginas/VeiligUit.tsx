const TIPS: [string, string][] = [
  ['Plan je route naar huis', 'Weet vooraf hoe je thuiskomt, en kies drukke, verlichte straten.'],
  ['Samen weg, samen thuis', 'Spreek af dat niemand alleen naar huis gaat.'],
  ['Houd je telefoon opgeladen', 'Neem een powerbank mee als je laat thuis bent.'],
  ['Spreek een codewoord af', 'Eén woord in de groepsapp betekent: kom me halen, nu.'],
  ['Weet waar je terecht kunt', 'Kijk bij binnenkomst waar de beveiliging staat, en welke veilige havens er in de buurt zijn.'],
];

export function VeiligUit() {
  return (
    <>
      <section className="held held-klein">
        <div className="breed held-binnen">
          <h1>Goed voorbereid de nacht in.</h1>
          <p className="held-onder">Vijf gewoontes die het verschil maken.</p>
        </div>
      </section>
      <section className="smal blok">
        <div className="noodvak" role="note">
          <strong>Direct gevaar? Bel 112.</strong> Geen spoed? Bel 0900-8844.
          Wij zijn geen hulpdienst, maar we zorgen wel dat iemand in de buurt het weet.
        </div>
        <ol className="tips">
          {TIPS.map(([t, x]) => <li key={t}><h2>{t}</h2><p>{x}</p></li>)}
        </ol>
      </section>
    </>
  );
}
