// Inchecken voor een project (besloten met Boaz, 08-12-2026): scan de QR of tik
// de dienstcode in, vul je naam in en kies een pincode. Je staat dan in de
// personeelslijst; de centralist geeft je een rol en een positie. Zette Beheer je
// klaar uit een lijst (klaarzetten.py), dan vul je dezelfde naam in en ben je meteen ingedeeld.
// Geen ontwerp in het pakket: zelfde huisstijl als SAK Mobiel.
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiFout, inchecken } from './api';
import { ijk, inDeApp } from './sensoren';
import { onthoudDienstcode, onthoudenDienstcode } from './dienstcode';

const veld: CSSProperties = {
  width: '100%', minWidth: 0, minHeight: 52, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec',
  padding: '0 12px', fontSize: 18,
};
const label: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, color: '#c3cad1' };
const knop = (aan: boolean): CSSProperties => ({
  width: '100%', minHeight: 60, border: 0, background: aan ? '#f2b33d' : '#5b646d', color: '#0a0c0e', cursor: aan ? 'pointer' : 'default',
  font: "700 21px Barlow, sans-serif",
});

export function Inchecken() {
  const { code: uitUrl } = useParams();
  const naar = useNavigate();
  const [code, setCode] = useState(uitUrl ?? onthoudenDienstcode() ?? '');
  const [info, setInfo] = useState<{ project: string; opdrachtgever: string; open: boolean; lijst?: boolean } | null>(null);
  const [codeFout, setCodeFout] = useState<string | null>(null);
  const [eerste, setEerste] = useState(true);
  const [naam, setNaam] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  useEffect(() => { document.title = 'SAK · Inchecken'; }, []);
  useEffect(() => {
    if (!uitUrl) return;
    inchecken.info(uitUrl).then(i => { setInfo(i); setEerste(i.open || !!i.lijst); setCodeFout(null); })
      .catch((e: ApiFout) => setCodeFout(e.message));
  }, [uitUrl]);

  // Alleen cijfers. De DOM meteen gelijktrekken: een gestripte letter laat de
  // state gelijk, en dan trekt React het veld niet bij (CLAUDE.md, 2FA-veld).
  const cijfers = (zet: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value.replace(/\D/g, '').slice(0, 5);
    e.target.value = v;
    zet(v);
  };

  async function verstuur(e: FormEvent) {
    e.preventDefault();
    if (!uitUrl) return;
    if (eerste && pin !== pin2) { setFout('De twee pincodes zijn niet gelijk.'); return; }
    setBezig(true);
    try {
      await (eerste ? inchecken.aanmelden(uitUrl, naam, pin) : inchecken.inloggen(uitUrl, naam, pin));
      onthoudDienstcode(uitUrl);
      // In de Android-app is inchecken bij de ingang een ijkmoment voor de verdieping (sensoren.ts).
      if (inDeApp()) await ijk('inchecken');
      // Volledig herladen: de sessie is nieuw, en de app leest hem bij het starten.
      window.location.assign('/sak/mobiel');
    } catch (e) {
      setFout((e as ApiFout).message);
      setBezig(false);
    }
  }

  const klaar = naam.trim().length >= 2 && pin.length === 5 && (!eerste || pin2.length === 5);

  return (
    <div style={{ minHeight: '100vh', display: 'flex', justifyContent: 'center', background: '#050607', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <div style={{ width: '100%', maxWidth: 440, display: 'flex', flexDirection: 'column', background: '#0a0c0e', borderLeft: '1px solid #161b20', borderRight: '1px solid #161b20' }}>
        <header style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
          <span style={{ font: "700 18px 'JetBrains Mono',monospace", color: '#f2b33d' }}>SAK</span>
          <span style={{ font: "700 17px Barlow, sans-serif" }}>Inchecken</span>
        </header>
        <main style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 18 }}>
          {!uitUrl && (
            <form onSubmit={e => { e.preventDefault(); if (code.trim()) naar(`/inchecken/${code.trim().toUpperCase()}`); }}
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 16, color: '#c3cad1', lineHeight: 1.45 }}>Scan de QR-code van de dienst, of tik de dienstcode in die de centralist je geeft.</div>
              <label style={label}>Dienstcode
                <input value={code} onChange={e => setCode(e.target.value)} autoCapitalize="characters" autoComplete="off"
                  style={{ ...veld, fontFamily: "'JetBrains Mono',monospace", letterSpacing: '.15em', textTransform: 'uppercase' }} />
              </label>
              <button type="submit" disabled={!code.trim()} style={knop(!!code.trim())}>Verder</button>
            </form>
          )}

          {uitUrl && codeFout && (
            <div role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ padding: 14, border: '2px solid #ff5f57', fontSize: 16, lineHeight: 1.45 }}>{codeFout}</div>
              <button onClick={() => naar('/inchecken')} style={knop(true)}>Andere code intikken</button>
            </div>
          )}
          {uitUrl && !codeFout && !info && <div style={{ fontSize: 15, color: '#8a949e' }}>Code controleren…</div>}

          {info && (
            <>
              <div>
                <div style={{ font: "700 14px Barlow, sans-serif", color: '#8a949e' }}>{info.opdrachtgever}</div>
                <div style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>{info.project}</div>
              </div>
              <div role="tablist" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', border: '1px solid #2c343c' }}>
                {[[true, 'Eerste keer'], [false, 'Al aangemeld']].map(([w, t]) => (
                  <button key={String(t)} role="tab" aria-selected={eerste === w} onClick={() => { setEerste(w as boolean); setFout(null); }}
                    style={{ minHeight: 48, border: 0, background: eerste === w ? '#f2b33d' : 'transparent', color: eerste === w ? '#0a0c0e' : '#c3cad1', cursor: 'pointer', fontSize: 15, fontWeight: 600 }}>
                    {t as string}
                  </button>
                ))}
              </div>
              {eerste && !info.open && !info.lijst ? (
                <div role="alert" style={{ padding: 14, border: '2px solid #f2b33d', fontSize: 16, lineHeight: 1.45 }}>
                  Aanmelden staat dicht. Vraag de centralist om het open te zetten. Ben je al eerder aangemeld? Kies dan Al aangemeld.
                </div>
              ) : (
                <form onSubmit={verstuur} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <label style={label}>Je naam
                    <input value={naam} onChange={e => setNaam(e.target.value)} maxLength={60} autoComplete="name" style={veld} />
                    {eerste && <span style={{ fontSize: 13, color: '#8a949e' }}>
                      {info.lijst
                        ? 'Voor- en achternaam, precies zoals ze bij ons bekend zijn. Sta je op de lijst, dan sta je meteen goed ingedeeld.'
                        : 'Voor- en achternaam, zodat de centralist weet wie je bent.'}
                    </span>}
                  </label>
                  <label style={label}>{eerste ? 'Kies een pincode (5 cijfers)' : 'Je pincode'}
                    <input type="password" inputMode="numeric" autoComplete={eerste ? 'new-password' : 'current-password'}
                      value={pin} onChange={cijfers(setPin)} style={{ ...veld, letterSpacing: '.3em' }} />
                  </label>
                  {eerste && (
                    <label style={label}>Pincode nog een keer
                      <input type="password" inputMode="numeric" autoComplete="new-password"
                        value={pin2} onChange={cijfers(setPin2)} style={{ ...veld, letterSpacing: '.3em' }} />
                      <span style={{ fontSize: 13, color: '#8a949e' }}>Onthoud hem: daarmee kom je de volgende dagen weer binnen.</span>
                    </label>
                  )}
                  {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 15, lineHeight: 1.4 }}>{fout}</div>}
                  <button type="submit" disabled={!klaar || bezig} style={knop(klaar && !bezig)}>
                    {eerste ? 'Aanmelden' : 'Inloggen'}
                  </button>
                </form>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
