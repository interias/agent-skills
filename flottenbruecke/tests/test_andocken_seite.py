"""#304: the card of a PR waiting to dock in a browser (tests/seite.py): the summary opens on a tap, the PR links to the
forge, "Andocken" sends exactly this PR, and "Nachtlauf freigeben" asks first and says that main stays red."""
import json
import urllib.request

import pytest
from playwright.sync_api import sync_playwright

from seite import BEISPIEL, bruecke, fuellen
from test_andocken_bruecke import HALT, mit_halt
from test_hinweis_seite import _koppeln_mit_recht

KARTE = '#e2-liste > [data-id="epic:interias/flotte-probe#{}:s"]'


def _offen(basis):
    with urllib.request.urlopen(basis + '/api/handlungen?forge=interias/flotte-probe') as a:
        return json.loads(a.read())


@pytest.fixture(scope='module')
def welt():
    with bruecke() as (basis, am_rechner), sync_playwright() as pw:
        fuellen(basis)
        bericht = mit_halt(json.loads((BEISPIEL / 'bericht.json').read_text(encoding='utf-8')))
        urllib.request.urlopen(urllib.request.Request(basis + '/api/bericht', json.dumps(bericht).encode(), {'Content-Type': 'application/json'}))
        cookie = _koppeln_mit_recht(basis, am_rechner)
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='de-DE')
        name, wert = cookie.split('=', 1)
        ctx.add_cookies([{'name': name, 'value': wert, 'url': basis}])
        seite = ctx.new_page()
        seite.goto(basis + '/#bruecke')
        seite.wait_for_selector(f'{KARTE.format(37)} [data-andocken]')
        yield {'basis': basis, 'seite': seite}
        browser.close()


def test_zusammenfassung_und_pr_link(welt):
    karte = welt['seite'].locator(KARTE.format(37))
    assert karte.locator('.ak-pr a').get_attribute('href') == 'https://github.com/interias/flotte-probe/pull/45'
    assert karte.locator('.ak-zeilen').count() == 0
    karte.locator('[data-andock-auf]').click()
    zeilen = karte.locator('.ak-zeilen').text_content()
    assert 'Missionszielen abgenommen' in zeilen
    assert 'Die Versionsdatei liest noch kein Skript aus' in zeilen
    assert 'grün · Basis a7d3a91 · HEAD beef0045' in zeilen
    # the head docking now: the reason, no button
    kopf = welt['seite'].locator(KARTE.format(36))
    assert kopf.locator('[data-andocken]').count() == 0
    assert 'der PR wird gerade angedockt' in kopf.locator('.ak .hinweis').text_content()


def test_halt_mit_grund_und_roten_teilen(welt):
    halt = welt['seite'].locator(KARTE.format(37)).locator('.ak-halt')
    assert 'Andock-Schlange hält' in halt.text_content()
    assert 'Rot geworden: flotte, bruecke' in halt.locator('.ak-teile').text_content()
    assert halt.locator('a').get_attribute('href') == 'https://github.com/interias/flotte-probe/issues/691'


def test_andocken_schickt_genau_diesen_pr(welt):
    seite = welt['seite']
    seite.locator(KARTE.format(37)).locator('[data-andocken]').click()
    seite.wait_for_selector(f'{KARTE.format(37)} .ak .angekommen')
    assert [(h['epic'], h['art'], h['text']) for h in _offen(welt['basis']) if h['art'] == 'andocken'] == [(37, 'andocken', '45')]


def test_freigabe_fragt_zuerst_und_nennt_main_rot(welt):
    seite = welt['seite']
    karte = seite.locator(KARTE.format(37))
    karte.locator('[data-nacht-frei]').click()
    assert 'main bleibt rot (flotte, bruecke)' in seite.locator('#ja-text').text_content()
    seite.locator('#ja-dialog button[value="nein"]').click()
    assert not [h for h in _offen(welt['basis']) if h['art'] == 'nachtlauf_freigeben']
    karte.locator('[data-nacht-frei]').click()
    seite.locator('#ja-knopf').click()
    seite.wait_for_selector(f'{KARTE.format(37)} .ak-halt .angekommen')
    assert [(h['epic'], h['text']) for h in _offen(welt['basis']) if h['art'] == 'nachtlauf_freigeben'] == [(37, HALT['seit'])]
