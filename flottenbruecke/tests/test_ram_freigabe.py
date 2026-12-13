"""The person releases the RAM brake for one held mission: only where the driver says it holds it
(ramGehalten), and the card shows the release on its way."""

import json
import urllib.request

from playwright.sync_api import sync_playwright

from seite import PIN, bruecke, fuellen
from test_hinweis_seite import _koppeln_mit_recht

FORGE = 'interias/flotte-probe'


def freigeben(c, epic=38, pin='4711'):
    body = {'forge': FORGE, 'epic': epic, 'art': 'ram_freigeben', 'nr': None, 'seit': None, 'text': None}
    return c.post('/api/handlung', json=body, headers={'X-Bruecke-Pin': pin})


def gehalten(bericht, nr=38):
    next(e for e in bericht['epics'] if e['nr'] == nr)['ramGehalten'] = True
    return bericht


def test_nur_eine_von_der_ram_bremse_gehaltene_mission(client, bericht):
    client.post('/api/bericht', json=bericht)
    assert freigeben(client).status_code == 409
    client.post('/api/bericht', json=gehalten(bericht))
    assert freigeben(client).status_code == 200
    assert [(h['epic'], h['art']) for h in client.get('/api/handlungen', params={'forge': FORGE}).json()] == [(38, 'ram_freigeben')]


def test_der_knopf_auf_der_karte_schickt_die_freigabe(bericht):
    with bruecke() as (basis, am_rechner), sync_playwright() as pw:
        fuellen(basis)
        kopf = {'Content-Type': 'application/json', 'X-Bruecke-Pin': PIN}
        urllib.request.urlopen(urllib.request.Request(basis + '/api/bericht', json.dumps(gehalten(bericht)).encode(), kopf))
        name, wert = _koppeln_mit_recht(basis, am_rechner).split('=', 1)
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='de-DE')
        ctx.add_cookies([{'name': name, 'value': wert, 'url': basis}])
        seite = ctx.new_page()
        seite.goto(basis + '/#bruecke')
        karte = seite.locator('#e2-liste > [data-id="epic:interias/flotte-probe#38"]')
        karte.locator('[data-ram-frei]').click()
        karte.locator('.angekommen', has_text='Trotzdem weiter').wait_for()
        assert karte.locator('[data-ram-frei]').count() == 0
        browser.close()
