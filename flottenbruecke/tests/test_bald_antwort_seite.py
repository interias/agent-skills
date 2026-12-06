"""#302: the card "Dein Schritt bald" in a browser (tests/seite.py): a step with a choice answers like a question, a step
from before #302 offers free text beside "Erledigt", a plain step keeps "Erledigt" only."""
import json
import urllib.request

import pytest
from playwright.sync_api import sync_playwright

from seite import BEISPIEL, bruecke, fuellen
from test_bald_antwort import ALT, GRIFF, WAHL, mit_wahl
from test_hinweis_seite import _koppeln_mit_recht

KARTE = '#e1-liste > [data-id="bald:interias/flotte-probe#{}"]'


@pytest.fixture(scope='module')
def welt():
    with bruecke() as (basis, am_rechner), sync_playwright() as pw:
        fuellen(basis)
        bericht = mit_wahl(json.loads((BEISPIEL / 'bericht.json').read_text(encoding='utf-8')))
        urllib.request.urlopen(urllib.request.Request(basis + '/api/bericht', json.dumps(bericht).encode(), {'Content-Type': 'application/json'}))
        cookie = _koppeln_mit_recht(basis, am_rechner)
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, locale='de-DE')
        name, wert = cookie.split('=', 1)
        ctx.add_cookies([{'name': name, 'value': wert, 'url': basis}])
        seite = ctx.new_page()
        seite.goto(basis + '/#bruecke')
        seite.wait_for_selector(f"{KARTE.format(WAHL['id'])} .opt")
        yield {'basis': basis, 'seite': seite}
        browser.close()


def test_schritt_ohne_wahl_und_alte_karte(welt):
    griff = welt['seite'].locator(KARTE.format(GRIFF['id']))
    assert griff.locator('[data-erledigt]').count() == 1
    assert griff.locator('textarea, .opt').count() == 0
    alt = welt['seite'].locator(KARTE.format(ALT))
    assert alt.locator('textarea').is_visible()
    assert alt.locator('[data-erledigt]').count() == 1
    assert alt.locator('.opt').count() == 0


def test_wahl_mit_empfehlung_senden(welt):
    karte = welt['seite'].locator(KARTE.format(WAHL['id']))
    assert karte.locator('.opt').all_text_contents()[0].startswith('AKopf zuerst')
    assert karte.locator('.opt.empfohlen').get_attribute('data-b') == 'A'
    assert karte.locator('[data-senden]').text_content() == 'A nehmen · Empfehlung'
    karte.locator('.opt[data-b="B"]').click()
    assert karte.locator('[data-senden]').text_content() == 'B senden'
    karte.locator('[data-senden]').click()
    welt['seite'].wait_for_function(f"() => document.querySelector('{KARTE.format(WAHL['id'])}').textContent.includes('Deine Antwort: B')")
    tafel = json.loads(urllib.request.urlopen(welt['basis'] + '/api/tafel').read())
    assert next(k for k in tafel['bald'] if k['schrittId'] == WAHL['id'])['antwort']['option'] == 'B'
