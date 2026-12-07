"""Accounts aanmaken vanaf de opdrachtregel.

Er is nog geen beheerscherm voor accounts (dat is SAK M1). Tot die tijd:

  python -m sak_api.beheer nieuw-account --naam "Boaz de Rijk" --email boaz@... \
      --rol sak=meldkamer --rol phylax=onderzoeker

Het wachtwoord wordt gevraagd (niet als argument, dan staat het in je
shellgeschiedenis). Je krijgt een otpauth-link terug: open die als QR in een
authenticator-app.
"""
import argparse
import getpass
import sys

from . import auth, db


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="sak_api.beheer")
    sub = p.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("nieuw-account")
    n.add_argument("--naam", required=True)
    n.add_argument("--email", required=True)
    n.add_argument("--rol", action="append", default=[], help="programma=rol, bv. sak=meldkamer")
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
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
