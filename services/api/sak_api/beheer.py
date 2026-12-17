"""Accounts aanmaken vanaf de opdrachtregel.

Er is nog geen beheerscherm voor accounts (dat is SAK M1). Tot die tijd:

  python -m sak_api.beheer nieuw-account --naam "Boaz de Rijk" --email boaz@... \
      --rol sak=beheerder --rol phylax=onderzoeker

Personeel (beveiligers, EHBO, teamleider) maak je als account met
`--rol sak=personeel` en zet je daarna in een project:

  python -m sak_api.beheer personeel --email jan@... --project minerva/sine-regno \
      --rol Beveiliger --post "Hoofdingang"

De superadmin (ruimte.py): hooguit één account, alleen hier te zetten, nooit
vanuit een scherm. Hij richt ruimtes in voor andere beveiligingsbedrijven en
komt er met noodtoegang bij:

  python -m sak_api.beheer superadmin --email boaz@...

Het wachtwoord wordt gevraagd (niet als argument, dan staat het in je
shellgeschiedenis). Je krijgt een otpauth-link terug: open die als QR in een
authenticator-app.
"""
import argparse
import getpass
import sys

from . import auth, db, werkplekken


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="sak_api.beheer")
    sub = p.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("nieuw-account")
    n.add_argument("--naam", required=True)
    n.add_argument("--email", required=True)
    n.add_argument("--rol", action="append", default=[], help="programma=rol, bv. sak=meldkamer")
    q = sub.add_parser("personeel", help="zet een account in een project (of pas rol/post aan)")
    q.add_argument("--email", required=True)
    q.add_argument("--project", required=True, help="opdrachtgever/project, bv. minerva/sine-regno")
    q.add_argument("--rol", required=True, choices=werkplekken.ROLLEN)
    q.add_argument("--post", default="")
    q.add_argument("--uit", action="store_true", help="niet meer actief in dit project")
    t = sub.add_parser("testploeg", help="maak testmedewerkers in een project (alleen om te testen)")
    t.add_argument("--project", required=True, help="bv. minerva/sine-regno")
    s = sub.add_parser("superadmin", help="maak een bestaand account superadmin (hooguit één)")
    s.add_argument("--email", required=True)
    s.add_argument("--vervang", action="store_true", help="haal de superadmin weg bij het huidige account")
    a = p.parse_args(argv)

    db.migreer()
    if a.cmd == "nieuw-account":
        rollen = {}
        for r in a.rol:
            k, _, v = r.partition("=")
            if k not in ("sak", "phylax", "ophanim") or not v:
                print(f"ongeldige rol: {r}", file=sys.stderr)
                return 2
            rollen[k] = v
        w1 = getpass.getpass("Wachtwoord: ")
        if len(w1) < 12:
            print("minimaal 12 tekens", file=sys.stderr)
            return 2
        if getpass.getpass("Nog een keer: ") != w1:
            print("komt niet overeen", file=sys.stderr)
            return 2
        _, uri = auth.nieuw_account(a.naam, a.email, w1, rollen)
        print("Account aangemaakt. Zet deze link als QR in je authenticator-app:")
        print(uri)
    elif a.cmd == "testploeg":
        return testploeg(a.project)
    elif a.cmd == "superadmin":
        return superadmin(a.email, a.vervang)
    elif a.cmd == "personeel":
        return personeel(a.email, a.project, a.rol, a.post, not a.uit)
    return 0


def personeel(email: str, project: str, rol: str, post: str, actief: bool = True) -> int:
    org, _, proj = project.partition("/")
    with db.pool().connection() as con:
        g = con.execute("select id, naam from auth.gebruiker where lower(email) = lower(%s)", (email,)).fetchone()
        p = con.execute("select p.id from ssot.project p join ssot.opdrachtgever o on o.id = p.opdrachtgever_id"
                        " where o.slug = %s and p.slug = %s", (org, proj)).fetchone()
        if not g or not p:
            print("account of project bestaat niet", file=sys.stderr)
            return 2
        con.execute("insert into sak.personeel (gebruiker_id, project_id, rol, post, actief) values (%s, %s, %s, %s, %s)"
                    " on conflict (gebruiker_id, project_id) do update set rol = excluded.rol, post = excluded.post,"
                    " actief = excluded.actief", (g["id"], p["id"], rol, post, actief))
    print(f"{g['naam']}: {rol} in {project}" + (f", post {post}" if post else "") + ("" if actief else " (uit)"))
    return 0




TESTPLOEG = [("Test Teamleider", "Teamleider", "Centrale Hal"), ("Test Beveiliger 1", "Beveiliger", "Hoofdingang / De Luifel"),
             ("Test Beveiliger 2", "Beveiliger", "Grotezaal"), ("Test EHBO", "EHBO", "Garderobe")]


def testploeg(project: str) -> int:
    """Vier testmedewerkers met een willekeurig wachtwoord, om uitzetten te
    proberen voordat beheer er is. Adressen op .test: die bestaan nergens."""
    import secrets
    org = project.split("/")[0]
    for naam, rol, post in TESTPLOEG:
        email = f"{naam.lower().replace(' ', '-')}.{org}@sak.test"
        with db.pool().connection() as con:
            bestaat = con.execute("select 1 from auth.gebruiker where lower(email) = lower(%s)", (email,)).fetchone()
        if bestaat:
            print(f"{naam}: bestaat al ({email})")
        else:
            w = secrets.token_urlsafe(12)
            _, uri = auth.nieuw_account(naam, email, w, {"sak": "personeel"})
            print(f"{naam} · {rol} · {email} · wachtwoord {w}\n  {uri}")
        if personeel(email, project, rol, post) != 0:
            return 2
    return 0


def superadmin(email: str, vervang: bool = False) -> int:
    """Hooguit één superadmin (Boaz, 17-12-2026: "alleen voor mijzelf")."""
    with db.pool().connection() as con:
        g = con.execute("select id, naam, totp_geheim, ingetrokken from auth.gebruiker where lower(email) = lower(%s)",
                        (email,)).fetchone()
        if g is None:
            print("geen account met dit e-mailadres; maak het eerst met nieuw-account", file=sys.stderr)
            return 1
        if g["ingetrokken"] or not g["totp_geheim"]:
            print("dit account is ingetrokken of heeft geen tweestaps: dat kan geen superadmin zijn", file=sys.stderr)
            return 1
        ander = con.execute("select id, email from auth.gebruiker where superadmin and id <> %s", (g["id"],)).fetchone()
        if ander and not vervang:
            print(f"er is al een superadmin ({ander['email']}); gebruik --vervang om die weg te halen", file=sys.stderr)
            return 1
        if ander:
            con.execute("update auth.gebruiker set superadmin = false where id = %s", (ander["id"],))
        con.execute("update auth.gebruiker set superadmin = true,"
                    " rollen = jsonb_set(rollen, '{sak}', '\"beheerder\"') where id = %s", (g["id"],))
        auth._audit(con, g["id"], "superadmin.gezet", "opdrachtregel", vervangt=str(ander["id"]) if ander else None)
    print(f"{g['naam']} is nu superadmin.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
