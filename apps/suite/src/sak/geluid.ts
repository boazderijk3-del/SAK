// Geluid in de meldkamer (audit punt 9, Boaz 10-12-2026): een klein geluid bij
// SPOED, EHBO en een nieuwe publieke melding, met een knop om het uit te zetten.
// Sinds 17-12-2026 ook bij een nieuw bericht in een gesprek (gesprekSignaal.ts).
//
// Geen geluidsbestanden: drie korte tonen uit de Web Audio API, zodat er niets
// te laden is en het ook zonder netwerk klinkt. Een browser laat pas geluid toe
// na een klik of toets op de pagina; tot dan zegt de knop dat eerlijk
// ("klik om geluid toe te staan") in plaats van stil te blijven alsof het aan staat.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Melding } from './api';

export type Soort = 'spoed' | 'ehbo' | 'publiek' | 'bericht';
const SLEUTEL = 'sak-geluid';

// [frequentie Hz, begin s, duur s, golf]
const TONEN: Record<Soort, [number, number, number, OscillatorType][]> = {
  // Drie korte, hoge piepjes: niet te missen.
  spoed: [[880, 0, 0.12, 'square'], [880, 0.18, 0.12, 'square'], [880, 0.36, 0.12, 'square']],
  // Twee tonen omhoog: medisch.
  ehbo: [[660, 0, 0.18, 'sine'], [990, 0.22, 0.26, 'sine']],
  // Eén zachte toon: er is iets binnen van buiten.
  publiek: [[520, 0, 0.22, 'sine']],
  // Twee heldere tikjes, als een berichtje op een telefoon: iemand schrijft (WhatsApp, meldpagina).
  bericht: [[784, 0, 0.09, 'triangle'], [1175, 0.12, 0.16, 'triangle']],
};

/** Welk geluid hoort bij een NIEUWE melding (of geen). */
export function geluidVoor(m: Melding): Soort | null {
  if (m.status !== 'Nieuw') return null;
  if (m.soort === 'hulp-rood') return 'spoed';
  if (m.soort === 'hulp-ehbo') return 'ehbo';
  if (m.bron === 'publiek' || m.bron === 'whatsapp') return 'publiek';
  return null;
}

export function useGeluid(lijst: Melding[] | null) {
  const [aan, setAan] = useState(() => localStorage.getItem(SLEUTEL) !== 'uit');
  const [toegestaan, setToegestaan] = useState(false);
  const ctx = useRef<AudioContext | null>(null);
  const gezien = useRef<Set<string> | null>(null);

  // Een AudioContext mag pas lopen na een gebaar van de gebruiker.
  useEffect(() => {
    const wek = () => {
      try {
        ctx.current ??= new AudioContext();
        void ctx.current.resume().then(() => setToegestaan(ctx.current?.state === 'running'));
      } catch { /* geen Web Audio: dan blijft de knop zeggen dat het niet kan */ }
    };
    window.addEventListener('pointerdown', wek);
    window.addEventListener('keydown', wek);
    return () => { window.removeEventListener('pointerdown', wek); window.removeEventListener('keydown', wek); };
  }, []);

  const speel = useCallback((s: Soort) => {
    const c = ctx.current;
    if (!c || c.state !== 'running') return;
    const t0 = c.currentTime + 0.02;
    for (const [hz, begin, duur, golf] of TONEN[s]) {
      const o = c.createOscillator(), g = c.createGain();
      o.type = golf; o.frequency.value = hz;
      g.gain.setValueAtTime(0, t0 + begin);
      g.gain.linearRampToValueAtTime(golf === 'square' ? 0.08 : 0.18, t0 + begin + 0.01);
      g.gain.linearRampToValueAtTime(0, t0 + begin + duur);
      o.connect(g).connect(c.destination);
      o.start(t0 + begin); o.stop(t0 + begin + duur + 0.02);
    }
    // Voor de e2e: wat er klonk (een browser zonder speakers hoort niets).
    (window as unknown as { __sakGeluid?: Soort[] }).__sakGeluid?.push(s);
  }, []);

  // Alleen wat NIEUW binnenkomt na het eerste laden; het zwaarste geluid wint.
  useEffect(() => {
    if (!lijst) return;
    if (gezien.current === null) { gezien.current = new Set(lijst.map(m => m.id)); return; }
    const nieuw = lijst.filter(m => !gezien.current!.has(m.id));
    for (const m of nieuw) gezien.current.add(m.id);
    if (!aan) return;
    const soorten = new Set(nieuw.map(geluidVoor).filter(Boolean) as Soort[]);
    const s = (['spoed', 'ehbo', 'publiek'] as Soort[]).find(x => soorten.has(x));
    if (s) speel(s);
  }, [lijst, aan, speel]);

  const wissel = () => { const n = !aan; setAan(n); localStorage.setItem(SLEUTEL, n ? 'aan' : 'uit'); if (n) speel('publiek'); };
  return { aan, toegestaan, wissel, speel };
}
