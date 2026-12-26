// Berichtenpaneel van de meldkamer, ingericht als een P2000-lijst (Boaz, 08-12-2026):
// nieuwste bovenaan, per regel tijd, prioriteit, van → aan en de tekst. Opmaak
// van de sectie uit specs/SAK Meldkamer.md ("Berichten · iedereen"), uitgebreid
// met de keuze aan wie en een prioriteit.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { datumTijd, getiktBinnen, type Bericht, type Personeelslid, type Prio, type Samenvoeging } from './api';
import { PRIO } from './MobielHulp';
import { groepeer, KlaarRij, Media, MediaKiezer } from './Draad';
import { WERKPLEKKEN, WERKPLEKNAAM, type Werkplek } from './werkplekken';

type Klaar = { id: string; mime: string; naam: string };

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;

export type Ontvanger = { aan: 'iedereen' | 'groep' | 'persoon' | 'samen' | 'werkplek'; aanId: string | null; werkplek?: Werkplek | null };

export function BerichtenPaneel({ berichten, personeel, samen, fout, gezien, bezig, stuur, sluit, samenvoegen, splitsen }: {
  berichten: Bericht[] | null; personeel: Personeelslid[]; samen: Samenvoeging[]; fout: string | null; gezien: string; bezig: boolean;
  stuur: (o: Ontvanger, tekst: string, prio: Prio | null, antwoordOp?: string | null, media?: string[]) => Promise<boolean>;
  /** Zonder `sluit` geen eigen kop: dan staat het in de kolom Communicatie, onder de tab Team. */
  sluit?: () => void;
  samenvoegen: (groepen: string[], naam: string) => Promise<boolean>;
  splitsen: (id: string) => Promise<boolean>;
}) {
  const [aan, setAan] = useState('iedereen');      // 'iedereen' | 'g:<id>' | 'p:<id>' | 's:<id>' | 'w:<werkplek>'
  const [voeg, setVoeg] = useState<{ groepen: string[]; naam: string } | null>(null);
  const [prio, setPrio] = useState<Prio | null>(null);
  const [tekst, setTekst] = useState('');
  const [klaar, setKlaar] = useState<Klaar[]>([]);
  const [reageer, setReageer] = useState<{ op: string; tekst: string; klaar: Klaar[] } | null>(null);
  const [mfout, setMfout] = useState<string | null>(null);
  const groepen = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of personeel) if (p.groepId && p.groep) m.set(p.groepId, p.groep);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [personeel]);
  // Werkplekken waar nu iemand van op shift is. Een bericht aan "Schoonmaak" gaat naar al hun telefoons.
  const werkplekken = useMemo(() => WERKPLEKKEN.filter(w => personeel.some(p => p.werkplek === w)), [personeel]);
  const metExtern = personeel.some(p => p.werkplek === 'extern');
  const inSamen = new Set(samen.flatMap(x => x.groepIds));
  // Is de gekozen samenvoeging net gesplitst (door een collega)? Dan terug naar iedereen.
  useEffect(() => { if (aan.startsWith('s:') && !samen.some(x => 's:' + x.id === aan)) setAan('iedereen'); }, [aan, samen]);
  const ontvanger = (): Ontvanger => aan.startsWith('w:') ? { aan: 'werkplek', aanId: null, werkplek: aan.slice(2) as Werkplek } : aan.startsWith('s:') ? { aan: 'samen', aanId: aan.slice(2) } : aan.startsWith('g:') ? { aan: 'groep', aanId: aan.slice(2) }
    : aan.startsWith('p:') ? { aan: 'persoon', aanId: aan.slice(2) } : { aan: 'iedereen', aanId: null };
  const verzend = async () => {
    if (!tekst.trim() && !klaar.length) return;
    if (await stuur(ontvanger(), tekst.trim(), prio, null, klaar.map(m => m.id))) { setTekst(''); setPrio(null); setKlaar([]); }
  };
  const draden = useMemo(() => groepeer(berichten ?? []), [berichten]);

  return (
    <section aria-label="Berichten" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, background: '#0d1013', borderLeft: '1px solid #232a31' }}>
      {sluit && <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: '1px solid #232a31' }}>
        <span style={{ font: "700 15px Barlow, sans-serif", flex: 1 }}>Berichten</span>
        <button onClick={sluit} title="Berichten sluiten" style={{ border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer', padding: 2 }}>{ms('close', 18)}</button>
      </div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px', borderBottom: '1px solid #232a31' }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <select aria-label="Aan" value={aan} onChange={e => setAan(e.target.value)}
            style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13 }}>
            {/* Extern (politie, handhaving) krijgt "iedereen" niet: alleen wat aan hen gericht is. */}
            <option value="iedereen">{metExtern ? 'Aan iedereen (zonder extern)' : 'Aan iedereen'}</option>
            {werkplekken.length > 1 && <optgroup label="Werkplek">{werkplekken.map(w => <option key={w} value={'w:' + w}>{`${WERKPLEKNAAM[w]} · ${personeel.filter(p => p.werkplek === w).length}`}</option>)}</optgroup>}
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
          <MediaKiezer klaar={klaar} setKlaar={setKlaar} bezig={bezig} setFout={setMfout} />
          <button aria-label="Verstuur" disabled={bezig || (!tekst.trim() && !klaar.length)} onClick={verzend}
            style={{ border: 0, background: tekst.trim() || klaar.length ? '#f2b33d' : '#5b646d', color: '#0a0c0e', padding: '6px 12px', cursor: 'pointer' }}>
            {ms('send', 18)}
          </button>
        </div>
        <KlaarRij klaar={klaar} setKlaar={setKlaar} />
        {(fout || mfout) && <div role="alert" style={{ color: '#ff5f57', fontSize: 12 }}>{mfout ?? fout}</div>}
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
                style={{ flex: 1, border: 0, background: voeg.groepen.length >= 2 ? '#c792ea' : '#5b646d', color: '#0a0c0e', padding: 6, cursor: 'pointer', font: "700 13px Barlow, sans-serif" }}>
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
        {draden.map(d => (
          <div key={d.kop.id} data-draad={d.kop.id} style={{ borderBottom: '1px solid #232a31' }}>
            {[d.kop, ...d.reacties].map((b, n) => {
              const vanPersoneel = !b.vanMeldkamer;
              const nieuw = vanPersoneel && b.tijd > gezien;
              return (
                <div key={b.id} data-bericht={b.id}
                  style={{ padding: n ? '5px 12px 5px 26px' : '7px 12px', borderLeft: `3px solid ${b.prioriteit ? PRIO[b.prioriteit] : vanPersoneel ? '#f2b33d' : '#2c343c'}`, background: nieuw ? 'rgba(242,214,75,.06)' : 'transparent' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, font: "600 11px 'JetBrains Mono',monospace", color: '#8a949e', textTransform: 'uppercase' }}>
                    {n > 0 && ms('subdirectory_arrow_right', 13)}
                    <span style={{ color: '#e6e9ec' }}>{datumTijd(b.tijd)}</span>
                    {b.getikt && getiktBinnen(b.getikt, b.tijd) && <span data-getikt style={{ color: '#f2b33d', textTransform: 'none' }}>{getiktBinnen(b.getikt, b.tijd)}</span>}
                    {b.prioriteit && <span style={{ padding: '0 4px', background: PRIO[b.prioriteit], color: '#0a0c0e', fontWeight: 700 }}>{b.prioriteit}</span>}
                    <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: vanPersoneel ? '#f2b33d' : '#8a949e' }}>
                      {b.vanMeldkamer ? `${b.van} → ${b.aanNaam}${b.gesplitst ? ' · gesplitst' : ''}` : `${b.van} → meldkamer`}
                    </span>
                  </div>
                  {b.tekst && <div style={{ fontSize: 14, lineHeight: 1.35 }}>{b.tekst}</div>}
                  <Media b={b} basis="/api/sak/berichten" klein />
                </div>
              );
            })}
            {reageer?.op === d.kop.id ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 12px 8px 26px' }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input aria-label="Reactie" autoFocus value={reageer.tekst} maxLength={1000} placeholder="Reactie in deze draad…"
                    onChange={e => setReageer({ ...reageer, tekst: e.target.value })}
                    onKeyDown={async e => { if (e.key === 'Enter' && (reageer.tekst.trim() || reageer.klaar.length) && await stuur(ontvanger(), reageer.tekst.trim(), null, d.kop.id, reageer.klaar.map(m => m.id))) setReageer(null); }}
                    style={{ flex: 1, minWidth: 0, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 6, fontSize: 13 }} />
                  <MediaKiezer klaar={reageer.klaar} setKlaar={k => setReageer(r => r && { ...r, klaar: k })} bezig={bezig} setFout={setMfout} />
                  <button aria-label="Reactie versturen" disabled={bezig || (!reageer.tekst.trim() && !reageer.klaar.length)}
                    onClick={async () => { if (await stuur(ontvanger(), reageer.tekst.trim(), null, d.kop.id, reageer.klaar.map(m => m.id))) setReageer(null); }}
                    style={{ border: 0, background: '#f2b33d', color: '#0a0c0e', padding: '4px 10px', cursor: 'pointer' }}>{ms('send', 16)}</button>
                  <button aria-label="Annuleer" onClick={() => setReageer(null)} style={{ border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer' }}>{ms('close', 16)}</button>
                </div>
                <KlaarRij klaar={reageer.klaar} setKlaar={k => setReageer({ ...reageer, klaar: k })} />
              </div>
            ) : (
              <button onClick={() => setReageer({ op: d.kop.id, tekst: '', klaar: [] })}
                style={{ display: 'flex', alignItems: 'center', gap: 4, border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer', fontSize: 12, padding: '2px 12px 6px 26px' }}>
                {ms('reply', 14)}Reageer{d.reacties.length ? ` · ${d.reacties.length}` : ''}
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
