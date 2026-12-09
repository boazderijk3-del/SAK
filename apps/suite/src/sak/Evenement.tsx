// Invoer die vroeger op het dashboard stond (Boaz, 09-12-2026: "het dashboard is
// alleen maar kijken"). Evenementgegevens en de algemene telling staan nu in
// Beheer; een melding registreren doe je in de meldkamer.
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { api, ApiFout, geleden, tijd, type Dashboard as D } from './api';

const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', color: '#8a949e' };
const veld: CSSProperties = { width: '100%', minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 14, colorScheme: 'dark' };
const sterk: CSSProperties = { border: 0, background: '#f2b33d', color: '#0a0c0e', padding: '7px 14px', cursor: 'pointer', font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', whiteSpace: 'nowrap' };
export const INFO: [string, string][] = [['datum', 'Datum'], ['einddatum', 'Tot en met'], ['open', 'Open'], ['dicht', 'Dicht'], ['adres', 'Adres'], ['bijzonderheden', 'Bijzonderheden']];

function useDashboard(pid: string) {
  const [d, setD] = useState<D | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const laad = useCallback(() => {
    api.dashboard(pid).then(x => { setD(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [pid]);
  useEffect(laad, [laad]);
  return { d, setD, fout, laad };
}

/** Datum, tijden, adres en bijzonderheden. Het dashboard toont ze alleen. */
export function EvenementGegevens({ pid }: { pid: string }) {
  const { d, setD, fout } = useDashboard(pid);
  const [bewerk, setBewerk] = useState<Record<string, string> | null>(null);
  const [melding, setMelding] = useState<{ ok: boolean; tekst: string } | null>(null);
  useEffect(() => { if (d && !bewerk) setBewerk(Object.fromEntries(INFO.map(([k]) => [k, d.project.info[k] ?? '']))); }, [d, bewerk]);
  useEffect(() => { setBewerk(null); setMelding(null); }, [pid]);

  return (
    <section style={paneel} aria-label="Evenementgegevens">
      <div style={kop}>Evenementgegevens</div>
      {fout && <div role="alert" style={{ fontSize: 13, color: '#ff5f57' }}>{fout}</div>}
      {!d || !bewerk ? (!fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>) : (
        <form aria-label="Evenement bewerken" onSubmit={async e => {
          e.preventDefault();
          // Soort en vaste openingstijden gaan ongewijzigd mee (die stel je in bij Opdrachten).
          const vast = d.project.info as unknown as { soort?: string; openingstijden?: unknown };
          try {
            setD(await api.info(d.project.id, { ...bewerk, soort: vast.soort ?? 'eenmalig', openingstijden: vast.openingstijden ?? {} } as unknown as Record<string, string>));
            setMelding({ ok: true, tekst: 'Opgeslagen. Het dashboard toont het meteen.' });
          } catch (x) { setMelding({ ok: false, tekst: (x as ApiFout).message }); }
        }} style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0,1fr)', gap: '6px 12px', alignItems: 'center', fontSize: 13 }}>
          {INFO.map(([k, l]) => [
            <label key={k + 'l'} htmlFor={'info-' + k} style={{ color: '#8a949e' }}>{l}</label>,
            k === 'bijzonderheden'
              ? <textarea key={k} id={'info-' + k} rows={3} value={bewerk[k] ?? ''} maxLength={2000} onChange={e => { setBewerk({ ...bewerk, [k]: e.target.value }); setMelding(null); }} style={{ ...veld, fontFamily: 'inherit', resize: 'vertical' }} />
              : <input key={k} id={'info-' + k} value={bewerk[k] ?? ''} maxLength={200} onChange={e => { setBewerk({ ...bewerk, [k]: e.target.value }); setMelding(null); }} style={veld}
                  type={k === 'datum' || k === 'einddatum' ? 'date' : k === 'open' || k === 'dicht' ? 'time' : 'text'} />,
          ])}
          <span />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="submit" style={sterk}>Opslaan</button>
            {melding && <span role={melding.ok ? 'status' : 'alert'} style={{ color: melding.ok ? '#4fd18b' : '#ff5f57' }}>{melding.tekst}</span>}
          </div>
        </form>
      )}
    </section>
  );
}

/** De algemene telling, bijvoorbeeld van een handklikker. Het deurteam telt op de telefoon. */
export function AlgemeneTelling({ pid }: { pid: string }) {
  const { d, fout: laadFout, laad } = useDashboard(pid);
  const [inV, setIn] = useState('');
  const [uitV, setUit] = useState('');
  const [fout, setFout] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [bezig, setBezig] = useState(false);
  const alg = d?.telling?.ingangen?.find(x => x.ingang === '') ?? (d?.telling && !d.telling.ingangen?.length ? d.telling : null);

  async function sla() {
    const i = Number(inV), u = Number(uitV);
    setOk(false);
    if (inV === '' || uitV === '' || !Number.isInteger(i) || !Number.isInteger(u) || i < 0 || u < 0) {
      setFout('Vul het totaal in én het totaal uit in, zoals de klikker ze aangeeft.'); return;
    }
    setBezig(true);
    try { await api.telling(pid, i, u); setIn(''); setUit(''); setFout(null); setOk(true); laad(); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  const getal: CSSProperties = { ...veld, font: "600 16px 'JetBrains Mono',monospace" };

  return (
    <section style={paneel} aria-label="Algemene telling">
      <div style={kop}>Algemene telling</div>
      <div style={{ fontSize: 13, color: '#8a949e' }}>
        {laadFout ? <span role="alert" style={{ color: '#ff5f57' }}>{laadFout}</span>
          : !d ? 'Laden…'
          : alg ? <>Vorige stand: in {alg.in} · uit {alg.uit}, om {tijd(alg.tijd)}{alg.door ? ` door ${alg.door}` : ''} ({geleden(alg.tijd, Date.now())} geleden).</>
          : 'Nog geen algemene telling doorgegeven.'}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) auto', gap: 6, alignItems: 'end' }}>
        <label style={{ fontSize: 12, color: '#8a949e', display: 'flex', flexDirection: 'column', gap: 3 }}>Totaal in
          <input inputMode="numeric" value={inV} onChange={e => { setIn(e.target.value.replace(/\D/g, '')); setOk(false); }} style={getal} />
        </label>
        <label style={{ fontSize: 12, color: '#8a949e', display: 'flex', flexDirection: 'column', gap: 3 }}>Totaal uit
          <input inputMode="numeric" value={uitV} onChange={e => { setUit(e.target.value.replace(/\D/g, '')); setOk(false); }}
            onKeyDown={e => { if (e.key === 'Enter') sla(); }} style={getal} />
        </label>
        <button disabled={bezig} onClick={sla} style={{ ...sterk, padding: '9px 12px', fontSize: 12 }}>Telling doorgeven</button>
      </div>
      {fout && <div role="alert" style={{ fontSize: 13, color: '#ff5f57' }}>{fout}</div>}
      {ok && <div role="status" style={{ fontSize: 13, color: '#4fd18b' }}>Doorgegeven. Het dashboard telt hem mee.</div>}
      <div style={{ fontSize: 12, color: '#6b757f' }}>Het deurteam telt op de telefoon (tab Deur); dat komt vanzelf op het dashboard. Gebruik dit alleen voor een telling die niet via een telefoon gaat.</div>
    </section>
  );
}
