# Forge-Zugriff

Welche Forge gilt, steht im Projektadapter (`forge`, `api`). Ohne Adapter wird sie aus
`git remote get-url origin` abgeleitet. Ist das CLI installiert, wird es bevorzugt, denn es kümmert
sich um Auth und Paginierung. Ist es das nicht, geht alles über `curl` gegen die API.

| | CLI | API-Basis | Token |
|---|---|---|---|
| Gitea | `tea` | `<host>/api/v1/repos/<owner>/<repo>` | Header `Authorization: token $TOKEN` |
| GitHub | `gh` | `https://api.github.com/repos/<owner>/<repo>` | `gh auth` oder `Authorization: Bearer $TOKEN` |
| GitLab | `glab` | `<host>/api/v4/projects/<url-encoded-path>` | Header `PRIVATE-TOKEN: $TOKEN` |

Liegt das Token in einer gitignorierten Datei (`token_file`), wird es im Bash-Werkzeug geladen,
nicht im PowerShell-Werkzeug, dort gilt andere Syntax:

```bash
set -a && . <token_file> && set +a
API=http://host:3003/api/v1/repos/Owner/Repo
curl -s -H "Authorization: token $GITEA_TOKEN" "$API/issues/41"
```

`$GITEA_TOKEN` steht in allen Beispielen dieser Datei für die Variable aus `token_env`, geladen
aus `token_file`. Nennt der Adapter eine andere Variable, wird sie eingesetzt. Welches Token gilt:
`adapter.md`, „Zwei Tokens".

## Diese Gitea-Instanz (`mb-vsv-cast:3003`)

Fünf Eigenheiten, die nirgends in einer Konfiguration stehen:

- **Nur englische Schließwörter.** `Closes #n` schließt beim Andocken, „Schließt #n" oder „Behebt #n"
  greift nicht. Das gilt für PR-Body und Commit-Nachrichten.
- **Ein Issue mit offenen Blockern lässt sich nicht schließen.** Der Server antwortet mit
  **HTTP 412**. Das fällt erst beim Andocken auf, wenn Gitea die `Closes`-Zeilen abarbeitet, nicht
  beim Eröffnen des Pull Requests. Deshalb gehört in den PR-Body, welches geschlossene Issue noch
  offene Blocker hat. Eine Mission betrifft das immer, weil die API ihre Missionsziele als Blocker führt: Der
  Pull Request trägt darum nie `Closes #<epic>` (welche Issues `Closes` bekommen: `SKILL.md`,
  Phase 6). Für Ketten unter den Missionszielen gilt: Ob Gitea die `Closes`-Zeilen der Reihe nach
  abarbeitet, ist ebenfalls nicht belegt. Die `Closes`-Zeilen stehen darum in der Reihenfolge des Graphen, Vorgänger zuerst, und im PR-Body
  steht je Missionsziel mit Blocker der Satz „schließt sich ggf. nicht automatisch (412), dann von Hand".
- **Listen sind bei 50 Einträgen gedeckelt**, auch wenn `limit` größer gesetzt ist. Mit
  `?limit=50&page=<n>` weiterblättern, bis eine Seite weniger als 50 Einträge liefert.
- **Ein Titel mit `WIP:` macht einen Pull Request zu `draft`.** Das Präfix ist also der Schalter:
  Solange etwas für einen Menschen offen ist, trägt der Titel `WIP: `. Wird der PR fertig, entfernt
  `PATCH /pulls/<nr>` mit neuem `title` das Präfix und damit den Entwurfsstatus.
- **Anonyme Aufrufe liefern 404 statt 401.** Ein 404 auf ein Issue, das es geben muss, heißt
  zuerst: Token fehlt oder ist nicht geladen. Es ist kein Beleg, dass das Issue nicht existiert.

Ohne Token, mit Basic Auth aus dem Git-Credential-Speicher (spill): Zugangsdaten einmal holen und
nie ausgeben.

```bash
CRED=$(printf 'url=http://mb-vsv-cast:3003\n\n' | git credential fill)
GU=$(printf '%s\n' "$CRED" | sed -n 's/^username=//p'); GP=$(printf '%s\n' "$CRED" | sed -n 's/^password=//p')
curl -s -u "$GU:$GP" "$API/issues/41"
```

## Abhängigkeiten lesen

