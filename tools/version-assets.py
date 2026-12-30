#!/usr/bin/env python3
"""Stamps style.css and the scripts with a version in every page.

    python3 tools/version-assets.py

Run it after changing style.css, main.js or racelite-playtest.js. GitHub Pages lets
browsers reuse an old copy for a while; a new ?v= makes them fetch the matching one.
"""
import hashlib
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ("style.css", "main.js", "racelite-playtest.js")


def version(name):
    # Ignore CR so Windows and Linux checkouts agree on the version.
    return hashlib.sha256((ROOT / name).read_bytes().replace(b"\r", b"")).hexdigest()[:8]


for page in sorted(ROOT.glob("*.html")):
    before = after = page.read_bytes().decode("utf-8")
    for name in ASSETS:
        after = re.sub(rf'((?:href|src)="{re.escape(name)})(?:\?v=\w+)?"', rf'\1?v={version(name)}"', after)
    if after != before:
        page.write_bytes(after.encode("utf-8"))
        print("updated", page.name)
