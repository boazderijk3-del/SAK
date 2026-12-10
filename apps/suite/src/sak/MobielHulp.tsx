// Hulpknoppen en berichten in SAK Mobiel (Boaz, 08-12-2026). Geen ontwerp in het
// pakket: opgebouwd uit de tokens en de onderdelen van specs/SAK Mobiel.md
// (knopmaten, kaarten, de berichtenlijst onder "isBer").
import { KOP } from './stijl';
import { useState, type CSSProperties } from 'react';
import { datumTijd, tijd, type Bericht } from './api';
import type { Hulpvraag, Knop } from './mobiel-api';
import { groepeer, KlaarRij, Media, MediaKiezer } from './Draad';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const kop: CSSProperties = { ...KOP };
const knopTekst: CSSProperties = { font: "700 15px Barlow, sans-serif" };
export const PRIO: Record<string, string> = { P1: '#ff5f57', P2: '#ff9f43', P3: '#4fd18b' };
const MEDISCH = '#5cc8ff';

// Kleuren van Boaz: rood P1, oranje P2, groen P3, medisch blauw.
const KNOP: Record<Knop, { titel: string; sub: string; icoon: string; kleur: string; uitleg: string }> = {
  rood: { titel: 'Spoed', sub: 'P1 · rennen', icoon: 'e911_emergency', kleur: PRIO.P1, uitleg: 'Met spoed hulp nodig. Het interventieteam komt rennen.' },
  oranje: { titel: 'Assistentie', sub: 'P2 · lopen', icoon: 'directions_walk', kleur: PRIO.P2, uitleg: 'Assistentie nodig. Het team hoeft niet te rennen, maar komt lopend.' },
  groen: { titel: 'Hulp', sub: 'P3 · geen haast', icoon: 'support', kleur: PRIO.P3, uitleg: 'Hulp nodig, zonder haast.' },
  sanitair: { titel: 'Sanitair', sub: 'pauze · wc · eten', icoon: 'wc', kleur: '#c9d1d9', uitleg: 'Even weg van je positie. De centralist geeft akkoord.' },
  ehbo: { titel: 'EHBO', sub: 'ongeval', icoon: 'medical_services', kleur: MEDISCH, uitleg: 'Er is een ongeval. De meldkamer stuurt EHBO naar je positie.' },
};
const REDENEN = ['Pauze', 'WC', 'Eten'];

