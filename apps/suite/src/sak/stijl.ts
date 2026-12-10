// Gedeelde stijl voor de SAK-schermen (stroomlijnen en moderner, Boaz 10-12-2026).
// Kopjes in gewone zinnen in plaats van gespatieerde kapitalen; de hoeken en
// pillen staan centraal in stijl/sak-modern.css. Kleuren veranderen NIET: die
// dragen betekenis (P1 rood, P2 oranje, P3 groen, medisch blauw, taken grijs).
import type { CSSProperties } from 'react';

/** Een klein kopje boven een groep (Hulp nodig?, Mijn acties, Personen…). */
export const KOP: CSSProperties = { font: "600 14px Barlow, sans-serif", color: '#a3acb5' };
/** De titel van een sectie in een detailvenster (Uitgezet naar, Tijdlijn…). */
export const SECTIETITEL: CSSProperties = { font: "700 15px Barlow, sans-serif", flex: 1 };
