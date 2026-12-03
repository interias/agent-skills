"""#282 Lernvorschläge für die Skills: a card "Issue in agent-skills anlegen?" per proposal the driver reports. Only the
click ("Issue anlegen") goes to the driver as an action, which creates the issue; "Verwerfen" drops the card. The
bridge itself talks to no forge."""

FORGE = 'interias/flotte-probe'
KARTE = '39-1763647200000-0'


def tafel(c):
    return c.get('/api/tafel').json()


def handeln(c, epic, art, text):
    return c.post('/api/handlung', json={'forge': FORGE, 'epic': epic, 'art': art, 'nr': None, 'seit': None, 'text': text}, headers={'X-Bruecke-Pin': '4711'})


def test_die_karte_zeigt_das_issue_wie_es_angelegt_wird(client, bericht):
    client.post('/api/bericht', json=bericht)
    [k] = tafel(client)['lern']
    assert (k['forge'], k['epic'], k['kartenId'], k['ziel'], k['titel']) == (FORGE, 39, KARTE, 'interias/agent-skills', 'Mission-Skill: Port vor dem Start nennen')
    assert k['text'].startswith('Vorschlag der Lernschleife aus einem Lauf der Flotte') and 'Form: skilltext' in k['text']
    assert (k['anlegen'], k['verwerfen']) == (None, None)
    # not counted among the cards that wait on the person, like "Dein Schritt bald"
    assert all(x['art'] != 'lern' for x in tafel(client)['braucht'])


def test_der_klick_geht_als_handlung_an_den_treiber_mit_der_kennung(client, bericht):
    client.post('/api/bericht', json=bericht)
    assert handeln(client, 39, 'lern_issue', KARTE).json()['ok']
    # a second click before the driver fetches it is the same action
    assert handeln(client, 39, 'lern_issue', KARTE).json()['ok']
    [h] = client.get('/api/handlungen', params={'forge': FORGE}).json()
    assert (h['epic'], h['art'], h['text']) == (39, 'lern_issue', KARTE)
    assert tafel(client)['lern'][0]['anlegen'] is not None
    # the card stays until the driver reports it gone
    assert len(tafel(client)['lern']) == 1


def test_verwerfen_ist_erledigt_mit_lern_und_der_kennung(client, bericht):
    client.post('/api/bericht', json=bericht)
    assert handeln(client, 39, 'erledigt', f'lern:{KARTE}').json()['ok']
    [h] = client.get('/api/handlungen', params={'forge': FORGE}).json()
    assert (h['art'], h['text']) == ('erledigt', f'lern:{KARTE}')
    k = tafel(client)['lern'][0]
    assert k['verwerfen'] is not None and k['anlegen'] is None


def test_eine_karte_die_der_treiber_nicht_meldet_ist_abgelehnt(client, bericht):
    client.post('/api/bericht', json=bericht)
    assert handeln(client, 39, 'lern_issue', 'weg').status_code == 404
    # the card belongs to its mission
    assert handeln(client, 38, 'lern_issue', KARTE).status_code == 404
    assert handeln(client, 39, 'erledigt', 'lern:weg').status_code == 404
    assert handeln(client, 39, 'lern_issue', ' ').status_code == 422
    assert client.get('/api/handlungen', params={'forge': FORGE}).json() == []


def test_ein_bericht_ohne_lernkarten_zeigt_keine(client, bericht):
    del bericht['lernKarten']
    client.post('/api/bericht', json=bericht)
    assert tafel(client)['lern'] == []
    assert handeln(client, 39, 'lern_issue', KARTE).status_code == 404