export function HulpKnoppen({ hulp, positie, bezig, verstuur, sluit, compact = false }: {
  hulp: Hulpvraag[] | null; positie: string; bezig: boolean;
  /** Terwijl er een opdracht loopt: één rij kleine knoppen, zodat de opdracht bovenaan past. */
  compact?: boolean;
  verstuur: (knop: Knop, reden: string | null, tekst: string) => Promise<boolean>;
  sluit: (id: string) => void;
}) {
  const [open, setOpen] = useState<{ knop: Knop; reden: string | null; tekst: string } | null>(null);
  const lopend = (hulp ?? []).filter(h => h.status === 'Nieuw' || h.status === 'In behandeling');
  const k = open ? KNOP[open.knop] : null;

  const groot = (knop: Knop) => {
    const d = KNOP[knop];
    return (
      <button key={knop} data-knop={knop} onClick={() => setOpen({ knop, reden: null, tekst: '' })}
        style={{ minHeight: 96, border: 0, background: d.kleur, color: '#0a0c0e', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, padding: 6 }}>
        {ms(d.icoon, 30)}
        <span style={{ font: "700 18px Barlow, sans-serif" }}>{d.titel}</span>
        <span style={{ font: "600 11px 'JetBrains Mono',monospace" }}>{d.sub}</span>
      </button>
    );
  };
  const klein = (knop: Knop) => {
    const d = KNOP[knop];
    return (
      <button key={knop} data-knop={knop} onClick={() => setOpen({ knop, reden: null, tekst: '' })}
        style={{ minHeight: 64, border: `2px solid ${knop === 'ehbo' ? MEDISCH : '#2c343c'}`, background: '#12161a', color: knop === 'ehbo' ? MEDISCH : '#e6e9ec', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, padding: '6px 10px' }}>
        {ms(d.icoon, 26)}
        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
          <span style={{ font: "700 17px Barlow, sans-serif" }}>{d.titel}</span>
          <span style={{ fontSize: 12, color: '#8a949e' }}>{d.sub}</span>
        </span>
      </button>
    );
  };

  const mini = (knop: Knop) => {
    const d = KNOP[knop], vol = knop === 'rood' || knop === 'oranje' || knop === 'groen';
    return (
      <button key={knop} data-knop={knop} onClick={() => setOpen({ knop, reden: null, tekst: '' })} title={`${d.titel} · ${d.sub}`}
        style={{ minHeight: 58, border: vol ? 0 : `2px solid ${knop === 'ehbo' ? MEDISCH : '#2c343c'}`, background: vol ? d.kleur : '#12161a', color: vol ? '#0a0c0e' : knop === 'ehbo' ? MEDISCH : '#e6e9ec', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, padding: 4 }}>
        {ms(d.icoon, 22)}
        <span style={{ fontSize: 12, fontWeight: 700 }}>{knop === 'oranje' ? 'Assist' : d.titel}</span>
      </button>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={kop}>Hulp nodig?</div>
      {compact ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,minmax(0,1fr))', gap: 6 }}>
          {(['rood', 'oranje', 'groen', 'sanitair', 'ehbo'] as Knop[]).map(mini)}
        </div>
      ) : <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 6 }}>
          {(['rood', 'oranje', 'groen'] as Knop[]).map(groot)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 6 }}>
          {(['sanitair', 'ehbo'] as Knop[]).map(klein)}
        </div>
      </>}

      {lopend.map(h => {
        const d = KNOP[h.knop];
        let regel: [string, string];
        if (h.knop === 'sanitair') {
          regel = !h.akkoord ? ['Wacht op akkoord van de centralist', '#f2d64b']
            : h.akkoord.akkoord ? [`Akkoord van ${h.akkoord.naam}${h.akkoord.tekst ? ': ' + h.akkoord.tekst : ''}`, '#4fd18b']
            : [`Even wachten${h.akkoord.tekst ? ': ' + h.akkoord.tekst : ''} (${h.akkoord.naam})`, '#ff9f43'];
        } else {
          regel = h.status === 'Nieuw' ? ['Verstuurd · wacht tot de meldkamer hem oppakt', '#f2d64b'] : [`Opgepakt door ${h.opgepakt}`, '#4fd18b'];
        }
        return (
          <div key={h.id} data-hulpvraag={h.knop} role="status"
            style={{ border: '1px solid #232a31', borderLeft: `4px solid ${d.kleur}`, background: '#12161a', padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ flex: 1, fontSize: 16, fontWeight: 700 }}>{h.knop === 'sanitair' ? h.tekst : d.titel}</span>
              <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{h.nummer} · {tijd(h.tijd)}</span>
            </div>
            <div style={{ fontSize: 14, color: regel[1] }}>{regel[0]}</div>
            {h.zelfSluiten && (
              <button disabled={bezig} onClick={() => sluit(h.id)}
                style={{ alignSelf: 'flex-start', minHeight: 44, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '0 12px', cursor: 'pointer', fontSize: 14 }}>
                {h.knop === 'sanitair' ? 'Ik ben terug' : 'Niet meer nodig'}
              </button>
            )}
          </div>
        );
      })}

      {open && k && (
        <div role="dialog" aria-label={k.titel} style={{ position: 'absolute', inset: 0, zIndex: 7, background: '#0a0c0e', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', background: k.kleur, color: '#0a0c0e', flex: 'none' }}>
            {ms(k.icoon, 26)}
            <span style={{ flex: 1, font: "700 21px Barlow, sans-serif" }}>{k.titel}</span>
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 16px', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontSize: 18, lineHeight: 1.4 }}>{k.uitleg}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16 }}>
              {ms('location_on', 22, { color: '#f2b33d' })}
              {positie ? `Je positie: ${positie}` : 'Je hebt nog geen positie. Zeg in de toelichting waar je bent.'}
            </div>
            {open.knop === 'sanitair' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 6 }}>
                {REDENEN.map(r => (
                  <button key={r} aria-pressed={open.reden === r} onClick={() => setOpen({ ...open, reden: r })}
                    style={{ minHeight: 56, border: `2px solid ${open.reden === r ? '#f2b33d' : '#2c343c'}`, background: open.reden === r ? '#f2b33d' : 'transparent', color: open.reden === r ? '#0a0c0e' : '#e6e9ec', cursor: 'pointer', fontSize: 16, fontWeight: 600 }}>
                    {r}
                  </button>
                ))}
              </div>
            )}
            <input aria-label="Toelichting" placeholder={positie ? 'Toelichting (optioneel)' : 'Waar ben je?'} value={open.tekst} maxLength={500}
              onChange={e => setOpen({ ...open, tekst: e.target.value })}
              style={{ width: '100%', minWidth: 0, minHeight: 52, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '0 12px', fontSize: 16 }} />
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 14, color: '#8a949e', lineHeight: 1.45 }}>
              {ms('settings_input_antenna', 20)}
              <span>Kan het? Geef het ook door via de portofoon.</span>
            </div>
          </div>
          <div style={{ padding: '14px 16px 20px', borderTop: '1px solid #232a31', display: 'flex', flexDirection: 'column', gap: 8, flex: 'none' }}>
            <button disabled={bezig || (open.knop === 'sanitair' && !open.reden)}
              onClick={async () => { if (await verstuur(open.knop, open.reden, open.tekst)) setOpen(null); }}
              style={{ width: '100%', minHeight: 72, border: 0, background: open.knop === 'sanitair' && !open.reden ? '#5b646d' : k.kleur, color: '#0a0c0e', cursor: 'pointer', font: "700 25px Barlow, sans-serif" }}>
              Versturen
            </button>
            <button onClick={() => setOpen(null)}
              style={{ width: '100%', minHeight: 52, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', ...knopTekst }}>
              Annuleer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Wat er bovenaan een berichtregel staat, P2000-stijl: van → aan. */
export function vanAan(b: Bericht, ikId: string | null): string {
  const van = b.vanId === ikId ? 'Jij' : b.vanMeldkamer ? `Meldkamer (${b.van})` : b.van;
  const aan = b.aan === 'persoon' && b.aanId === ikId ? 'jou' : b.aanNaam;
  return `${van} → ${aan}`;
}

// Snelle berichten uit het prototype ('Op post', 'Rustig'); "Assistentie nodig" en
// "Pauze" zijn nu de hulpknoppen, dus hier niet nog eens.
const SNEL = ['Op post', 'Rustig', 'Begrepen', 'Druk hier'];

type Klaar = { id: string; mime: string; naam: string };

export function MobielBerichten({ berichten, ikId, gezien, bezig, stuur, positie }: {
  berichten: Bericht[] | null; ikId: string | null; gezien: string; bezig: boolean; positie: string;
  stuur: (tekst: string, antwoordOp?: string | null, media?: string[]) => Promise<boolean>;
}) {
  const [tekst, setTekst] = useState('');
  const [klaar, setKlaar] = useState<Klaar[]>([]);
  const [reageer, setReageer] = useState<{ op: string; tekst: string; klaar: Klaar[] } | null>(null);
  const [mfout, setMfout] = useState<string | null>(null);
  const verzend = async (t: string) => {
    if ((t.trim() || klaar.length) && await stuur(t.trim(), null, klaar.map(m => m.id))) { setTekst(''); setKlaar([]); }
  };
  const draden = groepeer(berichten ?? []);
  const regel = (b: Bericht, reactie: boolean) => {
    const nieuw = b.vanId !== ikId && b.tijd > gezien;
    return (
      <div key={b.id} data-bericht={b.id}
        style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: reactie ? '7px 10px 7px 22px' : '9px 10px', borderLeft: `3px solid ${b.prioriteit ? PRIO[b.prioriteit] : b.vanId === ikId ? '#2c343c' : '#f2b33d'}`, background: nieuw ? 'rgba(242,214,75,.06)' : 'transparent' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>
          {reactie && ms('subdirectory_arrow_right', 14)}
          <span style={{ color: '#e6e9ec' }}>{datumTijd(b.tijd)}</span>
          {b.prioriteit && <span style={{ padding: '0 5px', background: PRIO[b.prioriteit], color: '#0a0c0e', fontWeight: 700 }}>{b.prioriteit}</span>}
          <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textTransform: 'uppercase' }}>{vanAan(b, ikId)}</span>
        </div>
        {b.tekst && <div style={{ fontSize: 16, lineHeight: 1.35 }}>{b.tekst}</div>}
        <Media b={b} basis="/api/mobiel/berichten" />
      </div>
    );
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={kop}>Berichten · meldkamer</div>
      <div style={{ display: 'flex', gap: 6 }}>
        <input aria-label="Bericht aan de meldkamer" value={tekst} maxLength={1000} placeholder="Bericht aan de meldkamer…"
          onChange={e => setTekst(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') verzend(tekst); }}
          style={{ flex: 1, minWidth: 0, minHeight: 52, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 10, fontSize: 16 }} />
        <MediaKiezer klaar={klaar} setKlaar={setKlaar} bezig={bezig} setFout={setMfout} groot />
        <button aria-label="Verstuur" disabled={bezig || (!tekst.trim() && !klaar.length)} onClick={() => verzend(tekst)}
          style={{ minWidth: 56, border: 0, background: '#f2b33d', color: '#0a0c0e', cursor: 'pointer' }}>
          {ms('send', 24)}
        </button>
      </div>
      <KlaarRij klaar={klaar} setKlaar={setKlaar} />
      {mfout && <div role="alert" style={{ color: '#ff5f57', fontSize: 14 }}>{mfout}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 6 }}>
        {SNEL.map(q => (
          <button key={q} disabled={bezig} onClick={() => stuur(q + (positie && q !== 'Begrepen' ? ' · ' + positie : ''))}
            style={{ minHeight: 48, border: '1px solid #2c343c', background: '#12161a', color: '#e6e9ec', cursor: 'pointer', fontSize: 14 }}>
            {q}
          </button>
        ))}
      </div>
      {berichten === null && <div style={{ fontSize: 15, color: '#8a949e' }}>Berichten laden…</div>}
      {berichten !== null && berichten.length === 0 && (
        <div style={{ padding: 18, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 15, textAlign: 'center' }}>
          Nog geen berichten. Wat de meldkamer aan iedereen, je groep of jou stuurt, komt hier.
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {draden.map(d => (
          <div key={d.kop.id} data-draad={d.kop.id} style={{ border: '1px solid #232a31', background: '#0d1013' }}>
            {regel(d.kop, false)}
            {d.reacties.map(r => regel(r, true))}
            {reageer?.op === d.kop.id ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderTop: '1px solid #232a31' }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input aria-label="Reactie" autoFocus value={reageer.tekst} maxLength={1000} placeholder="Reactie…"
                    onChange={e => setReageer({ ...reageer, tekst: e.target.value })}
                    style={{ flex: 1, minWidth: 0, minHeight: 48, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 10, fontSize: 16 }} />
                  <MediaKiezer klaar={reageer.klaar} setKlaar={k => setReageer(r => r && { ...r, klaar: k })} bezig={bezig} setFout={setMfout} groot />
                  <button aria-label="Reactie versturen" disabled={bezig || (!reageer.tekst.trim() && !reageer.klaar.length)}
                    onClick={async () => { if (await stuur(reageer.tekst.trim(), d.kop.id, reageer.klaar.map(m => m.id))) setReageer(null); }}
                    style={{ minWidth: 52, border: 0, background: '#f2b33d', color: '#0a0c0e', cursor: 'pointer' }}>{ms('send', 22)}</button>
                </div>
                <KlaarRij klaar={reageer.klaar} setKlaar={k => setReageer({ ...reageer, klaar: k })} />
                <button onClick={() => setReageer(null)} style={{ alignSelf: 'flex-start', border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer', fontSize: 13, padding: 0 }}>Annuleer</button>
              </div>
            ) : (
              <button onClick={() => setReageer({ op: d.kop.id, tekst: '', klaar: [] })}
                style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', minHeight: 40, border: 0, borderTop: '1px solid #232a31', background: 'transparent', color: '#c3cad1', cursor: 'pointer', fontSize: 14, padding: '0 10px' }}>
                {ms('reply', 18)}Reageer{d.reacties.length ? ` · ${d.reacties.length} ${d.reacties.length === 1 ? 'reactie' : 'reacties'}` : ''}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
