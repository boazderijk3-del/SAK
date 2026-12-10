// Beheer: verdieping bij de hulpknop (Boaz 10-12-2026; docs/verdieping.md).
// Aan/uit per evenement, het pand (laagste/hoogste verdieping, hoogte), welke
// telefoon de referentie is, en "iedereen staat nu op verdieping N" om te ijken.
// Wie niet geijkt is, is goud: daar moet een mens naar kijken.
import { KOP } from './stijl';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { ApiFout, tijd } from './api';

const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0 };
const knop = (sterk = false): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? '#f2b33d' : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '6px 10px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});

type Stand = {
  aan: boolean; laagste: number; hoogste: number; hoogteM: number;
  referentieGebruiker: string | null; referentieNaam: string | null; referentieVerdieping: number; ingangVerdieping: number;
  laatsteReferentie: { tijd: string; hpa: number; secondenGeleden: number } | null;
  ijkvenster: { verdieping: number; openTot: string } | null;
  geijkt: Record<string, { tijd: string; verdieping: number; bron: string; bruikbaar: boolean }>;
};
type Instelling = Pick<Stand, 'aan' | 'laagste' | 'hoogste' | 'hoogteM' | 'referentieGebruiker' | 'referentieVerdieping' | 'ingangVerdieping'>;

const naam = (n: number) => n === 0 ? 'Begane grond' : n < 0 ? `Kelder ${-n}` : `${n}e verdieping`;

