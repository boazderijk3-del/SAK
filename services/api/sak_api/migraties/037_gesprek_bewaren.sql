-- Geheugen in de gesprekken (Boaz, 15-12-2026): "zolang een gesprek bewaard is
-- of open staat, niet is verwijderd of het evenement nog loopt moet het gesprek
-- ook blijven bestaan." Tot nu verdween een gesloten gesprek uit de meldkamer, en
-- schreef hetzelfde nummer later opnieuw, dan begon een leeg gesprek.
--
-- bewaard:    de meldkamer zet een gesprek vast; het blijft in de lijst, ook na
--             het evenement (de bewaartermijn van anonimiseren.py blijft gelden).
-- verwijderd: weg uit de meldkamer; een nieuw bericht van dat nummer begint een
--             nieuw gesprek. De berichten zelf blijven (append-only, rapport).
-- heropend:   laatste keer dat een gesloten gesprek weer openging, door een
--             nieuw bericht of met de hand.
alter table sak.gesprek
  add column bewaard        timestamptz,
  add column bewaard_door   uuid references auth.gebruiker(id),
  add column verwijderd     timestamptz,
  add column verwijderd_door uuid references auth.gebruiker(id),
  add column heropend       timestamptz;
