// Berichten als draad (Boaz, 08-12-2026): "alles wat bij een bericht hoort blijft
// bij elkaar staan, incl. gestuurde media zoals foto's en filmpjes". Gedeeld door
// de meldkamer en de telefoon. De server legt elke reactie aan het EERSTE bericht
// van de draad (antwoordOp), dus groeperen is hier één stap diep.
import { useRef, useState, type CSSProperties } from 'react';
import { ApiFout, type Bericht } from './api';
import { fotoNaarData } from './incident-api';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;

export type Draad = { kop: Bericht; reacties: Bericht[]; laatst: string };

/** Draden, nieuwste activiteit bovenaan; reacties oud → nieuw eronder.
 *  Een reactie waarvan het eerste bericht niet (meer) in de lijst staat, wordt zelf een draad. */
export function groepeer(berichten: Bericht[]): Draad[] {
  const kop = new Map<string, Draad>();
  for (const b of berichten) if (!b.antwoordOp) kop.set(b.id, { kop: b, reacties: [], laatst: b.tijd });
  const uit = [...kop.values()];
  for (const b of berichten) {
    if (!b.antwoordOp) continue;
    const d = kop.get(b.antwoordOp);
    if (d) { d.reacties.push(b); if (b.tijd > d.laatst) d.laatst = b.tijd; }
    else uit.push({ kop: b, reacties: [], laatst: b.tijd });
  }
  for (const d of uit) d.reacties.sort((a, b) => a.tijd.localeCompare(b.tijd));
  return uit.sort((a, b) => b.laatst.localeCompare(a.laatst));
}

/** Foto's en filmpjes van één bericht. `basis`: /api/sak/berichten of /api/mobiel/berichten. */
export function Media({ b, basis, klein = false }: { b: Bericht; basis: string; klein?: boolean }) {
  if (!b.media?.length) return null;
  const h = klein ? 120 : 200;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
      {b.media.map(m => {
        const src = `${basis}/${b.id}/media/${m.id}`;
        return m.mime.startsWith('video/')
          ? <video key={m.id} data-media="video" src={src} controls playsInline preload="metadata"
              style={{ maxWidth: '100%', maxHeight: h, background: '#000', border: '1px solid #2c343c' }} />
          : <a key={m.id} href={src} target="_blank" rel="noreferrer">
              <img data-media="foto" src={src} alt={`Foto bij bericht van ${b.van}`} loading="lazy"
                style={{ display: 'block', maxWidth: '100%', maxHeight: h, objectFit: 'cover', border: '1px solid #2c343c' }} />
            </a>;
      })}
    </div>
  );
}

const MAX_FILM = 20 * 1024 * 1024;

/** Eén bestand naar de server; foto's eerst verkleind. Geeft het media-id terug. */
export async function upload(bestand: File): Promise<{ id: string; mime: string }> {
  let body: Blob = bestand;
  if (bestand.type.startsWith('video/')) {
    if (bestand.size > MAX_FILM) throw new ApiFout(413, 'Dit filmpje is groter dan 20 MB. Neem een korter filmpje op.');
  } else if (bestand.type.startsWith('image/')) {
    body = await (await fetch(await fotoNaarData(bestand))).blob();
  } else {
    throw new ApiFout(422, 'Alleen foto\'s en filmpjes.');
  }
  let r: Response;
  try {
    r = await fetch('/api/berichten/media', { method: 'POST', credentials: 'same-origin', body, headers: { 'Content-Type': body.type || 'application/octet-stream' } });
  } catch {
    throw new ApiFout(0, 'Geen verbinding met de server.');
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`);
  return d;
}

/** Knop "foto of filmpje" plus de rij van wat er al klaarstaat. */
export function MediaKiezer({ klaar, setKlaar, bezig, setFout, groot = false }: {
  klaar: { id: string; mime: string; naam: string }[];
  setKlaar: (m: { id: string; mime: string; naam: string }[]) => void;
  bezig: boolean; setFout: (f: string | null) => void; groot?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [laden, setLaden] = useState(false);
  return (
    <>
      <input ref={ref} type="file" accept="image/*,video/*" multiple hidden aria-label="Foto of filmpje kiezen"
        onChange={async e => {
          const lijst = Array.from(e.target.files ?? []).slice(0, 6 - klaar.length);
          e.target.value = '';
          if (!lijst.length) return;
          setLaden(true);
          const erbij = [...klaar];
          try {
            for (const f of lijst) erbij.push({ ...(await upload(f)), naam: f.name });
            setFout(null);
          } catch (x) { setFout((x as ApiFout).message); }
          finally { setKlaar(erbij); setLaden(false); }
        }} />
      <button type="button" aria-label="Foto of filmpje toevoegen" title="Foto of filmpje" disabled={bezig || laden || klaar.length >= 6}
        onClick={() => ref.current?.click()}
        style={{ minWidth: groot ? 52 : 34, minHeight: groot ? 52 : undefined, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {laden ? ms('hourglass_top', groot ? 22 : 16) : ms('add_a_photo', groot ? 22 : 16)}
      </button>
    </>
  );
}

export function KlaarRij({ klaar, setKlaar }: { klaar: { id: string; mime: string; naam: string }[]; setKlaar: (m: { id: string; mime: string; naam: string }[]) => void }) {
  if (!klaar.length) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
      {klaar.map(m => (
        <span key={m.id} data-klaar style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '2px 6px', border: '1px solid #2c343c', fontSize: 12, color: '#c3cad1' }}>
          {ms(m.mime.startsWith('video/') ? 'movie' : 'image', 14)}
          <span style={{ maxWidth: 140, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.naam}</span>
          <button type="button" aria-label={`${m.naam} weghalen`} onClick={() => setKlaar(klaar.filter(x => x.id !== m.id))}
            style={{ border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer', padding: 0 }}>{ms('close', 14)}</button>
        </span>
      ))}
    </div>
  );
}
