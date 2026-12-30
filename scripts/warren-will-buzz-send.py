#!/usr/bin/env python3
"""Use the installed Warren Will CRM helper for scoped IONOS sends."""

import argparse
import base64
import json
from pathlib import Path
import runpy
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--helper", type=Path, required=True)
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("mail_verify")
    for action in ("mail_test_send", "mail_test_check", "mail_reconcile_send"):
        actions.add_parser(action).add_argument("id")
    send = actions.add_parser("mail_send")
    send.add_argument("payload", type=Path, help="JSON file with the reviewed email")
    contact = actions.add_parser("mail_send_contact", help="Email someone already in the Warren Will mailbox")
    contact.add_argument("payload", type=Path, help="JSON file with id, to, subject and body")
    contact.add_argument("pdf", type=Path, nargs="*")
    args = parser.parse_args()

    if args.action in ("mail_send", "mail_send_contact"):
        try:
            payload = json.loads(args.payload.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            parser.error("The email payload must be a readable JSON object.")
        if not isinstance(payload, dict):
            parser.error("The email payload must be a JSON object.")
    else:
        payload = {"id": args.id} if hasattr(args, "id") else {}
    if args.action == "mail_send_contact":
        payload["files"] = [
            {"filename": path.name, "content": base64.b64encode(path.read_bytes()).decode()}
            for path in args.pdf
        ]
    payload["action"] = args.action

    request = runpy.run_path(str(args.helper))["request"]
    try:
        status, result = request(payload)
    except (OSError, ValueError):
        print(json.dumps({"error": "No definitive server result. Check the dispatch before retrying."}))
        return 1
    print(json.dumps({"status": status, **result}, ensure_ascii=False))
    return int(status >= 400 or result.get("ok") is False)


if __name__ == "__main__":
    sys.exit(main())
