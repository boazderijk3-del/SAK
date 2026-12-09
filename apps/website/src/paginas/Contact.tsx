import { useState } from 'react';
import { API } from '../instellingen';
import { MeldKnop } from '../Site';

const ROLLEN = ['Ondernemer', 'Buurt- of burgerwacht', 'Beveiliger', 'Gemeente of instantie', 'Anders'];

export function Contact() {
  const [v, zetV] = useState({ naam: '', organisatie: '', rol: '', email: '', telefoon: '', bericht: '' });
  const [stand, zetStand] = useState<'' | 'bezig' | 'klaar' | string>('');
  const veld = (k: keyof typeof v) => ({
    value: v[k], onChange: (e: { target: { value: string } }) => zetV(o => ({ ...o, [k]: e.target.value })),
  });

  async function stuur(e: React.FormEvent) {
    e.preventDefault();
    zetStand('bezig');
    try {
      const r = await fetch(`${API}/api/contact`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v),
      });
      if (r.ok) { zetStand('klaar'); return; }
      const d = await r.json().catch(() => null);
      zetStand(d?.detail?.fout ?? 'Versturen lukte niet. Probeer het later opnieuw.');
    } catch {
      zetStand('Versturen lukte niet: geen verbinding. Probeer het later opnieuw.');
    }
  }

  return (
    <>
      <section className="held held-klein">
        <div className="breed held-binnen">
          <h1>Samen maken we de nacht veiliger.</h1>
          <p className="held-onder">Ondernemer, beveiliger, buurtwacht of gemeente? Vertel ons waar jij tegenaan loopt. We nemen binnen twee werkdagen contact op.</p>
        </div>
      </section>
      <section className="smal blok">
        <div className="noodvak zacht-vak">
          <strong>Iets gebeurd?</strong> Dit formulier is niet voor meldingen. <MeldKnop />
        </div>
        {stand === 'klaar' ? (
          <div className="bedankt" role="status">
            <h2>Bedankt, je bericht is binnen.</h2>
            <p>We nemen binnen twee werkdagen contact met je op.</p>
          </div>
        ) : (
          <form className="formulier" onSubmit={stuur}>
            <label>Naam<input required maxLength={100} autoComplete="name" {...veld('naam')} /></label>
            <label>Organisatie<input maxLength={100} autoComplete="organization" {...veld('organisatie')} /></label>
            <fieldset>
              <legend>Ik ben</legend>
              <div className="keuzes">
                {ROLLEN.map(r => (
                  <label key={r} className={v.rol === r ? 'keuze aan' : 'keuze'}>
                    <input type="radio" name="rol" value={r} checked={v.rol === r} onChange={() => zetV(o => ({ ...o, rol: r }))} />{r}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="naast">
              <label>E-mail<input required type="email" maxLength={200} autoComplete="email" {...veld('email')} /></label>
              <label>Telefoon <small>(niet verplicht)</small><input type="tel" maxLength={30} autoComplete="tel" {...veld('telefoon')} /></label>
            </div>
            <label>Bericht<textarea required rows={5} maxLength={2000} {...veld('bericht')} /></label>
            {stand && stand !== 'bezig' && <p className="fout" role="alert">{stand}</p>}
            <button className="knop knop-melden groot" disabled={stand === 'bezig'}>{stand === 'bezig' ? 'Versturen…' : 'Versturen'}</button>
          </form>
        )}
      </section>
    </>
  );
}
