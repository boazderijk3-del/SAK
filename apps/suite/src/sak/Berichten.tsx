// Berichtenpaneel van de meldkamer, ingericht als een P2000-lijst (Boaz, 08-12-2026):
// nieuwste bovenaan, per regel tijd, prioriteit, van → aan en de tekst. Opmaak
// van de sectie uit specs/SAK Meldkamer.md ("Berichten · iedereen"), uitgebreid
// met de keuze aan wie en een prioriteit.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { tijd, type Bericht, type Personeelslid, type Prio, type Samenvoeging } from './api';
import { PRIO } from './MobielHulp';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;

export type Ontvanger = { aan: 'iedereen' | 'groep' | 'persoon' | 'samen'; aanId: string | null };

export function BerichtenPaneel({ berichten, personeel, samen, fout, gezien, bezig, stuur, sluit, samenvoegen, splitsen }: {
  berichten: Bericht[] | null; personeel: Personeelslid[]; samen: Samenvoeging[]; fout: string | null; gezien: string; bezig: boolean;
  stuur: (o: Ontvanger, tekst: string, prio: Prio | null) => Promise<boolean>;
  sluit: () => void;
  samenvoegen: (groepen: string[], naam: string) => Promise<boolean>;
  splitsen: (id: string) => Promise<boolean>;
}) {
  const [aan, setAan] = useState('iedereen');      // 'iedereen' | 'g:<id>' | 'p:<id>' | 's:<id>'
  const [voeg, setVoeg] = useState<{ groepen: string[]; naam: string } | null>(null);
  const [prio, setPrio] = useState<Prio | null>(null);
  const [tekst, setTekst] = useState('');
  const groepen = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of personeel) if (p.groepId && p.groep) m.set(p.groepId, p.groep);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [personeel]);
  const inSamen = new Set(samen.flatMap(x => x.groepIds));
  // Is de gekozen samenvoeging net gesplitst (door een collega)? Dan terug naar iedereen.
  useEffect(() => { if (aan.startsWith('s:') && !samen.some(x => 's:' + x.id === aan)) setAan('iedereen'); }, [aan, samen]);
  const ontvanger = (): Ontvanger => aan.startsWith('s:') ? { aan: 'samen', aanId: aan.slice(2) } : aan.startsWith('g:') ? { aan: 'groep', aanId: aan.slice(2) }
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
            {samen.length > 0 && <optgroup label="Samengevoegd">{samen.map(x => <option key={x.id} value={'s:' + x.id}>{x.titel}</option>)}</optgroup>}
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
        {samen.map(x => (
          <div key={x.id} data-samen={x.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px', border: '1px solid #c792ea', background: 'rgba(199,146,234,.06)', fontSize: 12 }}>
            {ms('join', 16, { color: '#c792ea' })}
            <span style={{ flex: 1, minWidth: 0 }}>Samen: {x.titel}</span>
            <button disabled={bezig} onClick={() => splitsen(x.id)}
              style={{ border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '3px 8px', cursor: 'pointer', fontSize: 12 }}>Splitsen</button>
          </div>
        ))}
        {voeg ? (
          <div aria-label="Groepen samenvoegen" role="group" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px dashed #c792ea' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {groepen.filter(([id]) => !inSamen.has(id)).map(([id, n]) => {
                const on = voeg.groepen.includes(id);
                return (
                  <button key={id} aria-pressed={on} onClick={() => setVoeg({ ...voeg, groepen: on ? voeg.groepen.filter(x => x !== id) : [...voeg.groepen, id] })}
                    style={{ border: `1px solid ${on ? '#c792ea' : '#2c343c'}`, background: on ? '#c792ea' : 'transparent', color: on ? '#0a0c0e' : '#e6e9ec', padding: '4px 8px', cursor: 'pointer', fontSize: 12 }}>
                    {n}
                  </button>
                );
              })}
              {groepen.filter(([id]) => !inSamen.has(id)).length < 2 && <span style={{ fontSize: 12, color: '#8a949e' }}>Er zijn geen twee losse groepen met mensen erin.</span>}
            </div>
            <input aria-label="Waarvoor" value={voeg.naam} maxLength={100} onChange={e => setVoeg({ ...voeg, naam: e.target.value })}
              placeholder="Waarvoor? bv. vechtpartij foyer (optioneel)"
              style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 6, fontSize: 13 }} />
            <div style={{ display: 'flex', gap: 6 }}>
              <button disabled={bezig || voeg.groepen.length < 2}
                onClick={async () => { if (await samenvoegen(voeg.groepen, voeg.naam)) setVoeg(null); }}
                style={{ flex: 1, border: 0, background: voeg.groepen.length >= 2 ? '#c792ea' : '#5b646d', color: '#0a0c0e', padding: 6, cursor: 'pointer', font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>
                Samenvoegen
              </button>
              <button onClick={() => setVoeg(null)} style={{ border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '4px 10px', cursor: 'pointer', fontSize: 12 }}>Annuleer</button>
            </div>
          </div>
        ) : (
          <button onClick={() => setVoeg({ groepen: [], naam: '' })}
            style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 5, border: 0, background: 'transparent', color: '#c792ea', padding: 0, cursor: 'pointer', fontSize: 12 }}>
            {ms('join', 15)}Groepen samenvoegen
          </button>
        )}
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
                  {b.vanMeldkamer ? `${b.van} → ${b.aanNaam}${b.gesplitst ? ' · gesplitst' : ''}` : `${b.van} → meldkamer`}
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
