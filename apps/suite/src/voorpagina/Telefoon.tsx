// Een telefoon in de stijl van de SAK-app, voor de demo's.
import type { ReactNode } from 'react';
import { I } from './gedeeld';

export function Telefoon({ naam, label, balk, children }: { naam: string; label: string; balk?: ReactNode; children: ReactNode }) {
  return (
    <section className="vp-tel" aria-label={label}>
      <div className="vp-tel-scherm">
        <div className="vp-tel-status" aria-hidden="true"><span>22:41</span><span className="vp-tel-notch" /><span>5G</span></div>
        <div className="vp-tel-kop"><I n="shield" s={16} /> <span>SAK</span><span className="vp-tel-naam">{naam}</span></div>
        {balk}
        <div className="vp-tel-inhoud">{children}</div>
      </div>
    </section>
  );
}
