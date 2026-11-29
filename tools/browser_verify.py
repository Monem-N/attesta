"""Browser verification of the shipped print outputs and 320px wizard UX.

Run from the repository root:  python tools/browser_verify.py
Requires: playwright (Python) + its Chromium browser, PyMuPDF.
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

import fitz
from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(os.environ.get("ATTESTA_VERIFY_PORT", "4183"))
BASE = f"http://127.0.0.1:{PORT}/"

# Shipped print path: renderer, state, official model, required tokens from it.
CASES = {
    "wallonia": (
        "renderWalloniaPrintHtml",
        {"region": "wallonia", "data": {
            "controlDate": "2026-01-31", "fuel": "Gazeux", "powerKw": "80",
            "clientName": "Marie Peeters", "techName": "Jan Jansen",
            "conformity": "CONFORME",
            "nextFrom": "31/01/2029", "nextTo": "30/04/2029"}},
        "assets/wa-attestation-bg.pdf",
        ["Attestation de contrôle", "Date du contrôle", "Technicien agréé",
         "Prochaines interventions"],
        9,
    ),
    "flanders-verbranding": (
        "renderFlandersPrintHtml",
        {"region": "flanders", "lang": "nl", "data": {
            "document": "Verbrandingsattest + reinigingsattest", "controlDate": "2026-01-31",
            "fuel": "Gasvormig", "gas": "Propaan", "powerKw": "80", "year": "2020",
            "vekaRef": "VEKA-1", "vekaDate": "2026-02-10", "clientName": "Marie Peeters",
            "techName": "Jan Jansen", "techAgrement": "GV12345"}},
        "assets/fl-model-verbrandingsattest.pdf",
        ["VERBRANDINGSATTEST", "Firma", "erkenningsnummer", "Brandstof"],
        2,
    ),
    "flanders-keuring": (
        "renderFlandersPrintHtml",
        {"region": "flanders", "lang": "nl", "data": {
            "document": "Keuringsrapport + verbrandingsattest", "controlDate": "2026-01-31",
            "fuel": "Gasvormig", "gas": "Aardgas", "powerKw": "80", "year": "2020",
            "vekaRef": "VEKA-1", "vekaDate": "2026-02-10", "clientName": "Marie Peeters",
            "techName": "Jan Jansen", "techAgrement": "GV12345"}},
        "assets/fl-model-keuringsrapport.pdf",
        ["KEURINGSRAPPORT", "Firma", "erkenningsnummer"],
        2,
    ),
    "brussels-solid": (
        "renderBrusselsPrintHtml",
        {"region": "brussels", "data": {
            "fuel": "Solide", "controlDate": "2026-01-31", "conformity": "CONFORME",
            "powerKw": "1200", "annex1mw": True, "coAmbient": "25", "safety": "OUI",
            "clientName": "Marie Peeters", "techName": "Jan Jansen"}},
        "assets/br-solid-fuel-model.pdf",
        ["Date de l'acte", "Motif de l'acte", "Exigences de bon fonctionnement"],
        4,
    ),
}

failures = []


def check(name, condition, detail=""):
    print(f"  {'PASS' if condition else 'FAIL'}  {name}{(' — ' + detail) if detail and not condition else ''}")
    if not condition:
        failures.append(f"{name}: {detail}")


def start_server():
    proc = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    for _ in range(80):
        try:
            urllib.request.urlopen(BASE + "index.html", timeout=0.25).close()
            return proc
        except Exception:
            time.sleep(0.1)
    proc.terminate()
    raise RuntimeError("local static server did not start")


def norm(text):
    return " ".join(text.lower().split())


def verify_outputs(browser, tmp):
    for label, (renderer, state, official, tokens, pages) in CASES.items():
        region = label.split("-")[0]
        print(f"\n[{label}] shipped print output")
        page = browser.new_page(viewport={"width": 900, "height": 1200})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(BASE + "index.html", wait_until="networkidle")
        html = page.evaluate(
            """async ({region, renderer, state}) => {
                const mod = await import('/print-' + region + '.js');
                const tpl = await (await fetch('/' + region + '.html')).text();
                return mod[renderer](state, tpl, null);
            }""",
            {"region": region, "renderer": renderer, "state": state},
        )
        check("no page errors", not errors, "; ".join(errors))
        out = os.path.join(tmp, label + ".pdf")
        page.set_content(html, wait_until="networkidle")
        page.pdf(path=out, format="A4", print_background=True)
        doc = fitz.open(out)
        generated = "\n".join(p.get_text() for p in doc)
        official_text = "\n".join(p.get_text() for p in fitz.open(os.path.join(ROOT, official)))
        gen_norm, off_norm = norm(generated), norm(official_text)
        check("page count", doc.page_count == pages, f"{doc.page_count} != {pages}")
        check("non-empty output", len(generated) > 1500, f"{len(generated)} chars")
        for token in tokens:
            in_official = norm(token) in off_norm
            in_generated = norm(token) in gen_norm
            check(f"official label present: {token}", in_official and in_generated,
                  f"official={in_official} generated={in_generated}")
        for i, pdf_page in enumerate(doc):
            check(f"page {i+1} not blank", len(pdf_page.get_text().strip()) > 40)
            clipped = []
            for block in pdf_page.get_text("dict")["blocks"]:
                for line in block.get("lines", []):
                    for span in line.get("spans", []):
                        x0, _y0, x1, _y1 = span["bbox"]
                        if x0 < -1 or x1 > pdf_page.rect.width - 1:
                            clipped.append(span["text"][:30])
            check(f"page {i+1} text inside page bounds", not clipped, str(clipped[:3]))
        page.close()


def verify_ui(browser):
    print("\n[320px wizard UX]")
    page = browser.new_page(viewport={"width": 320, "height": 720}, device_scale_factor=1)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    for lang in ("fr", "nl"):
        page.goto(BASE + f"index.html?region=flanders&step=0&lang={lang}", wait_until="networkidle")
        dims = page.evaluate("""() => ({scroll:document.documentElement.scrollWidth,
            client:document.documentElement.clientWidth,
            row:document.querySelector('.head-row').scrollWidth,
            rowClient:document.querySelector('.head-row').clientWidth})""")
        check(f"no horizontal overflow ({lang})", dims["scroll"] == dims["client"] and
              dims["row"] == dims["rowClient"], json.dumps(dims))
    page.goto(BASE + "index.html?region=flanders&step=3", wait_until="networkidle")
    page.click(".glossary summary")
    overlap = page.evaluate("""() => {
        const g=document.querySelector('.glossary').getBoundingClientRect();
        return [...document.querySelectorAll('input,select,textarea,button')].some(e=>{
            const r=e.getBoundingClientRect();
            return r.width && r.height && !(r.right<=g.left||g.right<=r.left||r.bottom<=g.top||g.bottom<=r.top);
        });
    }""")
    check("open glossary does not cover controls", not overlap)
    page.click(".glossary summary")
    targets = page.evaluate("""() => ['#next','#back','#changeRegion','.lang-switch button']
        .map(s=>{const e=document.querySelector(s); const r=e&&e.getBoundingClientRect();
                 return {s,ok:!!r && r.width>=44 && r.height>=44};})""")
    for t in targets:
        check(f"touch target {t['s']}", t["ok"])
    page.select_option("#field-fuel", "Vast")
    check("conditional solid fuel field appears", page.query_selector("#field-solidType") is not None)
    check("focus preserved after conditional re-render",
          page.evaluate("() => document.activeElement?.id") == "field-fuel")
    page.fill("#field-powerKw", "80")  # required on this step, so Next can advance
    page.evaluate("() => document.querySelector('.stage').scrollTop=250")
    history_before = page.evaluate("() => history.length")
    page.click("#next")
    check("scroll resets on step change", page.evaluate("() => document.querySelector('.stage').scrollTop") == 0)
    check("step transition pushes history", page.evaluate("() => history.length") > history_before)
    check("no UI page errors", not errors, "; ".join(errors))
    page.close()


def verify_pins_from_git():
    """Pins must match the bytes git serves, not local CRLF working copies."""
    print("\n[template hash pins vs git blobs]")
    pins_path = os.path.join(ROOT, "assets", "template-hashes.json")
    with open(pins_path, encoding="utf-8") as fh:
        pins = json.load(fh)
    for name, expected in pins.items():
        try:
            blob = subprocess.check_output(
                ["git", "show", f":assets/{name}"], cwd=ROOT, stderr=subprocess.DEVNULL)
        except subprocess.CalledProcessError:
            check(f"git blob present: {name}", False, "not committed")
            continue
        actual = hashlib.sha256(blob).hexdigest()
        check(f"pin matches served bytes: {name}", actual == expected,
              f"pin={expected[:12]} blob={actual[:12]}")


def main():
    verify_pins_from_git()
    server = start_server()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    verify_outputs(browser, tmp)
                verify_ui(browser)
            finally:
                browser.close()
    finally:
        server.terminate()
    if failures:
        print(f"\n{len(failures)} verification failure(s):")
        for f in failures:
            print(" -", f)
        return 1
    print("\nAll browser verification checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
