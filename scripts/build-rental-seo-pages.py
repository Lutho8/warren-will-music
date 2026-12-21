#!/usr/bin/env python3
"""Generate local/intent landing pages for the equipment rental from dj-equipment-mieten-muenchen.html."""
import html, json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAIN = (ROOT / "dj-equipment-mieten-muenchen.html").read_text()
STYLE = re.search(r"<style>.*?</style>", MAIN, re.S).group(0)
FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"/><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/><link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Space+Grotesk:wght@300;400;500;600&family=Space+Mono:wght@400;700&display=swap" rel="stylesheet"/>'
BASE = "https://www.warrenwill.net/"
MAINURL = "dj-equipment-mieten-muenchen.html"
EXTRA = ".lp p.lead2{max-width:760px;color:var(--muted);line-height:1.75;font-size:17px;margin-top:18px}.lp ul.facts{list-style:none;margin-top:24px;display:grid;gap:10px}.lp ul.facts li{color:var(--muted);line-height:1.6}.lp ul.facts li:before{content:'— ';color:var(--gold)}.lp .cta{display:flex;gap:12px;flex-wrap:wrap;margin-top:30px}.others a{color:var(--gold);font-family:var(--mono);font-size:12px;letter-spacing:.08em;margin-right:18px;line-height:2.2}"

SETUPS = {
    "compact_hd": ("Kompakt-Setup / HD 25", "Pioneer XDJ-RX2 + Sennheiser HD 25", 70, None),
    "club": ("Club-Setup", "2× Pioneer CDJ-3000 + Pioneer DJM-V10", 215, "club-setup.jpg"),
    "club_plus": ("Club-Setup FX", "2× Pioneer CDJ-3000 + Pioneer DJM-V10 + Pioneer RMX-1000", 245, "club-setup-fx.jpg"),
    "event": ("Full Event Setup", "2× Pioneer CDJ-3000 + Pioneer DJM-V10 + 2× Bose L1 Pro8", 395, "full-event-setup.jpg"),
    "bose_pair": ("2× Bose L1 Pro8", "Säulen-PA im Stereo-Paar", 220, None),
    "cdj3000": ("Pioneer CDJ-3000, einzeln", "Club-Standard-Player mit Touch-Display, Jog wheel und Hot Cues", 80, "cdj-3000.jpg"),
}