- **Gitea:** `GET /issues/<nr>/dependencies` liefert die Issues, von denen `<nr>` **blockiert
  wird**. Was eine Kante bedeutet, entscheidet das Label `epic_label` (Standard `epic`) an beiden
  Enden:

  | `<nr>` | blockierendes Issue | Bedeutung |
  |---|---|---|
  | Mission | Mission | **Reihenfolge**: die andere Mission muss vorher fertig sein |
  | Mission | keine Mission | **Missionsziel** der Mission |
  | keine Mission | keine Mission | harter Vorgänger des Missionsziels |

  Trägt im Repository kein Issue das `epic_label`, gilt jede Kante von der Mission aus als Missionsziel, wie vor
  der Einführung des Labels. Die Lesart gehört in den Plan.
- **GitHub:** kennt keine Issue-Abhängigkeiten. Die Kanten stehen im Body, als Aufgabenlisten der
  Mission für die Missionsziele und als Zeilen wie `Blocked by #53` für die harten Kanten. Beides parsen und
  im Plan offenlegen, damit ein Mensch eine Fehldeutung sieht.
- **GitLab:** `GET /issues/<iid>/links` (Typ `blocks` / `is_blocked_by`).

## Abhängigkeiten nachtragen (Gitea)

Mit `write_back_dependencies` trägt der Lauf jede Kante, die er aus `header` oder `body` gelesen
hat, in die Gitea-Abhängigkeiten ein. So sieht jedes Werkzeug, das nur die API liest, denselben
Graphen wie der Lauf.

```
POST /repos/{owner}/{repo}/issues/{index}/dependencies
{"owner": "<owner>", "repo": "<repo>", "index": <nr>}
```

Gelesen wird das so: **`{index}` in der URL ist blockiert von dem Issue im Body.** „#12 wartet auf
#10" ist also `POST …/issues/12/dependencies` mit `"index": 10`. Vertauscht, wartet der Vorgänger
auf seinen Nachfolger.

Vor jedem `POST` prüfen, ob die Kante schon existiert:

```bash
curl -s -H "Authorization: token $GITEA_TOKEN" "$API/issues/12/dependencies" \
  | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).some(i=>i.number===10)))'
```

`false` heißt eintragen, `true` heißt überspringen. Jede nachgetragene Kante wird im
Eröffnungskommentar genannt. Eine Kante in ein anderes Repository (`"owner"`/`"repo"` weichen ab)
wird **nicht** nachgetragen: Ob die Instanz solche Kanten annimmt, ist nicht belegt
(`adapter.md`, Auslegung). Sie bleibt Text in der Kopfzeile, und der Plan sagt das.

## Statuslabels

Namen, Farben und Beschreibungen sind in allen Repositorys gleich, damit KIBO überall gleich aussieht
(die Farben sind die Zustandsfarben von KIBO):

| Name | Farbe | Beschreibung |
|---|---|---|
| `status/in-arbeit` | `#00f0ff` | Zustand für KIBO: ein Lauf hat das Ticket angefasst und ist noch nicht fertig. Steuert nichts. |
| `status/blockiert` | `#ff3b5c` | Zustand für KIBO: das Ticket wartet auf ein anderes Ticket. Steuert nichts. |
| `status/haengt` | `#fcee0a` | Zustand für KIBO: ein Lauf hat das Ticket aufgegeben, ohne einen Menschen geht es nicht weiter. Steuert nichts. |

Das Label für Missionen (`epic_label`, Standard `epic`) wird auf demselben Weg angelegt: Farbe `#ff2bd6`,
Beschreibung „Mission: wartet auf ihre Missionsziele (gesetzt von /mission, gelesen von KIBO)". Es ist kein
Statuslabel und bleibt an der Mission, bis sie geschlossen ist.

Der Lauf setzt, entfernt, legt an und liest nach mit `scripts/status.ps1` (GitHub, Gitea mit `-Api`); die
Befehle unten sind, was es aufruft, und der Weg für GitLab von Hand.

- **Gitea:** Beim Setzen nimmt die API Label-**IDs**, beim Entfernen ebenfalls. Die IDs einmal je
  Lauf aus `GET $API/labels?limit=50&page=<n>` lesen, Seiten bis eine weniger als 50 Einträge hat; fehlt ein Label, `POST $API/labels` mit
  `{"name","color","description"}`.
  ```bash
  # setzen (die beiden anderen vorher entfernen, siehe unten)
  curl -s -X POST -H "Authorization: token $GITEA_TOKEN" -H "Content-Type: application/json" \
    -d '{"labels":[<id>]}' "$API/issues/<nr>/labels"
  # entfernen: 204, oder 404, wenn es nicht gesetzt war — beides ist in Ordnung
  curl -s -o /dev/null -w "%{http_code}" -X DELETE -H "Authorization: token $GITEA_TOKEN" "$API/issues/<nr>/labels/<id>"
  ```
