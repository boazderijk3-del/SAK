import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useSessie } from '../sessie/sessie';

const INLOGFOUT = {
  leeg: 'Vul je e-mailadres en wachtwoord in.',
  onjuist: 'E-mailadres of wachtwoord klopt niet.',
  // Niet in de spec; tekst ter beoordeling bij Boaz. Een storing mag er niet
  // uitzien als een fout wachtwoord.
  storing: 'Geen verbinding met de server. Probeer het zo opnieuw.',
} as const;

export function Inloggen() {
  const { inloggen, ssoInloggen, ssoBeschikbaar, onthouden, voorbeeldEmail } = useSessie();
  const navigeer = useNavigate();
  const plek = useLocation();
  // `ander`: komt van "Ander account" of "vergeten" op het codescherm; dan
  // niet meteen terug naar het onthouden account.
  const staat = plek.state as { van?: string; ander?: boolean; email?: string; melding?: string } | null;
  const [email, setEmail] = useState(staat?.email ?? voorbeeldEmail);
  const [wachtwoord, setWachtwoord] = useState('');
  const [onthoud, setOnthoud] = useState(false);
  const [fout, setFout] = useState('');
  const [kijken, setKijken] = useState(!staat?.ander);

  // S1: na het inloggen terug naar de URL waar je heen wilde.
  const terugNaar = staat?.van ?? '/';

  // Onthouden op dit apparaat (vaste accounts): dan alleen de code.
  useEffect(() => {
    if (staat?.ander) return;
    let weg = false;
    void onthouden().then(o => {
      if (weg) return;
      if (o) navigeer('/inloggen/code', { replace: true, state: { email: o.email, naam: o.naam, van: terugNaar, apparaat: true } });
      else setKijken(false);
    });
    return () => { weg = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function verstuur() {
    const uit = await inloggen(email, wachtwoord);
    if (uit === 'leeg' || uit === 'onjuist' || uit === 'storing') {
      // S2: de velden blijven gevuld. De tekst zegt NIET welk van de twee fout
      // is -- dat zou verklappen of een adres bestaat.
      setFout(INLOGFOUT[uit]);
      return;
    }
    setFout('');
    if (uit === 'twofa') navigeer('/inloggen/code', { state: { email, van: terugNaar, onthouden: onthoud } });
    else navigeer(terugNaar, { replace: true });
  }

  // Een tel kijken of dit apparaat onthouden is; geen formulier dat wegspringt.
  if (kijken) return <div className="auth-kolom" aria-busy="true" />;

  return (
    <div className="auth-kolom">
      <div className="titelblok">
        <h1>Inloggen</h1>
        <p>Log in bij SAK, Security Assistance Kit.</p>
      </div>

      {fout && <div className="vak-fout" role="alert">{fout}</div>}
      {!fout && staat?.melding && <div className="vak-info" role="status">{staat.melding}</div>}

      {/* Een echt <form> met name/autocomplete: dan herkent de wachtwoordkluis
          van de browser (of 1Password, Bitwarden) het veld en kan hij het
          invullen. SAK bewaart het wachtwoord zelf nergens. */}
      <form className="velden" onSubmit={e => { e.preventDefault(); void verstuur(); }}>
        <label className="veld">
          <span className="veld-label">E-mailadres</span>
          <input className="invoer" value={email} placeholder="naam@organisatie.nl" name="email"
                 autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false}
                 onChange={e => setEmail(e.target.value)} />
        </label>
        {/* "Wachtwoord vergeten?" staat NAAST het label, niet erin.
            Een knop binnen een <label> is stuk op twee manieren: een klik
            erop gaat door naar het invoerveld (dus je typt in plaats van dat
            je navigeert), en de knop verdwijnt uit de toegankelijkheidsboom
            omdat de labeltekst de naam van het VELD wordt. Gevonden doordat
            acceptatietest S6 de knop niet kon vinden. */}
        <div className="veld">
          <span className="veld-label-rij">
            <label htmlFor="wachtwoord">Wachtwoord</label>
            <button type="button" className="tekstknop" onClick={() => navigeer('/wachtwoord-vergeten')}>
              Wachtwoord vergeten?
            </button>
          </span>
          <input id="wachtwoord" className="invoer" type="password" value={wachtwoord} name="wachtwoord"
                 autoComplete="current-password"
                 onChange={e => setWachtwoord(e.target.value)} />
        </div>
        {/* Boaz 25-12-2026. Standaard UIT. De uitleg mag het woord "wachtwoord"
            niet bevatten: getByLabel('Wachtwoord') vindt dan twee velden. */}
        <label className="vinkje">
          <input type="checkbox" checked={onthoud} onChange={e => setOnthoud(e.target.checked)} />
          <span>
            Onthoud mij op dit apparaat
            <small>Daarna 30 dagen alleen de code uit je authenticator. Niet aanvinken op een gedeelde computer.</small>
          </span>
        </label>
        <button type="submit" className="knop-primair">Inloggen</button>
      </form>

      {ssoBeschikbaar && <>
        <div className="scheiding"><span />OF<span /></div>
        <button className="knop-tweede" onClick={async () => { await ssoInloggen(); navigeer(terugNaar, { replace: true }); }}>
          Inloggen met organisatieaccount
        </button>
      </>}

      <p className="voetregel">Geen account? Je beheerder maakt er een voor je aan.</p>
    </div>
  );
}