PAGES = [
    dict(slug="dj-equipment-mieten-augsburg", city="Augsburg", kw="DJ-Equipment mieten Augsburg",
         title="DJ-Equipment mieten für Augsburg | CDJ-3000, DJM-V10 & PA | WARREN WILL",
         desc="DJ-Equipment für Events in Augsburg mieten: Pioneer CDJ-3000, DJM-V10, Bose L1 Pro8 und Komplett-Setups. Abholung in München oder Lieferung nach Angebot. Live-Preis online.",
         h1="DJ-EQUIPMENT<br><em>FÜR AUGSBURG.</em>",
         lead="Clubnacht, Hochzeit im Umland oder Firmenfeier in der Innenstadt: Augsburg liegt rund eine Stunde von unserer Abholstelle in München (81675). Du holst das Setup in 81675 München ab oder wir liefern und bauen nach Angebot auf.",
         facts=["Abholung in 81675 München nach Termin – über die A8 schnell erreichbar.","Lieferung und Aufbau in Augsburg nach Verfügbarkeit gegen Aufpreis.","Club-Standard: Pioneer CDJ-3000 und DJM-V10, wie in den Booths großer Clubs.","Live-Preis und Verfügbarkeit direkt online, Bestätigung innerhalb von 48 Stunden."],
         setups=["club", "event", "compact_hd"], area={"@type": "City", "name": "Augsburg"}),
    dict(slug="dj-equipment-mieten-rosenheim", city="Rosenheim", kw="DJ-Equipment mieten Rosenheim",
         title="DJ-Equipment mieten für Rosenheim & Chiemgau | WARREN WILL",
         desc="DJ-Technik für Rosenheim, Chiemsee und das Alpenvorland mieten: CDJ-3000, DJM-V10, Bose PA und Komplett-Setups für Hütten-, Hochzeits- und Open-Air-Events.",
         h1="DJ-EQUIPMENT<br><em>FÜR ROSENHEIM.</em>",
         lead="Für Feiern in Rosenheim, am Chiemsee oder auf der Alm: kompakte, robuste Setups, die schnell aufgebaut sind. Die Bose L1 Pro8 bringt Druck ohne große Boxen, das Kompakt-Setup passt in jeden Kofferraum.",
         facts=["Abholung in 81675 München nach Termin, Richtung A8 Salzburg.","Outdoor- und Hütteneinsatz nur nach Freigabe und mit Wetterschutz.","Lieferung und Aufbau im Raum Rosenheim/Chiemgau nach Angebot.","Live-Preis und Verfügbarkeit direkt online."],
         setups=["compact_hd", "bose_pair", "event"], area={"@type": "City", "name": "Rosenheim"}),
    dict(slug="dj-equipment-mieten-ingolstadt", city="Ingolstadt", kw="DJ-Equipment mieten Ingolstadt",
         title="DJ-Equipment mieten für Ingolstadt & Freising | WARREN WILL",
         desc="Pioneer CDJ-3000, DJM-V10, XDJ-RX2 und Bose PA für Events in Ingolstadt, Freising und dem Münchner Norden mieten. Komplett-Setups mit Live-Preis.",
         h1="DJ-EQUIPMENT<br><em>FÜR INGOLSTADT.</em>",
         lead="Ingolstadt, Freising, Erding, Pfaffenhofen: der Münchner Norden ist über die A9 schnell erreicht. Für Firmenevents, Studentenpartys und Clubnächte bekommst du Club-Standard-Technik mit klarer Übergabe und Kaution nach Warenwert.",
         facts=["Abholung in 81675 München nach Termin.","Lieferung nach Ingolstadt, Freising und Umgebung nach Angebot.","Firmenkunden: Angebot mit allen Positionen, Übergabeprotokoll inklusive.","Live-Preis und Verfügbarkeit direkt online."],
         setups=["club", "club_plus", "event"], area=[{"@type": "City", "name": "Ingolstadt"}, {"@type": "City", "name": "Freising"}]),
    dict(slug="dj-anlage-mieten-hochzeit-muenchen", city="München", kw="DJ-Anlage Hochzeit mieten München",
         title="DJ-Anlage für die Hochzeit mieten in München | WARREN WILL",
         desc="DJ-Anlage für die Hochzeit in München und Oberbayern mieten: Bose L1 Pro8 PA, Pioneer DJ-Setup und Kopfhörer. Komplettpreis pro Tag, Lieferung und Aufbau nach Angebot.",
         h1="DJ-ANLAGE<br><em>FÜR DIE HOCHZEIT.</em>",
         lead="Ob euer DJ eigene Technik braucht oder ihr selbst auflegt: Das Full Event Setup bringt zwei Bose L1 Pro8 für Sektempfang, Reden und Tanzfläche plus ein Club-Setup, das jeder DJ sofort bedienen kann. Für kleinere Feiern reicht das Kompakt-Setup mit einer Bose.",
         facts=["Bose L1 Pro8: klare Sprache für Reden, Druck im Bass auf der Tanzfläche.","Lieferung, Aufbau und Einweisung in München und Oberbayern nach Angebot.","Kaution transparent nach Warenwert, Übergabe mit Protokoll.","Tipp: früh anfragen – Samstage im Sommer sind schnell vergeben."],
         setups=["event", "bose_pair", "compact_hd"], area={"@type": "State", "name": "Bayern"}),
    dict(slug="cdj-3000-mieten-muenchen", city="München", kw="CDJ-3000 mieten München",
         title="Pioneer CDJ-3000 mieten in München | ab 80 € / Tag | WARREN WILL",
         desc="Pioneer CDJ-3000 in München mieten: einzeln ab 80 € pro Tag oder als Club-Setup mit DJM-V10 für 215 €. Live-Verfügbarkeit online, Abholung in München.",
         h1="PIONEER CDJ-3000<br><em>MIETEN.</em>",
         lead="Der CDJ-3000 ist der Standard in den Booths großer Clubs: großes Touch-Display mit Waveform, präzises Jog wheel, Hot Cues und Spielen direkt vom USB drive. Miete ihn einzeln zur Ergänzung oder als Club-Setup mit dem DJM-V10 DJ mixer.",
         facts=["Einzeln 80 € pro Tag, im Club-Setup (2× CDJ-3000 + DJM-V10) 215 €.","Ideal zum Üben vor einem Gig in der gleichen Booth-Konfiguration wie im Club.","Abholung in 81675 München, Lieferung nach Angebot.","Live-Verfügbarkeit direkt online prüfen."],
         setups=["cdj3000", "club", "club_plus"], area={"@type": "City", "name": "München"}),
]

def card(code):
    name, content, price, img = SETUPS[code]
    pic = f'<figure class="shot"><img src="assets/rental/{img}" alt="{html.escape(name)}" loading="lazy"/></figure>' if img else ""
    return f'<article class="bundle">{pic}<h3>{name}</h3><p>{content}</p><div class="price">{price} € <small>/ Tag · bis zu 24 h</small></div><a class="quote" href="{MAINURL}?setup={code}#anfrage">Verfügbarkeit &amp; Live-Preis →</a></article>'

