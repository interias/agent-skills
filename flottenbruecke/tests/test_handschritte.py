"""#278 Handschritte nach dem Andocken: a step the driver reports in `bald` with an art (andocken: a line of the PR's
section "Nach dem Andocken" or a file of hand_paths; nach_merge: a command that ended with exit != 0) is a card of
"Braucht dich" like a step of the admiral's, marked by its art. "Erledigt" is the same action, `erledigt` with `bald:<id>`."""

FORGE = 'interias/flotte-probe'


def tafel(c):
    return c.get('/api/tafel').json()


def schritte():
    return [
        {'id': '39-1763650000000-1', 'epic': 39, 'kurz': 'Migration der Betriebsdatenbank fahren.', 'warum': 'Abschnitt „Nach dem Andocken“ im PR #45', 'zeit': '2026-11-20T14:10:00Z', 'art': 'andocken'},
        {'id': '39-1763650000000-2', 'epic': 39, 'kurz': 'nach_merge Exit 1: npm run deploy.', 'warum': 'nach_merge fehlgeschlagen (Exit 1): boom', 'zeit': '2026-11-20T14:11:00Z', 'art': 'nach_merge'},
    ]


def test_ein_schritt_nach_dem_andocken_ist_eine_karte_braucht_dich_und_zaehlt(client, bericht):
    bericht['bald'] += schritte()
    assert client.post('/api/bericht', json=bericht).status_code == 200
    t = tafel(client)
    karten = [x for x in t['braucht'] if x['art'] == 'schritt']
    assert [(x['id'], x['schluessel'], x['schritt'], x['epic'], x['ganzerLauf']) for x in karten] == [
        (f'schritt:{FORGE}#39-1763650000000-1', 'bald:39-1763650000000-1', 'andocken', 39, False),
        (f'schritt:{FORGE}#39-1763650000000-2', 'bald:39-1763650000000-2', 'nach_merge', 39, False),
    ]
    assert karten[0]['kurz'] == 'Migration der Betriebsdatenbank fahren.' and karten[1]['warum'].startswith('nach_merge fehlgeschlagen')
    assert karten[0]['erledigt'] is None and karten[0]['wartetS'] is not None and karten[0]['seit']
    # the step of the admiral's (no art) stays in "bald", the steps after a docking are not there
    assert [(s['schluessel'], s['art']) for s in t['bald']] == [('bald:39-1763647200000-0', None)]


def test_erledigt_quittiert_den_schritt_nach_dem_andocken(client, bericht):
    bericht['bald'] += schritte()
    client.post('/api/bericht', json=bericht)
    r = client.post('/api/handlung', json={'forge': FORGE, 'epic': 39, 'art': 'erledigt', 'nr': None, 'seit': None, 'text': 'bald:39-1763650000000-2'}, headers={'X-Bruecke-Pin': '4711'})
    assert r.json()['ok']
    [h] = client.get('/api/handlungen', params={'forge': FORGE}).json()
    assert (h['epic'], h['art'], h['text']) == (39, 'erledigt', 'bald:39-1763650000000-2')
    assert next(x for x in tafel(client)['braucht'] if x['art'] == 'schritt' and x['schritt'] == 'nach_merge')['erledigt'] is not None
    # a step the driver does not report any more is refused
    r = client.post('/api/handlung', json={'forge': FORGE, 'epic': 39, 'art': 'erledigt', 'nr': None, 'seit': None, 'text': 'bald:weg'}, headers={'X-Bruecke-Pin': '4711'})
    assert r.status_code == 404


def test_ein_unbekannte_art_ist_abgelehnt_ein_aelterer_treiber_meldet_keine(client, bericht):
    bericht['bald'] += [{**schritte()[0], 'art': 'irgendwas'}]
    assert client.post('/api/bericht', json=bericht).status_code == 422
    # an older driver: no art at all
    bericht['bald'] = [{k: v for k, v in schritte()[0].items() if k != 'art'}]
    assert client.post('/api/bericht', json=bericht).status_code == 200
    assert [s['art'] for s in tafel(client)['bald']] == [None]
    assert [x for x in tafel(client)['braucht'] if x['art'] == 'schritt'] == []
