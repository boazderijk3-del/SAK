import type { CSSProperties } from 'react';

/** Een Material Symbol. Altijd aria-hidden: het woord van de ligatuur is geen naam. */
export const Icoon = ({ n, s = 18, st }: { n: string; s?: number; st?: CSSProperties }) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
