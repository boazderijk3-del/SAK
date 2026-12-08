-- Opdrachtgevers en opdrachten aanmaken in Beheer (Boaz, 08-12-2026).
-- 'bestand': komt uit services/api/klanten (klanten.py houdt hem bij);
-- 'beheer': aangemaakt in Beheer, de sync laat hem met rust.
alter table ssot.opdrachtgever add column bron text not null default 'bestand' check (bron in ('bestand', 'beheer'));
