"""#304: a finished mission whose PR waits to dock. The card shows the summary of the last state and the PR link; the
button "Andocken" orders the driver to dock exactly that PR (it goes through merge.ps1, the bridge never merges). While
a red night run holds the queue the card names it, and "Nachtlauf freigeben" is `flotte nachtlauf --freigeben`. Both
only from a paired device with the right, only to a driver that says it takes them, and in the device log."""

from conftest import fremd, koppeln

FORGE = 'interias/flotte-probe'
HALT = {'seit': '2026-12-06T02:41:00.000Z', 'grund': 'Nachtlauf rot auf origin/main @ abc1234, auch in der Wiederholung (rot: flotte)', 'commit': 'abc1234def5678', 'basis': 'main', 'issue': 691, 'teile': ['flotte', 'bruecke'], 'gruen': None}


def handlung(c, epic, art, text, pin='4711'):
    body = {'forge': FORGE, 'epic': epic, 'art': art, 'nr': None, 'seit': None, 'text': text}
    return c.post('/api/handlung', json=body, headers={'X-Bruecke-Pin': pin} if pin is not None else {})


def offene(c):
    return c.get('/api/handlungen', params={'forge': FORGE}).json()


def schlange(c, nr):
    return next(k for k in c.get('/api/tafel').json()['unterwegs']['schlange'] if k['nr'] == nr)


def mit_halt(bericht):
    bericht['nachtlauf']['halt'] = HALT
    return bericht


def aelter(bericht):
    """A report of a driver before #304: no andockAnnahme, no card at its PRs."""
    bericht.pop('andockAnnahme', None)
    for e in bericht['epics']:
        e.pop('andockbereit', None)
    return bericht


def test_karte_zeigt_zusammenfassung_und_pr_link(client, bericht):
    client.post('/api/bericht', json=bericht)
    k = schlange(client, 37)
    assert k['prUrl'] == 'https://github.com/interias/flotte-probe/pull/45'
    assert k['andockbereit'] == {'bar': True, 'grund': None, 'angewiesen': None, 'offen': '- Die Versionsdatei liest noch kein Skript aus', 'gate': {'basis': 'a7d3a91', 'head': 'beef0045', 'gruen': True, 'quelle': 'pr', 'zeit': None}}
    assert k['pakete'] and k['andockHandlung'] is None
    assert k['nachtHalt'] is None
    # the head docking now: no button, the reason instead
    assert schlange(client, 36)['andockbereit']['grund'] == 'der PR wird gerade angedockt'


def test_ohne_gekoppeltes_geraet_abgewiesen(client, bericht):
    client.post('/api/bericht', json=mit_halt(bericht))
    assert handlung(fremd(client), 37, 'andocken', '45').status_code == 401
    assert handlung(fremd(client), 37, 'nachtlauf_freigeben', HALT['seit']).status_code == 401
    stumm = fremd(client)
    koppeln(stumm, handeln=False)
    assert handlung(stumm, 37, 'andocken', '45').status_code == 403
    assert handlung(stumm, 37, 'nachtlauf_freigeben', HALT['seit']).status_code == 403
    assert offene(client) == []


def test_andocken_erreicht_den_treiber_und_steht_im_logbuch(client, bericht):
    client.post('/api/bericht', json=bericht)
    assert handlung(client, 37, 'andocken', '45', pin=None).json()['ok']
    [h] = offene(client)
    assert (h['epic'], h['art'], h['text'], h['herkunft'], h['geraet']) == (37, 'andocken', '45', 'Mensch über die Brücke', 'Testgerät')
    # the card waits for the driver, no second button
    assert schlange(client, 37)['andockHandlung']['art'] == 'andocken'
    log = client.get('/api/tafel').json()['geraeteLogbuch']
    assert any('"art":"andocken"' in z['befehl'] and '"text":"45"' in z['befehl'] for z in log)


def test_andocken_nur_fuer_genau_diesen_pr_und_wenn_der_treiber_es_annimmt(client, bericht):
    client.post('/api/bericht', json=bericht)
    assert handlung(client, 37, 'andocken', '44').status_code == 409
    assert handlung(client, 37, 'andocken', 'alle').status_code == 422
    # the head is docking already: the driver's reason comes back
    r = handlung(client, 36, 'andocken', '44')
    assert r.status_code == 409 and 'gerade angedockt' in r.json()['detail']
    # a running mission has no PR waiting
    assert handlung(client, 39, 'andocken', '45').status_code == 409
    assert handlung(client, 99, 'andocken', '45').status_code == 404
    client.post('/api/bericht', json=aelter(bericht))
    assert handlung(client, 37, 'andocken', '45').status_code == 409
    assert schlange(client, 37)['andockbereit'] is None
    assert offene(client) == []


def test_schlange_haelt_mit_grund_und_roten_teilen_und_freigabe(client, bericht):
    client.post('/api/bericht', json=mit_halt(bericht))
    k = schlange(client, 37)
    assert k['nachtHalt']['teile'] == ['flotte', 'bruecke'] and k['nachtHalt']['grund'] == HALT['grund']
    assert k['nachtHaltIssueUrl'] == 'https://github.com/interias/flotte-probe/issues/691'
    # only the halt the card showed
    assert handlung(client, 37, 'nachtlauf_freigeben', '2026-12-05T02:00:00.000Z').status_code == 409
    assert handlung(client, 37, 'nachtlauf_freigeben', HALT['seit']).json()['ok']
    [h] = offene(client)
    assert (h['epic'], h['art'], h['text']) == (37, 'nachtlauf_freigeben', HALT['seit'])
    assert schlange(client, 36)['freigabe']['art'] == 'nachtlauf_freigeben'


def test_ohne_halt_keine_freigabe(client, bericht):
    client.post('/api/bericht', json=bericht)
    assert handlung(client, 0, 'nachtlauf_freigeben', HALT['seit']).status_code == 409
    client.post('/api/bericht', json=aelter(mit_halt(bericht)))
    assert handlung(client, 0, 'nachtlauf_freigeben', HALT['seit']).status_code == 409
    # an older driver: the card shows no halt with a button it could not take
    assert schlange(client, 37)['nachtHalt'] is None
