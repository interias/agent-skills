"""#300: a hint of the person to a mission in the deployment ("Node ist jetzt 24.23.0"). An action like every
other: only from a paired device with the right, only for a mission the driver still works on, and only to a
driver that says it takes hints. Each hint stays its own until the driver fetches it; the card shows it on its
way, arrived at the driver and handed to the run."""

from conftest import fremd, koppeln

FORGE = 'interias/flotte-probe'
TEXT = 'Node ist jetzt 24.23.0, die Bedingung aus PR #686 ist erfüllt'


def hinweis(c, epic, text=TEXT, pin='4711'):
    body = {'forge': FORGE, 'epic': epic, 'art': 'hinweis', 'nr': None, 'seit': None, 'text': text}
    return c.post('/api/handlung', json=body, headers={'X-Bruecke-Pin': pin} if pin is not None else {})


def offene(c):
    return c.get('/api/handlungen', params={'forge': FORGE}).json()


def tafel(c):
    return c.get('/api/tafel').json()


def mit_hinweisen(bericht):
    bericht['hinweisAnnahme'] = True
    return bericht


def aelter(bericht):
    """A report of a driver before #300: no hinweisAnnahme, no hints at its missions."""
    bericht.pop('hinweisAnnahme', None)
    for e in bericht['epics']:
        e.pop('hinweise', None)
    return bericht


def test_nur_ein_geraet_mit_recht_schickt_einen_hinweis(client, bericht):
    client.post('/api/bericht', json=mit_hinweisen(bericht))
    assert hinweis(fremd(client), 38).status_code == 401
    stumm = fremd(client)
    koppeln(stumm, handeln=False)
    assert hinweis(stumm, 38).status_code == 403
    assert offene(client) == []
    assert hinweis(client, 38, pin=None).status_code == 200


def test_der_treiber_holt_jeden_hinweis_einzeln_ab(client, bericht):
    client.post('/api/bericht', json=mit_hinweisen(bericht))
    assert hinweis(client, 38, '  erster  ').json()['ok']
    assert hinweis(client, 38, 'zweiter').json()['ok']
    geholt = offene(client)
    assert [(h['epic'], h['art'], h['nr'], h['seit'], h['text'], h['herkunft']) for h in geholt] == [
        (38, 'hinweis', None, None, 'erster', 'Mensch über die Brücke'),
        (38, 'hinweis', None, None, 'zweiter', 'Mensch über die Brücke'),
    ]
    # fetched already: a third one is new, never a 409
    assert hinweis(client, 38, 'dritter').status_code == 200


def test_laufend_wartend_geparkt_und_im_pr_ja_angedockt_aufgegeben_und_fremd_nein(client, bericht):
    bericht['epics'].append({'nr': 50, 'titel': 'Altes Epic', 'stufe': 'wartend', 'imEinsatz': False})
    bericht['epics'].append({'nr': 51, 'titel': 'Aufgegeben', 'stufe': 'abgebrochen', 'aufgegebenAm': '2026-11-20T10:00:00Z'})
    client.post('/api/bericht', json=mit_hinweisen(bericht))
    # 38 läuft, 41 wartet, 40 blockiert (geparkt wie blockiert), 36 im PR
    for nr in (38, 41, 40, 36):
        assert hinweis(client, nr).status_code == 200, nr
    assert hinweis(client, 99).status_code == 404
    for nr in (35, 50, 51):
        assert hinweis(client, nr).status_code == 409, nr


def test_die_form_epic_und_text(client, bericht):
    client.post('/api/bericht', json=mit_hinweisen(bericht))
    assert hinweis(client, 38, '   ').status_code == 422
    assert hinweis(client, 38, None).status_code == 422
    assert hinweis(client, 0).status_code == 422
    assert hinweis(client, 38, 'x' * 2001).status_code == 422


def test_ein_aelterer_treiber_nimmt_keine_hinweise(client, bericht):
    client.post('/api/bericht', json=aelter(bericht))
    assert hinweis(client, 38).status_code == 409
    assert offene(client) == []


def test_die_karte_zeigt_unterwegs_angekommen_und_uebergeben(client, bericht):
    b = mit_hinweisen(bericht)
    lauf = next(e for e in b['epics'] if e['nr'] == 38)
    lauf['hinweise'] = [
        {'text': 'älterer Hinweis', 'zeit': '2026-11-20T14:00:00Z', 'uebergeben': '2026-11-20T14:05:00Z'},
        {'text': 'noch nicht beim Lauf', 'zeit': '2026-11-20T14:10:00Z', 'uebergeben': None},
    ]
    client.post('/api/bericht', json=b)
    hinweis(client, 38, 'unterwegs')
    t = tafel(client)
    karte = next(x for x in t['unterwegs']['laeufe'] if x['nr'] == 38)
    assert karte['hinweisBar'] is True
    assert [(h['text'], h['stand']) for h in karte['hinweise']] == [
        ('älterer Hinweis', 'uebergeben'),
        ('noch nicht beim Lauf', 'angekommen'),
        ('unterwegs', 'unterwegs'),
    ]
    assert karte['hinweise'][0]['uebergeben'] == '2026-11-20T14:05:00Z'
    # each card of the board carries it: a waiting one, a blocked one, one in the queue
    bereit = next(x for x in t['unterwegs']['bereit'] if x['nr'] == 41)
    blockade = next(x for x in t['braucht'] if x['art'] == 'blockade' and x['epic'] == 40)
    schlange = next(x for x in t['unterwegs']['schlange'] if x['nr'] == 36)
    assert bereit['hinweisBar'] and blockade['hinweisBar'] and schlange['hinweisBar']
    assert bereit['hinweise'] == [] and blockade['hinweise'] == []


def test_ohne_annahme_des_treibers_kein_feld(client, bericht):
    client.post('/api/bericht', json=aelter(bericht))
    karte = next(x for x in tafel(client)['unterwegs']['laeufe'] if x['nr'] == 38)
    assert karte['hinweisBar'] is False and karte['hinweise'] == []