def page(d):
    url = BASE + d["slug"] + ".html"
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "Service", "name": d["kw"], "serviceType": "DJ-Equipment-Verleih", "url": url,
         "provider": {"@id": BASE + "#equipment-hire"}, "areaServed": d["area"],
         "offers": [{"@type": "Offer", "price": f"{SETUPS[c][2]}.00", "priceCurrency": "EUR", "itemOffered": {"@type": "Service", "name": SETUPS[c][0]}} for c in d["setups"]]},
        {"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "WARREN WILL", "item": BASE},
            {"@type": "ListItem", "position": 2, "name": "DJ-Equipment mieten München", "item": BASE + MAINURL},
            {"@type": "ListItem", "position": 3, "name": d["kw"], "item": url}]}]}
    others = " ".join(f'<a href="{o["slug"]}.html">{o["kw"]}</a>' for o in PAGES if o is not d)
    return f'''<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/><meta name="theme-color" content="#050505"/>
  <title>{html.escape(d["title"])}</title>
  <meta name="description" content="{html.escape(d["desc"])}"/>
  <meta name="robots" content="index,follow,max-image-preview:large"/>
  <link rel="canonical" href="{url}"/>
  <meta property="og:type" content="website"/><meta property="og:locale" content="de_DE"/><meta property="og:title" content="{html.escape(d["title"])}"/><meta property="og:description" content="{html.escape(d["desc"])}"/><meta property="og:url" content="{url}"/><meta property="og:image" content="{BASE}assets/rental/club-setup.jpg"/>
  <script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
  {FONTS}
  {STYLE.replace("</style>", EXTRA + "</style>")}
</head>
<body class="lp">
  <header class="top"><div class="wrap"><a href="index.html" class="logo" aria-label="WARREN WILL Startseite"><span class="mark">WW</span><span class="word">WARREN WILL</span></a><a class="back" href="{MAINURL}">Alle Mietgeräte <span aria-hidden="true">↗</span></a></div></header>
  <main>
    <section class="hero"><div class="wrap"><p class="mono crumb"><a href="{MAINURL}">DJ-Equipment mieten München</a> · {html.escape(d["kw"])}</p><h1>{d["h1"]}</h1><p class="lead2">{d["lead"]}</p><ul class="facts">{"".join(f"<li>{f}</li>" for f in d["facts"])}</ul><div class="cta"><a class="btn gold" href="{MAINURL}?setup={d["setups"][0]}#anfrage">Live-Preis &amp; Verfügbarkeit →</a><a class="btn ghost" href="{MAINURL}#equipment">Alle Geräte &amp; Preise</a></div></div></section>
    <section><div class="wrap"><div class="head"><div><p class="mono">Empfohlene Setups</p><h2>PASSEND FÜR {html.escape(d["city"].upper())}</h2></div><p>Alle Preise pro Tag bzw. bis zu 24 Stunden, zzgl. Kaution nach Warenwert. Kein gesonderter Ausweis der Mehrwertsteuer.</p></div><div class="bundles">{"".join(card(c) for c in d["setups"])}</div></div></section>
    <section><div class="wrap"><div class="head"><div><p class="mono">So läuft's</p><h2>IN DREI SCHRITTEN</h2></div></div><div class="steps"><article class="step"><span class="stage">01</span><h3>AUSWÄHLEN</h3><ol><li>Setup und Mietzeit wählen.</li><li>Live-Preis und Verfügbarkeit sofort sehen.</li></ol></article><article class="step"><span class="stage">02</span><h3>RESERVIEREN</h3><ol><li>Unverbindlich vormerken.</li><li>Angebot mit Kaution und Logistik innerhalb von 48 h.</li></ol></article><article class="step"><span class="stage">03</span><h3>ABHOLEN</h3><ol><li>Übergabe mit Protokoll in München.</li><li>Oder Lieferung und Aufbau nach Angebot.</li></ol></article></div></div></section>
    <section><div class="wrap"><p class="mono">Weitere Regionen &amp; Anlässe</p><p class="others">{others} <a href="{MAINURL}">DJ-Equipment mieten München</a></p></div></section>
  </main>
  <footer><div class="wrap foot"><p>© 2026 WARREN WILL · Equipment Hire · München</p><nav aria-label="Footer"><a href="index.html">DJ &amp; Producer</a><a href="{MAINURL}">Equipment</a><a href="impressum.html">Impressum</a><a href="datenschutz.html">Datenschutz</a></nav></div></footer>
</body>
</html>
'''

for d in PAGES:
    (ROOT / f'{d["slug"]}.html').write_text(page(d))
sm = (ROOT / "sitemap.xml").read_text()
for d in PAGES:
    loc = f"{BASE}{d['slug']}.html"
    if loc not in sm:
        sm = sm.replace("</urlset>", f"  <url><loc>{loc}</loc><lastmod>2026-12-20</lastmod><priority>0.7</priority></url>\n</urlset>")
sm = re.sub(r"(<loc>https://www.warrenwill.net/dj-equipment-mieten-muenchen.html</loc>\s*<lastmod>)[^<]*", r"\g<1>2026-12-20", sm)
(ROOT / "sitemap.xml").write_text(sm)
print("ok", len(PAGES))
