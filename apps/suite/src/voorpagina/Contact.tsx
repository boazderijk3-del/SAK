// Sectie 8: aanvraagformulier. Gaat naar het bestaande /api/contact (zelfde
// adres als de publieke site); de beheerder leest het in Beheer → Website.
// Pakket, apparatuur en voorbeeldrapport staan in de tekst van het bericht,
// zodat de server niet hoeft te veranderen.
import { useState, type FormEvent } from 'react';
import { contact } from '../sak/api';
import { I } from './gedeeld';
import { PAKKETTEN, type PakketId } from './Pakketten';

const APPARATUUR = ['Eigen apparatuur', 'Dedicated SAK-apparatuur', 'Nog te bepalen'] as const;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type Fouten = Partial<Record<'naam' | 'email' | 'telefoon', string>>;

export function Contact({ pakket, zetPakket, voorbeeld, zetVoorbeeld }: {
  pakket: PakketId | ''; zetPakket: (p: PakketId | '') => void; voorbeeld: boolean; zetVoorbeeld: (v: boolean) => void;
}) {
  const [naam, zetNaam] = useState('');
  const [organisatie, zetOrganisatie] = useState('');
  const [email, zetEmail] = useState('');
  const [telefoon, zetTelefoon] = useState('');
  const [apparatuur, zetApparatuur] = useState<string>('');
  const [toelichting, zetToelichting] = useState('');
  const [fouten, zetFouten] = useState<Fouten>({});
  const [stand, zetStand] = useState<'invullen' | 'bezig' | 'verstuurd'>('invullen');
  const [serverFout, zetServerFout] = useState('');

  const controleer = (): Fouten => {
    const f: Fouten = {};
    if (!naam.trim()) f.naam = 'Vul je naam in.';
    if (!email.trim()) f.email = 'Vul je e-mailadres in.';
    else if (!EMAIL.test(email.trim())) f.email = 'Dit e-mailadres klopt niet.';
    if (telefoon.trim() && !/^[+\d][\d\s()-]{5,}$/.test(telefoon.trim())) f.telefoon = 'Dit telefoonnummer klopt niet.';
    return f;
  };

  const verstuur = async (e: FormEvent) => {
    e.preventDefault();
    const f = controleer();
    zetFouten(f);
    zetServerFout('');
    if (Object.keys(f).length) {
      document.getElementById('vp-veld-' + Object.keys(f)[0])?.focus();
      return;
    }
    const bericht = [
      'Demo-aanvraag via securityassistancekit.nl',
      'Interesse: ' + (pakket || 'niet gekozen'),
      'Apparatuur: ' + (apparatuur || 'niet gekozen'),
      'Voorbeeld-eindrapport: ' + (voorbeeld ? 'ja, graag' : 'nee'),
      '',
      toelichting.trim() || '(geen toelichting)',
    ].join('\n');
    zetStand('bezig');
    try {
      await contact.versturen({ naam: naam.trim(), organisatie: organisatie.trim(), email: email.trim(), telefoon: telefoon.trim(), bericht });
      zetStand('verstuurd');
    } catch (err) {
      zetServerFout((err as Error).message || 'Versturen lukte niet.');
      zetStand('invullen');
    }
  };

  if (stand === 'verstuurd') {
    return (
      <div className="vp-bevestiging" role="status">
        <I n="check_circle" s={36} />
        <h3>Je aanvraag is verstuurd</h3>
        <p>Dank je, {naam.trim()}. We nemen contact met je op via {email.trim()}{telefoon.trim() ? ' of ' + telefoon.trim() : ''}.
          {voorbeeld ? ' Het voorbeeld-eindrapport sturen we mee.' : ''}</p>
      </div>
    );
  }

  const fout = (k: keyof Fouten) => fouten[k] ? <span className="vp-veldfout" id={'vp-fout-' + k}>{fouten[k]}</span> : null;

  return (
    <form className="vp-form" onSubmit={verstuur} noValidate aria-describedby={serverFout ? 'vp-serverfout' : undefined}>
      <div className="vp-form-twee">
        <div className="vp-veld">
          <label htmlFor="vp-veld-naam">Naam</label>
          <input id="vp-veld-naam" value={naam} onChange={e => zetNaam(e.target.value)} maxLength={100} autoComplete="name"
                 aria-invalid={!!fouten.naam} aria-describedby={fouten.naam ? 'vp-fout-naam' : undefined} />
          {fout('naam')}
        </div>
        <div className="vp-veld">
          <label htmlFor="vp-veld-organisatie">Organisatie / evenement</label>
          <input id="vp-veld-organisatie" value={organisatie} onChange={e => zetOrganisatie(e.target.value)} maxLength={100} autoComplete="organization" />
        </div>
        <div className="vp-veld">
          <label htmlFor="vp-veld-email">E-mailadres</label>
          <input id="vp-veld-email" type="email" value={email} onChange={e => zetEmail(e.target.value)} maxLength={200} autoComplete="email"
                 aria-invalid={!!fouten.email} aria-describedby={fouten.email ? 'vp-fout-email' : undefined} />
          {fout('email')}
        </div>
        <div className="vp-veld">
          <label htmlFor="vp-veld-telefoon">Telefoonnummer <em>(optioneel)</em></label>
          <input id="vp-veld-telefoon" type="tel" value={telefoon} onChange={e => zetTelefoon(e.target.value)} maxLength={30} autoComplete="tel"
                 aria-invalid={!!fouten.telefoon} aria-describedby={fouten.telefoon ? 'vp-fout-telefoon' : undefined} />
          {fout('telefoon')}
        </div>
      </div>

      <fieldset className="vp-keuzes">
        <legend>Interesse in</legend>
        <div className="vp-keuzes-raster">
          {PAKKETTEN.map(p => (
            <label key={p.id} className="vp-radio">
              <input type="radio" name="pakket" value={p.id} checked={pakket === p.id} onChange={() => zetPakket(p.id)} />
              <span>{p.id}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="vp-keuzes">
        <legend>Apparatuurvoorkeur</legend>
        <div className="vp-keuzes-raster vp-keuzes-drie">
          {APPARATUUR.map(a => (
            <label key={a} className="vp-radio">
              <input type="radio" name="apparatuur" value={a} checked={apparatuur === a} onChange={() => zetApparatuur(a)} />
              <span>{a}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="vp-vinkje">
        <input type="checkbox" checked={voorbeeld} onChange={e => zetVoorbeeld(e.target.checked)} />
        <span>Stuur mij ook een geanonimiseerd voorbeeld-eindrapport</span>
      </label>

      <div className="vp-veld">
        <label htmlFor="vp-veld-toelichting">Korte toelichting <em>(optioneel)</em></label>
        <textarea id="vp-veld-toelichting" rows={4} value={toelichting} onChange={e => zetToelichting(e.target.value)} maxLength={1500}
                  placeholder="Bijvoorbeeld: soort evenement, aantal bezoekers, datum." />
      </div>

      {serverFout && <p className="vp-serverfout" id="vp-serverfout" role="alert"><I n="error" s={18} /> {serverFout} Je gegevens staan er nog; probeer het opnieuw.</p>}

      <button className="vp-knop vp-knop-oranje vp-form-knop" disabled={stand === 'bezig'}>
        {stand === 'bezig' ? 'Bezig met versturen…' : 'Aanvraag versturen'}
      </button>
    </form>
  );
}
