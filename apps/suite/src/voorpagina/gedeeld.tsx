// Gedeelde stukjes van de voorpagina. Alles hier draait in de browser, met
// vaste demodata: niets praat met de API, websocket of database.
import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Material Symbols, altijd aria-hidden: anders leest een schermlezer de
 *  iconnaam als tekst (CLAUDE.md, "iconnamen in de naam van een knop"). */
export function I({ n, s = 20 }: { n: string; s?: number }) {
  return <span className="vp-i" aria-hidden="true" style={{ fontSize: s }}>{n}</span>;
}

/** Zodat niemand een demo voor een schermafdruk aanziet. */
export function DemoBadge({ children = 'Interactieve demo — klik om te testen' }: { children?: ReactNode }) {
  return <span className="vp-demo-badge"><span className="vp-demo-stip" aria-hidden="true" />{children}</span>;
}

export function klok(d = new Date()): string {
  return d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function mmss(s: number): string {
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

/** Seconden sinds `start` (null = stilstaan), elke seconde bijgewerkt. */
export function useLooptijd(start: number | null): number {
  const [nu, zetNu] = useState(() => Date.now());
  useEffect(() => {
    if (start === null) return;
    zetNu(Date.now());
    const t = window.setInterval(() => zetNu(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [start]);
  return start === null ? 0 : Math.max(0, Math.floor((nu - start) / 1000));
}

/** Een echte SHA-256 over de regel plus de vorige hash: zo werkt de keten in
 *  het logboek ook. Zonder WebCrypto (alleen op http) geen nep-hash maar null. */
export async function sha256(tekst: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tekst));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function kortHash(h: string): string {
  return h.slice(0, 10) + '…' + h.slice(-6);
}

export type LogRegel = { tijd: string; tekst: string; hash?: string | null; soort?: 'goud' | 'groen' | 'rood' };

/** Logregels met hashketen, zoals in het logboek van SAK. De regels gaan op
 *  volgorde de keten in, ook als er twee vlak na elkaar komen. */
export function useHashLog() {
  const [regels, zetRegels] = useState<LogRegel[]>([]);
  const keten = useRef<{ vorige: string; rij: Promise<void>; ronde: number }>({ vorige: '', rij: Promise.resolve(), ronde: 0 });
  const voegToe = (tekst: string, soort?: LogRegel['soort']) => {
    const tijd = klok();
    const k = keten.current;
    const ronde = k.ronde;
    k.rij = k.rij.then(async () => {
      const hash = await sha256(k.vorige + '|' + tijd + '|' + tekst);
      if (ronde !== k.ronde) return; // tussendoor gewist
      k.vorige = hash ?? '';
      zetRegels(r => [...r, { tijd, tekst, hash, soort }]);
    });
  };
  const wis = () => { keten.current.ronde++; keten.current.vorige = ''; zetRegels([]); };
  return { regels, voegToe, wis };
}

export function Logboek({ regels, leeg }: { regels: LogRegel[]; leeg: string }) {
  if (!regels.length) return <p className="vp-log-leeg">{leeg}</p>;
  return (
    <ol className="vp-log" aria-live="polite">
      {regels.map((r, i) => (
        <li key={i} className={r.soort ? 'vp-log-' + r.soort : undefined}>
          <span className="vp-log-tijd">{r.tijd}</span>
          <span className="vp-log-tekst">{r.tekst}</span>
          {r.hash !== undefined && (
            <span className="vp-log-hash" title={r.hash ?? undefined}>
              SHA-256 {r.hash ? kortHash(r.hash) : 'niet beschikbaar in deze browser'}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Rustig naar een sectie scrollen; zonder animatie als iemand dat uit heeft. */
export function naar(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const rustig = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: rustig ? 'auto' : 'smooth', block: 'start' });
}