export function VerdiepingBeheer({ pid, personeel }: { pid: string; personeel: { id: string; naam: string }[] }) {
  const [s, setS] = useState<Stand | null>(null);
  const [ins, setIns] = useState<Instelling | null>(null);
  const [ijkOp, setIjkOp] = useState(0);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const pad = `/api/sak/beheer/${pid}/verdieping`;

  const haal = useCallback(async (sub = '', body?: unknown) => {
    try {
      const r = await fetch(pad + sub, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const x = await r.json().catch(() => null);
      if (!r.ok) throw new ApiFout(r.status, x?.detail?.fout ?? `Fout ${r.status}`);
      setS(x as Stand); setFout(null);
      return x as Stand;
    } catch (e) { setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'); return null; }
  }, [pad]);
  useEffect(() => { void haal().then(x => { if (x) { setIns(x); setIjkOp(x.ingangVerdieping); } }); }, [haal]);
  // Terwijl hij aan staat: elke 10 s (laatste referentiemeting, wie zich ijkte).
  useEffect(() => { if (!s?.aan) return; const t = setInterval(() => void haal(), 10_000); return () => clearInterval(t); }, [s?.aan, haal]);

  const bewaar = async (n: Instelling) => { setBezig(true); const x = await haal('', n); if (x) setIns(x); setBezig(false); };
  const verdiepingen = ins ? Array.from({ length: ins.hoogste - ins.laagste + 1 }, (_, i) => ins.laagste + i) : [];
  const kies = (label: string, v: number, zet: (n: number) => void) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: '#8a949e' }}>
      {label}
      <select aria-label={label} value={v} onChange={e => zet(Number(e.target.value))} style={invoer}>
        {verdiepingen.map(n => <option key={n} value={n}>{naam(n)}</option>)}
      </select>
    </label>
  );
  const getal = (label: string, v: number, zet: (n: number) => void, stap = 1) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: '#8a949e' }}>
      {label}
      <input aria-label={label} type="number" step={stap} value={v} onChange={e => zet(Number(e.target.value))} style={{ ...invoer, width: '100%' }} />
    </label>
  );
  const ref = s?.laatsteReferentie;
  const refGoed = !!ref && ref.secondenGeleden < 120;
  const nietGeijkt = s ? personeel.filter(p => !s.geijkt[p.id]?.bruikbaar && p.id !== s.referentieGebruiker) : [];

  return (
    <section style={paneel} aria-label="Verdieping bij de hulpknop">
      <div style={KOP}>Verdieping bij de hulpknop</div>
      <div style={{ fontSize: 12, color: '#6b757f', lineHeight: 1.45 }}>
        Alleen met de Android-app: die meet de luchtdruk bij een hulpknop, en de meldkamer ziet op welke verdieping het is. Telefoons meten alleen bij het ijken en bij een hulpknop, niet tussendoor.
        Eén telefoon met de app blijft op een vaste plek liggen als referentie (haalt het weer eruit).
      </div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{fout}</div>}
      {!ins && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
      {ins && s && <>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
          <input type="checkbox" checked={ins.aan} disabled={bezig} onChange={e => { const n = { ...ins, aan: e.target.checked }; setIns(n); void bewaar(n); }} />
          Aan voor dit evenement
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 8 }}>
          {getal('Laagste', ins.laagste, n => setIns({ ...ins, laagste: n }))}
          {getal('Hoogste', ins.hoogste, n => setIns({ ...ins, hoogste: n }))}
          {getal('Hoogte per verdieping (m)', ins.hoogteM, n => setIns({ ...ins, hoogteM: n }), 0.1)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 8 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: '#8a949e' }}>
            Referentietelefoon
            <select aria-label="Referentietelefoon" value={ins.referentieGebruiker ?? ''} onChange={e => setIns({ ...ins, referentieGebruiker: e.target.value || null })} style={invoer}>
              <option value="">Nog niemand</option>
              {personeel.map(p => <option key={p.id} value={p.id}>{p.naam}</option>)}
            </select>
          </label>
          {kies('Referentie ligt op', ins.referentieVerdieping, n => setIns({ ...ins, referentieVerdieping: n }))}
          {kies('Inchecken (ingang) is op', ins.ingangVerdieping, n => setIns({ ...ins, ingangVerdieping: n }))}
        </div>
        <button disabled={bezig} onClick={() => void bewaar(ins)} style={{ ...knop(), alignSelf: 'flex-start' }}>Instellingen bewaren</button>

        {s.aan && <>
          <div data-referentiestand style={{ fontSize: 13, color: refGoed ? '#4fd18b' : '#f2b33d' }}>
            {!s.referentieNaam ? 'Wijs een referentietelefoon aan: zonder referentie blijft de verdieping onbekend.'
              : !ref ? `${s.referentieNaam}: nog geen meting. Open de app op die telefoon.`
              : `${s.referentieNaam}: laatste meting ${tijd(ref.tijd)}${refGoed ? '' : ' — te lang geleden, kijk naar die telefoon'}`}
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13 }}>Iedereen staat nu op</span>
            <select aria-label="Ijken op verdieping" value={ijkOp} onChange={e => setIjkOp(Number(e.target.value))} style={invoer}>
              {verdiepingen.map(n => <option key={n} value={n}>{naam(n)}</option>)}
            </select>
            <button disabled={bezig} style={knop(true)} onClick={async () => { setBezig(true); await haal('/ijk', { verdieping: ijkOp }); setBezig(false); }}>Nu ijken</button>
          </div>
          {s.ijkvenster && <div style={{ fontSize: 12, color: '#8a949e' }}>Ijken loopt tot {tijd(s.ijkvenster.openTot)}: telefoons met de app open ijken zich nu.</div>}
          <div style={{ fontSize: 13 }}>
            <div style={{ color: '#8a949e', marginBottom: 4 }}>Geijkt in deze dienst: {personeel.length - nietGeijkt.length - (s.referentieGebruiker ? 1 : 0)} van {personeel.length - (s.referentieGebruiker ? 1 : 0)}</div>
            {nietGeijkt.length > 0 && (
              <div data-niet-geijkt style={{ color: '#f2b33d', lineHeight: 1.45 }}>
                Niet geijkt (verdieping blijft onbekend; Chrome of iPhone kan niet): {nietGeijkt.map(p => p.naam).join(', ')}
              </div>
            )}
          </div>
        </>}
      </>}
    </section>
  );
}
