// Berichtenpaneel van de meldkamer, ingericht als een P2000-lijst (Boaz, 08-12-2026):
// nieuwste bovenaan, per regel tijd, prioriteit, van → aan en de tekst. Opmaak
// van de sectie uit specs/SAK Meldkamer.md ("Berichten · iedereen"), uitgebreid
// met de keuze aan wie en een prioriteit.
import { useMemo, useState, type CSSProperties } from 'react';
import { tijd, type Bericht, type Personeelslid, type Prio } from './api';
import { PRIO } from './MobielHulp';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;

export type Ontvanger = { aan: 'iedereen' | 'groep' | 'persoon'; aanId: string | null };

export function BerichtenPaneel({ berichten, personeel, fout, gezien, bezig, stuur, sluit }: {
  berichten: Bericht[] | null; personeel: Personeelslid[]; fout: string | null; gezien: string; bezig: boolean;
  stuur: (o: Ontvanger, tekst: string, prio: Prio | null) => Promise<boolean>;
  sluit: () => void;
}) {
  const [aan, setAan] = useState('iedereen');      // 'iedereen' | 'g:<id>' | 'p:<id>'
  const [prio, setPrio] = useState<Prio | null>(null);
  const [tekst, setTekst] = useState('');
  const groepen = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of personeel) if (p.groepId && p.groep) m.set(p.groepId, p.groep);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [personeel]);
  const ontvanger = (): Ontvanger => aan.startsWith('g:') ? { aan: 'groep', aanId: aan.slice(2) }
    : aan.startsWith('p:') ? { aan: 'persoon', aanId: aan.slice(2) } : { aan: 'iedereen', aanId: null };
  const verzend = async () => {
    if (!tekst.trim()) return;
    if (await stuur(ontvanger(), tekst.trim(), prio)) { setTekst(''); setPrio(null); }
  };
  // Antwoorden op een bericht van personeel: zet de ontvanger op die persoon.
  const antwoord = (b: Bericht) => { if (personeel.some(p => p.id === b.vanId)) setAan('p:' + b.vanId); };

  return (
    <section aria-label="Berichten" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, background: '#0d1013', borderLeft: '1px solid #232a31' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: '1px solid #232a31' }}>
        <span style={{ font: "700 14px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', flex: 1 }}>Berichten</span>
        <button onClick={sluit} title="Berichten sluiten" style={{ border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer', padding: 2 }}>{ms('close', 18)}</button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', borderBottom: '1px solid #232a31' }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <select aria-label="Aan" value={aan} onChange={e => setAan(e.target.value)}
            style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13 }}>
            <option value="iedereen">Aan iedereen</option>
            {groepen.length > 0 && <optgroup label="Groep">{groepen.map(([id, n]) => <option key={id} value={'g:' + id}>{'Groep ' + n}</option>)}</optgroup>}
            {personeel.length > 0 && <optgroup label="Persoon">{personeel.map(p => <option key={p.id} value={'p:' + p.id}>{`${p.naam} · ${p.rol}`}</option>)}</optgroup>}
          </select>
          {(['P1', 'P2', 'P3'] as Prio[]).map(p => (
            <button key={p} aria-pressed={prio === p} onClick={() => setPrio(prio === p ? null : p)} title={`Prioriteit ${p}`}
              style={{ minWidth: 36, border: `1px solid ${prio === p ? PRIO[p] : '#2c343c'}`, background: prio === p ? PRIO[p] : 'transparent', color: prio === p ? '#0a0c0e' : PRIO[p], cursor: 'pointer', font: "700 12px 'JetBrains Mono',monospace" }}>
              {p}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <input aria-label="Bericht" value={tekst} maxLength={1000} onChange={e => setTekst(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') verzend(); }}
            placeholder={aan === 'iedereen' ? 'Bericht aan iedereen…' : 'Bericht…'}
            style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 8, fontSize: 14 }} />
          <button aria-label="Verstuur" disabled={bezig || !tekst.trim()} onClick={verzend}
            style={{ border: 0, background: tekst.trim() ? '#f2b33d' : '#5b646d', color: '#0a0c0e', padding: '6px 12px', cursor: 'pointer' }}>
            {ms('send', 18)}
          </button>
        </div>
        {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 12 }}>{fout}</div>}
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {berichten === null && !fout && <div style={{ padding: 12, fontSize: 13, color: '#8a949e' }}>Berichten laden…</div>}
        {berichten !== null && berichten.length === 0 && (
          <div style={{ padding: 16, fontSize: 13, color: '#6b757f', textAlign: 'center' }}>
            Nog geen berichten in dit evenement. Wat je hier stuurt, staat op de telefoon van wie het aangaat.
          </div>
        )}
        {(berichten ?? []).map(b => {
          const vanPersoneel = !b.vanMeldkamer;
          const nieuw = vanPersoneel && b.tijd > gezien;
          return (
            <div key={b.id} data-bericht={b.id} onClick={() => antwoord(b)} title={vanPersoneel ? 'Klik om te antwoorden' : undefined}
              style={{ padding: '7px 12px', borderBottom: '1px solid #161b20', borderLeft: `3px solid ${b.prioriteit ? PRIO[b.prioriteit] : vanPersoneel ? '#f2b33d' : '#2c343c'}`, background: nieuw ? 'rgba(242,214,75,.06)' : 'transparent', cursor: vanPersoneel ? 'pointer' : 'default' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: "600 11px 'JetBrains Mono',monospace", color: '#8a949e', textTransform: 'uppercase' }}>
                <span style={{ color: '#e6e9ec' }}>{tijd(b.tijd)}</span>
                {b.prioriteit && <span style={{ padding: '0 4px', background: PRIO[b.prioriteit], color: '#0a0c0e', fontWeight: 700 }}>{b.prioriteit}</span>}
                <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: vanPersoneel ? '#f2b33d' : '#8a949e' }}>
                  {b.vanMeldkamer ? `${b.van} → ${b.aanNaam}` : `${b.van} → meldkamer`}
                </span>
              </div>
              <div style={{ fontSize: 14, lineHeight: 1.35 }}>{b.tekst}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
