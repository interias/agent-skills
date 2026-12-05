"""#300: the field "Hinweis an die Mission" on the board, in a browser (tests/seite.py). The microphone uses the
browser's speech recognition and is gone without it; what it hears goes into the field, editable until it is sent."""
import json
import urllib.request

import pytest
from playwright.sync_api import sync_playwright

from seite import PIN, bruecke, fuellen

KARTE = '#e2-liste > [data-id="epic:interias/flotte-probe#38"]'
OHNE = 'window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined;'
# a recognition that does nothing on its own: the test plays its results
ATTRAPPE = """window.webkitSpeechRecognition = undefined;
window.SpeechRecognition = class { constructor() { window.erkennung = this; } start() { this.laeuft = true; } stop() { this.laeuft = false; this.onend?.(); } };"""


def _koppeln_mit_recht(basis: str, am_rechner: str) -> str:
    """A paired device with the right to act, as the machine grants it; returns its cookie."""
    kopf = {'Content-Type': 'application/json', 'X-Bruecke-Pin': PIN}
    with urllib.request.urlopen(urllib.request.Request(basis + '/api/geraete/koppeln', json.dumps({'name': 'Testgerät'}).encode(), kopf)) as a:
        cookie, geraet = a.headers['Set-Cookie'].split(';', 1)[0], json.loads(a.read())['geraet']
    urllib.request.urlopen(urllib.request.Request(f"{am_rechner}/api/geraete/{geraet['id']}/rechte", json.dumps({'antworten': True, 'handeln': True}).encode(), kopf))
    return cookie


@pytest.fixture(scope='module')
def welt():
    with bruecke() as (basis, am_rechner), sync_playwright() as pw:
        fuellen(basis)
        cookie = _koppeln_mit_recht(basis, am_rechner)
        browser = pw.chromium.launch()
        yield {'basis': basis, 'cookie': cookie, 'browser': browser}
        browser.close()


def _seite(welt, skript):
    ctx = welt['browser'].new_context(viewport={'width': 1440, 'height': 900}, locale='de-DE')
    name, wert = welt['cookie'].split('=', 1)
    ctx.add_cookies([{'name': name, 'value': wert, 'url': welt['basis']}])
    ctx.add_init_script(skript)
    seite = ctx.new_page()
    seite.goto(welt['basis'] + '/#bruecke')
    seite.wait_for_selector(f'{KARTE} [data-hw]')
    return seite


def test_ohne_spracherkennung_kein_mikrofon(welt):
    seite = _seite(welt, OHNE)
    karte = seite.locator(KARTE)
    # what the driver holds stands on the card with its state
    assert 'angekommen, geht mit dem nächsten Zug an den Lauf' in karte.locator('.hw-liste').text_content()
    assert karte.locator('.hw-form').is_hidden()
    karte.locator('[data-hw]').click()
    assert karte.locator('.hw-form textarea').is_visible()
    assert karte.locator('[data-hw-mikro]').count() == 0
    # a tap into the field does not open the history of the mission
    karte.locator('.hw-form textarea').click()
    assert not seite.locator('#verlauf').evaluate('el => el.classList.contains("offen")')


def test_diktat_fuellt_das_feld_und_der_text_bleibt_aenderbar(welt):
    seite = _seite(welt, ATTRAPPE)
    karte = seite.locator(KARTE)
    karte.locator('[data-hw]').click()
    feld = karte.locator('.hw-form textarea')
    feld.fill('Hallo.')
    karte.locator('[data-hw-mikro]').click()
    assert seite.evaluate('window.erkennung.lang') == 'de-DE'
    assert seite.evaluate('window.erkennung.interimResults') is True
    assert karte.locator('[data-hw-mikro]').get_attribute('aria-pressed') == 'true'
    # an interim result goes in at once, the final one replaces it
    seite.evaluate("window.erkennung.onresult({ results: [[{ transcript: 'Node ist jetzt' }]] })")
    assert feld.input_value() == 'Hallo. Node ist jetzt'
    seite.evaluate("window.erkennung.onresult({ results: [[{ transcript: 'Node ist jetzt 24.23.0' }]] })")
    assert feld.input_value() == 'Hallo. Node ist jetzt 24.23.0'
    karte.locator('[data-hw-mikro]').click()
    assert karte.locator('[data-hw-mikro]').get_attribute('aria-pressed') == 'false'
    feld.fill('Node ist jetzt 24.23.0, die Bedingung ist erfüllt')
    karte.locator('[data-hw-senden]').click()
    seite.wait_for_function(f'() => document.querySelector(\'{KARTE} .hw-form\').hidden')
    tafel = json.loads(urllib.request.urlopen(welt['basis'] + '/api/tafel').read())
    lauf = next(x for x in tafel['unterwegs']['laeufe'] if x['nr'] == 38)
    assert lauf['hinweise'][-1] == {'text': 'Node ist jetzt 24.23.0, die Bedingung ist erfüllt', 'zeit': lauf['hinweise'][-1]['zeit'], 'stand': 'unterwegs', 'uebergeben': None, 'abgeholt': False}
    seite.wait_for_function(f"() => document.querySelector('{KARTE} .hw-liste').textContent.includes('gesendet')")
