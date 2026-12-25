import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSessie, type ApparaatSessie, type OnthoudenApparaat } from '../sessie/sessie';
import { ACCOUNT_RIJEN } from '../seed';
import { suiteZichtbaar } from '../suite';

export function Account() {
  const { gebruiker, sessies, sessieAfmelden, apparaten, apparaatVergeten } = useSessie();
  const navigeer = useNavigate();
  // Drie standen: laden (null), gevuld, en stuk. Een storing mag niet
  // uitzien als "je hebt geen sessies".
  const [lijst, setLijst] = useState<ApparaatSessie[] | null>(null);
  const [stuk, setStuk] = useState(false);

  const [onthouden, setOnthouden] = useState<OnthoudenApparaat[] | null>(null);
  const [onthoudenStuk, setOnthoudenStuk] = useState(false);

  function laad() {
    sessies().then(l => { setLijst(l); setStuk(false); }).catch(() => setStuk(true));
    apparaten().then(l => { setOnthouden(l); setOnthoudenStuk(false); }).catch(() => setOnthoudenStuk(true));
  }

  async function vergeten(id: string) {
    try { await apparaatVergeten(id); laad(); } catch { setOnthoudenStuk(true); }
  }
  useEffect(laad, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function afmelden(id: string) {
    try { await sessieAfmelden(id); laad(); } catch { setStuk(true); }
  }

  return (
    <main className="account">
      <button className="terug" onClick={() => navigeer('/')}>{suiteZichtbaar(gebruiker) ? "← Programma's" : '← Start'}</button>
      <h1>Account en beveiliging</h1>

      <div className="rijen">
        {gebruiker && ACCOUNT_RIJEN(gebruiker).map(r => (
          <div className="rij" key={r.k}>
            <span className="rij-k">{r.k}</span>
            <span className="rij-v">{r.v}</span>
            <span className="rij-a">{r.a}</span>
          </div>
        ))}
      </div>

      <div className="sessies">
        <div className="eyebrow">ACTIEVE SESSIES</div>
        {stuk && <div className="vak-fout" role="alert">Sessies konden niet worden opgehaald. Dit is geen lege lijst.</div>}
        {lijst?.map(s => (
          <div className="sessie" key={s.id}>
            <div className="sessie-naam">
              <b>{s.apparaat}</b>
              <span>{s.meta}</span>
            </div>
            {s.huidig
              ? <span style={{ fontSize: 'var(--font-size-md)', color: 'var(--color-status-bevestigd)' }}>Huidig</span>
              : <button className="tekstknop" style={{ fontSize: 'var(--font-size-md)', color: 'var(--color-text-muted)' }}
                        onClick={() => afmelden(s.id)}>Afmelden</button>}
          </div>
        ))}
      </div>

      {/* Onthoud mij op dit apparaat (Inloggen). Drie standen, net als Sessies. */}
      <div className="sessies" aria-label="Onthouden apparaten" role="region">
        <div className="eyebrow">ONTHOUDEN APPARATEN</div>
        {onthoudenStuk && <div className="vak-fout" role="alert">Onthouden apparaten konden niet worden opgehaald. Dit is geen lege lijst.</div>}
        {onthouden && !onthouden.length && !onthoudenStuk && (
          <p className="voetregel">Geen apparaat onthouden. Overal vraagt SAK dus je wachtwoord én de code.</p>
        )}
        {onthouden?.map(a => (
          <div className="sessie" key={a.id}>
            <div className="sessie-naam">
              <b>{a.apparaat}</b>
              <span>{a.meta}</span>
            </div>
            <button className="tekstknop" style={{ fontSize: 'var(--font-size-md)', color: 'var(--color-text-muted)' }}
                    onClick={() => vergeten(a.id)}>Vergeten</button>
          </div>
        ))}
        {onthouden && onthouden.length > 1 && (
          <button className="tekstknop" style={{ fontSize: 'var(--font-size-md)', alignSelf: 'flex-start' }}
                  onClick={() => vergeten('alle')}>Alle apparaten vergeten</button>
        )}
        {onthouden && onthouden.length > 0 && (
          <p className="voetregel">Op een onthouden apparaat is alleen de code uit je authenticator nodig. Vergeten: daar
            weer je wachtwoord. Afmelden bij Actieve sessies vergeet dat apparaat ook.</p>
        )}
      </div>
    </main>
  );
}