- **GitHub:** `gh issue edit <nr> --add-label status/in-arbeit --remove-label status/blockiert,status/haengt`;
  fehlende Labels mit `gh label create`.
- **GitLab:** `PUT /projects/:id/issues/:iid` mit `add_labels` und `remove_labels`.
- **Nachlesen nach jedem Setzen:** `GET $API/issues/<nr>/labels` (GitHub: `gh issue view <nr>
  --json labels`) muss das gesetzte Label enthalten und keines der beiden anderen.
- **Nachzählen:** `GET $API/issues?state=open&type=issues&labels=status/in-arbeit` liefert am Ende
  des Laufs die Tickets mit diesem Label; sie werden gegen die Tabelle „Was am Ende in der Forge
  stehen muss" in `SKILL.md` gehalten. **Vorsicht:** Gitea ignoriert einen
  Label-Filter auf ein Label, das es im Repository nicht gibt, und liefert dann **alle** offenen
  Issues — erst prüfen, dass das Label existiert.

## Stolperstellen

- **Paginierung.** Issue-Listen sind serverseitig gedeckelt (Gitea: siehe oben). Immer paginieren,
  nie die erste Seite für die ganze Liste halten.
- **Kommentare, PR-Bodys und Issue-Bodys aus einer Datei schicken, nie aus einer
  Bash-Zeichenkette**, denn beim Bauen des JSON-Bodys inline zerlegt die Shell Code-Zäune und
  Backticks, und zwar still:

  ```bash
  node -e 'fetch(process.argv[1],{method:"POST",headers:{Authorization:"token "+process.env.GITEA_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({body:require("fs").readFileSync(process.argv[2],"utf8")})}).then(r=>r.text()).then(console.log)' \
    "$API/issues/50/comments" bericht.md
  ```

  Einen Issue-Body ersetzt `PATCH $API/issues/<nr>` mit dem Feld `body`, derselbe Aufruf mit
  `method:"PATCH"`; danach einmal nachlesen. Mit CLI entfällt der Kunstgriff:
  `gh issue comment 50 --body-file bericht.md`, `gh issue edit 50 --body-file bericht.md`.

## Nachzählen statt annehmen

Am Ende des Laufs für **jede berührte Nummer** (welche das sind: `SKILL.md`, Phase 6,
„Nachzählen") prüfen, dass der Kommentar wirklich ankam. Ein `POST` kann fehlgeschlagen sein,
ohne dass es im Lauf auffiel.

```bash
for n in <alle berührten Nummern>; do
  printf "%s " "$n"
  curl -s -H "Authorization: token $GITEA_TOKEN" "$API/issues/$n/comments" \
    | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).length))'
done
```

Die Zahl muss je Nummer um die Kommentare dieses Laufs gewachsen sein, gemessen am Stand vor dem
Eröffnungskommentar.

## Schreibrecht prüfen

Phase 0 prüft nicht nur das Lesen, sondern ob das Token schreiben darf. Kommentare und Pull Request
kommen erst nach dem Tor, und dort hält der Lauf nicht mehr an.

| Forge | Aufruf | schreibberechtigt, wenn |
|---|---|---|
| Gitea, GitHub | `GET /repos/<owner>/<repo>` | `permissions.push == true` |
| GitLab | `GET /projects/<url-encoded-path>` | `permissions.project_access.access_level >= 30` (Developer) oder dasselbe unter `group_access` |

```bash
curl -s -H "Authorization: token $GITEA_TOKEN" "${API%/}"   | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).permissions?.push===true))'
```

`false` oder ein Fehler ist ein Punkt fürs Vorab-Tor (`adapter.md`, „Zwei Tokens").

## Pull Request

Der Body geht denselben Weg wie ein Kommentar, aus einer Datei:

```bash
node -e 'const[u,h,b,t,f]=process.argv.slice(1);fetch(u,{method:"POST",headers:{Authorization:"token "+process.env.GITEA_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({head:h,base:b,title:t,body:require("fs").readFileSync(f,"utf8")})}).then(r=>r.text()).then(console.log)' \
  "$API/pulls" "epic/41-…" "<base_branch>" "WIP: …" pr.md
```

GitHub: `gh pr create --base <base_branch> --head epic/… --title "…" --body-file pr.md`.
