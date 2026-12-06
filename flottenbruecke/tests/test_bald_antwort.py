"""#302: a step of the admiral's ("Dein Schritt bald") that leaves the person a choice is answered on the bridge like a
question: options, free text, the recommendation marked. The answer goes to the driver as the action bald-antwort; it
comments the decision at the issue and hands it to run and admiral at the next turn. A plain step keeps "Erledigt"; a
step from before #302 (no options, not marked as plain) gets free text beside it."""
import json

from conftest import fremd, koppeln

FORGE = 'interias/flotte-probe'
ALT = '39-1763647200000-0'
WAHL = {'id': '39-1763650000000-1', 'epic': 39, 'kurz': 'Am Missions-PR wählen, wie „Kopf zuerst“ geschnitten wird.', 'warum': 'Admiral zu Frage 3', 'zeit': '2026-11-20T14:00:00Z',
        'wahl': {'optionen': [{'buchstabe': 'A', 'text': 'Kopf zuerst, Rest danach'}, {'buchstabe': 'B', 'text': 'alles in einem PR'}, {'buchstabe': 'C', 'text': 'Kopf weglassen'}], 'empfohlen': ['A'], 'mehrfach': False}}
GRIFF = {'id': '39-1763650000000-2', 'epic': 39, 'kurz': 'ADR-0013 auf main bringen.', 'warum': 'Admiral zu Frage 4', 'zeit': '2026-11-20T14:01:00Z', 'handgriff': True}


def mit_wahl(bericht, annahme=True):
    bericht['bald'] = [*bericht['bald'], WAHL, GRIFF]
    if annahme:
        bericht['baldAntwortAnnahme'] = True
    else:
        bericht.pop('baldAntwortAnnahme', None)
    return bericht


def antwort(c, schritt, option=None, text=None, epic=39, pin='4711'):
    body = {'forge': FORGE, 'epic': epic, 'art': 'bald-antwort', 'nr': None, 'seit': None, 'text': json.dumps({'id': schritt, 'option': option, 'text': text})}
    return c.post('/api/handlung', json=body, headers={'X-Bruecke-Pin': pin} if pin is not None else {})


def karten(c):
    return {k['schrittId']: k for k in c.get('/api/tafel').json()['bald']}


def offene(c):
    return [(h['epic'], h['art'], json.loads(h['text'])) for h in c.get('/api/handlungen', params={'forge': FORGE}).json()]


def test_die_karte_je_schritt_wahl_freitext_oder_nur_erledigt(client, bericht):
    client.post('/api/bericht', json=mit_wahl(bericht))
    k = karten(client)
    assert (k[WAHL['id']]['antwortBar'], [o['buchstabe'] for o in k[WAHL['id']]['optionen']], k[WAHL['id']]['empfohlen'], k[WAHL['id']]['mehrfach']) == (True, ['A', 'B', 'C'], ['A'], False)
    # a step from before #302: free text, no options
    assert (k[ALT]['antwortBar'], k[ALT]['optionen']) == (True, [])
    # a plain step: "Erledigt" only, as before
    assert k[GRIFF['id']]['antwortBar'] is False
    assert all(x['antwort'] is None for x in k.values())


def test_ein_aelterer_treiber_behaelt_erledigt(client, bericht):
    client.post('/api/bericht', json=mit_wahl(bericht, annahme=False))
    assert not any(x['antwortBar'] for x in karten(client).values())
    assert antwort(client, WAHL['id'], 'A').status_code == 409


def test_antwort_mit_option_geht_an_den_treiber_und_steht_auf_der_karte(client, bericht):
    client.post('/api/bericht', json=mit_wahl(bericht))
    assert antwort(client, WAHL['id'], ' b ').json()['ok']
    a = karten(client)[WAHL['id']]['antwort']
    assert (a['option'], a['text'], a['abgeholt']) == ('B', None, False)
    # changed before the driver fetched it: the last one counts, one per step
    assert antwort(client, WAHL['id'], 'C', 'aber erst nach #12').json()['ok']
    assert offene(client) == [(39, 'bald-antwort', {'id': WAHL['id'], 'option': 'C', 'text': 'aber erst nach #12'})]
    # fetched: the driver answers the step, a later answer comes too late
    assert antwort(client, WAHL['id'], 'A').status_code == 409


def test_antwort_mit_freitext_auch_an_einer_alten_karte(client, bericht):
    client.post('/api/bericht', json=mit_wahl(bericht))
    assert antwort(client, ALT, text='  config/flotte.json liegt seit heute auf main  ').json()['ok']
    assert antwort(client, WAHL['id'], text='Kopf zuerst, aber mit Tests').json()['ok']
    assert offene(client) == [
        (39, 'bald-antwort', {'id': ALT, 'option': None, 'text': 'config/flotte.json liegt seit heute auf main'}),
        (39, 'bald-antwort', {'id': WAHL['id'], 'option': None, 'text': 'Kopf zuerst, aber mit Tests'}),
    ]


def test_was_der_schritt_nicht_anbietet_wird_abgelehnt(client, bericht):
    client.post('/api/bericht', json=mit_wahl(bericht))
    assert antwort(client, 'weg', 'A').status_code == 404
    assert antwort(client, WAHL['id'], 'A', epic=38).status_code == 404
    assert antwort(client, WAHL['id'], 'D').status_code == 422
    assert antwort(client, WAHL['id'], 'A, B').status_code == 422
    assert antwort(client, ALT, 'A').status_code == 422
    assert antwort(client, WAHL['id']).status_code == 422
    assert antwort(client, WAHL['id'], text='x' * 2001).status_code == 422
    assert offene(client) == []


def test_nur_ein_gekoppeltes_geraet_mit_recht(client, bericht):
    client.post('/api/bericht', json=mit_wahl(bericht))
    assert antwort(fremd(client), WAHL['id'], 'A').status_code == 401
    stumm = fremd(client)
    koppeln(stumm, handeln=False)
    assert antwort(stumm, WAHL['id'], 'A').status_code == 403
    assert offene(client) == []
