# デプロイ手順（Proxmox VE の OCI イメージ由来 LXC）

3 Bot（skyhigh / skylog / jiho）を、Proxmox VE 9.3 の **OCI イメージから作る CT（LXC）1 台**の
常駐スケジューラで動かす手順。CT は unprivileged・linux/amd64。ほかのサービスとの名前解決には頼らない。

---

## 1. イメージ

| 項目 | 値 |
| --- | --- |
| イメージ名 | `ghcr.io/shinoharata/bsky-bots` |
| タグ | `<commit の SHA（40 桁）>` と `latest`。**本番は SHA を使う**（`latest` は戻し先が分からなくなる） |
| プラットフォーム | `linux/amd64` |
| ビルド | GitHub Actions（`.github/workflows/image.yml`）。main への push ごと。PR ではビルドと動作確認（`docker/smoke.sh`）だけ |
| 公開 | GHCR のパッケージは public にする（認証なしで取得する） |

typecheck・lint・test は Dockerfile の build 段で通す（落ちたら push されない）。
`deploy/install.test.ts`（systemd 版のテスト）はイメージに入らないので、ローカルの `npm test` でだけ実行する。

---

## 2. 構成

```
CT（unprivileged）
└─ tini（PID 1、root）→ node dist/scheduler/main.js（uid 1000）
   ├─ スケジューラ: cron を Asia/Tokyo で読み、各回 `node dist/main.js <bot> [--live]` を子として起動
   ├─ HTTP: HOST:PORT（既定 0.0.0.0:8080）で GET /healthz だけ
   └─ /data: scheduler-state.json（30 秒ごとに atomic write）
```

| job | cron（JST） | ゆらぎ | timeout | 失敗の Discord 通知 |
| --- | --- | --- | --- | --- |
| skyhigh | `45 8 * * *` | なし | 1800 秒 | する |
| skylog | `20 0 * * *` | なし | 3600 秒 | する |
| jiho | `27,57 * * * *` | 0〜360 秒 | 600 秒 | しない |

- 同じジョブは前回が終わるまで起動しない（`skipped reason=overlap`）。過ぎた枠は後から実行しない。
- timeout になったら子に SIGTERM、10 秒後に SIGKILL。結果は失敗扱い。
- 外への接続: 3 章の接続先、フォロワー各自の PDS（DID ドキュメントに書かれたホスト）、Discord。すべて HTTPS で出ていくだけ。

---

## 3. 環境変数

設定はすべて環境変数で渡す。説明は [.env.example](.env.example) にもある。
**秘密の値をリポジトリ・ログ・チャットに書かない。**

### 動作・認証

| 名前 | 既定 | 秘密 | 意味 |
| --- | --- | --- | --- |
| `BOT_MODE` | `dry-run` | | `dry-run` / `live`。live のときだけ投稿する。それ以外の値は起動しない |
| `BOT_JOBS` | 空 | | 有効にするジョブ（`skyhigh,skylog,jiho` のカンマ区切り）。空なら待機 |
| `SKYHIGH_IDENTIFIER` / `SKYLOG_IDENTIFIER` / `JIHO_IDENTIFIER` | なし | | ハンドル。live では有効なジョブの分が必須 |
| `SKYHIGH_APP_PASSWORD` / `SKYLOG_APP_PASSWORD` / `JIHO_APP_PASSWORD` | なし | **はい** | App Password。live では有効なジョブの分が必須 |
| `DISCORD_WEBHOOK_URL` | なし | **はい** | 任意。skyhigh / skylog の失敗通知先。未設定なら起動時に WARN |
| `NOTIFY_IN_DRY_RUN` | `false` | | `true` なら dry-run でも Discord に送る |

### 任意（通常は入れない）

| 名前 | 既定 | 意味 |
| --- | --- | --- |
| `HOST` / `PORT` | `0.0.0.0` / `8080` | `/healthz` の待ち受け |
| `STATE_DIR` | `/data` | 状態ファイルの置き場所 |
| `RUN_UID` / `RUN_GID` | `1000` / `1000` | root で起動したときに落とす先。1 以上の整数 |
| `BSKY_SERVICE_URL` | `https://bsky.social` | 投稿・ログイン先 |
| `BSKY_APPVIEW_URL` | `https://public.api.bsky.app` | 読み取り専用の AppView |
| `PLC_DIRECTORY_URL` | `https://plc.directory` | DID の解決 |
| `LOG_FORMAT` | `text` | `text` / `json` |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn`。スケジューラ自身の行にだけ効く |
| `SERVICE_NAME` / `APP_ENV` | `bsky-bots` / `production` | ログと Discord に出すラベル。live の判定には使わない |
| `TZ` | `Asia/Tokyo` | 使っていない（cron は常に Asia/Tokyo） |
| `JOB_CRON_<BOT>` / `JOB_JITTER_<BOT>` / `JOB_TIMEOUT_<BOT>` | なし | dry-run の試験用の上書き。**live で 1 つでもあると起動しない** |

伏字: `*_APP_PASSWORD` と `DISCORD_WEBHOOK_URL` の値、JWT 形式の文字列は、すべてのログの行と Discord 本文で `<redacted>` になる。

---

## 4. /data と DB

| パス | 中身 | 消えたら |
| --- | --- | --- |
| `/data/scheduler-state.json` | 最終更新時刻・モード・各ジョブの次回と前回の結果・ログイン確認の結果（認証情報は短いハッシュだけ） | 次の書き込み（30 秒以内）で戻る |
| `/data/scheduler-state.json.<pid>.tmp` | 書き込み途中の一時ファイル | 問題なし |

- **引き継ぐデータは無い。** 旧環境の `/data` は移さず、空で始める。mount point を付けなくても動く。
- 新しい mount point は CT 内の root 所有で作られる。entrypoint が root で起動し、`/data` の所有者を `RUN_UID:RUN_GID` に直してから、
  その uid に落として node を実行する。手で直す必要は無い。
- ホストのディレクトリを bind mount して CT から所有者を変えられないときは、ホスト側で
  `RUN_UID` に当たる uid（既定の対応なら 101000）が書けるようにする。書けなければ理由をログに出して終了する。
- root 以外の uid で起動した場合は所有者を変えず、書けることだけ確かめて動く。

**DB は無い。マイグレーションも無い。**

---

## 5. 待ち受けとヘルスチェック

待ち受けは `HOST:PORT`（既定 `0.0.0.0:8080`）の `GET /healthz` だけ。認証が無いので、LAN の外には公開しない。

```bash
curl -s http://<CT の IP>:8080/healthz
# {"status":"ok","mode":"live","updatedAt":"...","jobs":[{"name":"jiho","next":"...","running":false,"lastExit":0,"lastRunAt":"...","login":"ok"}]}
```

- 状態ファイルが 90 秒以内に書かれていれば `200`、そうでなければ `503`。
- **ジョブの失敗やログインの失敗では 503 にならない。** `jobs[].lastExit`（0 以外）と `jobs[].login`（`ok` 以外）を見る。
- CT の中から: `pct exec <vmid> -- node /app/dist/scheduler/healthcheck.js`（exit 0 = healthy）
- Proxmox は Dockerfile の `HEALTHCHECK` を実行しない。監視は `/healthz` を外から叩く。

---

## 6. ログ

ログは標準出力・標準エラーまで（ファイルに書かない）。`pct console <vmid>` で読む。Loki / Prometheus は未接続。

### text（既定。`LOG_FORMAT=text`）

- Bot（子）の行は**そのまま**流す（伏字だけ適用）。Bot の stdout（dry-run の投稿 JSON）は stdout、stderr は stderr。
- スケジューラ自身の行は stderr に `[scheduler] <msg> key=value ...`。null は `none`、経過時間は `12.3s`。

```
[scheduler] start mode=dry-run jobs=skyhigh,skylog,jiho service=bsky-bots env=production
[scheduler] MODE=LIVE jobs=jiho                         ← live のときの起動行（start の代わり）
[scheduler] run job=jiho run_id=jiho-2026-11-24T07:16:00.028Z
[scheduler] done job=jiho run_id=jiho-2026-11-24T07:16:00.028Z exit=0 signal=none timeout=false elapsed=0.5s
[scheduler] skipped job=skyhigh reason=overlap
[scheduler] would notify job=skyhigh run_id=...         ← dry-run で通知の代わりに出る
[scheduler] warn: ... / [scheduler] error: ... / [scheduler] spawn failed: ...
[scheduler] stopping signal=SIGTERM running=none
[scheduler] stopped
[skyhigh] summary: status=ok processed=5 fetch_failed=0 post_failed=0 fallback=0 elapsed=4.0s
```

### json（`LOG_FORMAT=json`）

**すべての行を stdout に** 1 行 1 JSON で出す。

```json
{"ts":"2026-11-24T07:16:00.028Z","level":"info","service":"bsky-bots","env":"production","job":"jiho","run_id":"jiho-2026-11-24T07:16:00.028Z","stream":"scheduler","msg":"run"}
{"ts":"2026-11-24T07:16:00.492Z","level":"info","service":"bsky-bots","env":"production","job":"jiho","run_id":"jiho-2026-11-24T07:16:00.028Z","stream":"stdout","msg":"{\"seq\":1,\"kind\":\"post\",...}"}
```

- `stream`: 子の行は元の出力先（`stdout` / `stderr`）、スケジューラ自身の行は `scheduler`。
- `job` / `run_id`: 子の行には常に入る。スケジューラ自身の行は持つときだけ（`start` や `stopping` には無い）。
- `level`: 子の行は `info`。` summary: status=` の status が ok 以外なら `warn`、`[<bot>] failed:` を含めば `error`。
  スケジューラ自身の行は `warn:` / `error:` / `spawn failed:` などで決まり、msg からは `warn: ` などの接頭辞を外す。
- 子の stdout（dry-run の投稿 JSON）は `msg` に**文字列のまま**入る（パースしない）。
- `LOG_LEVEL` はスケジューラ自身の行にだけ効く。Bot の出力は落とさない（例外: `debug` のときだけ skyhigh が投稿 0 件のハンドル一覧を 1 行出す。既定では人数だけ）。起動行（`start` / `MODE=LIVE`）は `LOG_LEVEL` に関わらず出る。

### 起動時のログイン確認

起動するたびに（ready になった後、裏で）有効な各ジョブの `<BOT>_IDENTIFIER` と `<BOT>_APP_PASSWORD` で
bsky.social に 1 回だけ login し、通ったらすぐ logout する。投稿はしない。dry-run でも認証情報が入っていれば行う。
App Password の入れ間違い・失効を、最初の投稿の時刻を待たずに見つけるため。ジョブは 1 つずつ順に確かめ、1 回の login は 15 秒で打ち切る。

```
[scheduler] login check job=jiho result=ok
[scheduler] login check job=skyhigh result=failed reason=Invalid identifier or password
[scheduler] login check job=skylog result=unset reason=SKYLOG_IDENTIFIER, SKYLOG_APP_PASSWORD is not set
[scheduler] login check job=jiho result=skipped previous=ok checked_at=2026-11-24T07:10:00.000Z
```

```json
{"ts":"2026-11-24T07:16:00.512Z","level":"info","service":"bsky-bots","env":"production","job":"jiho","stream":"scheduler","msg":"login check result=ok"}
{"ts":"2026-11-24T07:16:01.034Z","level":"error","service":"bsky-bots","env":"production","job":"skyhigh","stream":"scheduler","msg":"login check result=failed reason=Invalid identifier or password"}
```

| result | level | 意味 |
| --- | --- | --- |
| `ok` | info | login できた |
| `failed` | error | login できなかった（`reason` に理由。秘密の値は伏字）。skyhigh / skylog は失敗通知と同じ条件で Discord にも送る（live、または dry-run で `NOTIFY_IN_DRY_RUN=true`） |
| `unset` | warn | `<BOT>_IDENTIFIER` か `<BOT>_APP_PASSWORD` が無い・空（dry-run のときだけ起こる。live は起動しない） |
| `skipped` | info | 同じ認証情報で 10 分以内に確かめ済み。試さず前回の結果（`previous`、`checked_at`）を引き継ぐ。通知もしない |

- **失敗してもスケジューラは落とさず、healthy のまま。** PID 1 が終わると CT ごと止まり、ほかの Bot も止まるため。気づくのはログと Discord で。
- 再起動が続いても、同じ認証情報なら 10 分以内は試し直さない。認証情報を直したら（値が変わるので）CT の再起動で
  すぐ確かめ直される。
- 状態ファイル（`/data/scheduler-state.json`）の各ジョブに `login: {result, at, fp, reason?}` が残る（確かめる前は `pending`）。
  `fp` は認証情報の短いハッシュ（sha256 の先頭 16 桁）で、値そのものではない。ログには出さない。
- login の回数は、起動 1 回につき 1 Bot 1 回増えるだけ（10 分以内の再起動なら増えない）。
- 起動時の行がログから流れても分かるよう、各回の `done` の行の末尾に `login=<result>` を付ける
  （`ok` / `failed` / `unset` / 確かめる前は `pending`。`skipped` のときは引き継いだ前回の結果）。
  例: `[scheduler] done job=jiho run_id=... exit=0 signal=none timeout=false elapsed=0.4s login=ok`

### よく見るもの

```bash
# text。Docker で動かしたときの例。CT では pct console <vmid> の出力で同じ行を探す
docker logs <container> 2>&1 | grep -E '^\[scheduler\] (start|MODE=LIVE)'   # どのモード・ジョブで起動したか
docker logs <container> 2>&1 | grep ' summary: status='                    # Bot ごとの結果
docker logs <container> 2>&1 | grep '^skip '                               # 取得をスキップしたユーザー
docker logs <container> 2>&1 | grep -E '^\[scheduler\] done .*exit=[^0]'   # 失敗した回
```

LogQL の例（Loki を接続した後。ラベル `{app="bsky-bots"}` は接続のしかたで変わる）:

```logql
# live で起動した記録（監査）
{app="bsky-bots"} |= "MODE=LIVE"
# summary 行（json）
{app="bsky-bots"} | json | msg=~".* summary: status=.*"
# 失敗・警告（json）
{app="bsky-bots"} | json | level=~"warn|error"
# ジョブごとの終了（json）
{app="bsky-bots"} | json | stream="scheduler" and job="skyhigh" and msg=~"done .*"
# 起動時のログイン確認で通らなかった Bot（json）
{app="bsky-bots"} | json | stream="scheduler" and msg=~"login check result=(failed|unset).*"
```

### 不在アラート（Grafana。作るのは基盤側）

「来るはずの行が来ない」を拾う。例: skyhigh の summary が 26 時間出なければ通知する。

```logql
absent_over_time({app="bsky-bots"} |= "[skyhigh] summary: status=ok" [26h])
absent_over_time({app="bsky-bots"} |= "[skylog] summary: status=ok" [26h])
# jiho は summary を出さないので、終了行で見る（30 分ごと。2 時間を目安に）
absent_over_time({app="bsky-bots"} | json | job="jiho" and stream="scheduler" and msg=~"done exit=0 .*" [2h])
```

CT が止まっているときはログ自体が止まるので、これで同時に拾える。

---

## 7. CT の作り方

1. OCI registry から `ghcr.io/shinoharata/bsky-bots:<SHA>` を取得する
2. そのテンプレートから CT を作る（unprivileged。IPv4 は DHCP か静的 IP を明示する。メモリは 512MB を目安に。実測はしていない）
3. （任意）mount point を `/data` に付ける
4. **作成後に**、`/etc/pve/lxc/<vmid>.conf` に 3 章の値を 1 行ずつ足す（作成時の `--env` はイメージの Env で置き換わる）

   ```
   lxc.environment.runtime: BOT_MODE=dry-run
   lxc.environment.runtime: BOT_JOBS=skyhigh,skylog,jiho
   ```

   秘密もこのファイルに平文で入る。ファイルの中身や `pct config` の出力を貼り付けない。
5. ホストの起動時に上げるなら `pct set <vmid> --onboot 1`

**設定の誤り（`BOT_MODE` の綴り、live での認証情報の不足など）があると、プロセスが終わり CT ごと止まる。** 理由はログの `[scheduler] error:` の行に出る。

### 止め方

SIGTERM を受けると新しい起動を止め、**実行中の子が終わるまで待つ**（skylog は最長 3600 秒）。途中で強制終了すると投稿が途中で切れる。

```bash
curl -s http://<CT の IP>:8080/healthz      # running がすべて false であることを確かめる
pct shutdown <vmid> --timeout 3600
```

止める・再起動する・更新するのを避ける時間帯（JST）: **00:15〜01:20**（skylog）、**08:40〜09:15**（skyhigh）。
jiho は :27 / :57 から 0〜6 分後に起動し、数秒で終わる。

---

## 8. 旧環境からの切り替え

**必ず旧環境を止めてから、新環境を live にする。** 両方が live の時間があると二重に投稿する。
旧環境は、これまで本番だったコンテナ（同じスケジューラ）。それより前の systemd の timer（[docs/deploy.md](docs/deploy.md)）も止まっていること。

1. 新しい CT を `BOT_MODE=dry-run`・`BOT_JOBS=skyhigh,skylog,jiho` で起動する。認証情報も入れておく。
   投稿はしない（起動時にログインの確認だけ行う）ので、旧環境が動いたままでよい
2. 確かめる: `/healthz` が 200、`mode` が `dry-run`、3 ジョブの `login` が `ok`。
   :27 / :57 の枠の後に jiho の `lastExit` が 0
3. 上の避ける時間帯と、毎時 :25〜:35 / :55〜:05 を外して、旧環境を止める。ログに `[scheduler] stopped` が出て、
   コンテナが残っていないことを確かめる。自動で起き上がらないようにしておく
4. 旧環境の systemd の timer が無効なことを確かめる: `systemctl list-timers 'bsky-*'` に何も出ない
5. CT の `BOT_MODE` を `live` に変え、CT を再起動する。`JOB_CRON_*` などの上書きは消しておく
6. ログの `[scheduler] MODE=LIVE jobs=skyhigh,skylog,jiho` と、`/healthz` の `mode` が `live` なことを確かめる
7. 次の :27 / :57 から 6 分以内に、jiho の投稿が **1 件だけ**出ることを確かめる。翌 00:20 の skylog、08:45 の skyhigh も見る

止めている間に過ぎた枠は、後から実行されない。

### 戻すとき

1. CT を止める（`pct shutdown`）。`stopped` を確かめ、`--onboot 0` にする
2. 旧環境を起動する

順番を逆にしない。

### 更新するとき

新しい SHA のイメージで CT を作り直し、同じ環境変数を入れる。**古い CT を止めてから**新しい CT を live にする（上と同じ順番）。
戻すときは、前の SHA で同じことをする。

---

## 9. ローカルで試す（Docker がある機械で。dry-run のまま）

```bash
docker build -t bsky-bots .
docker/smoke.sh bsky-bots      # root 所有の /data、非 root の uid、/healthz、SIGTERM を確かめる（CI と同じ）
```

---

## 10. 未解決の課題

- Loki / Prometheus の接続先（決まるまでログは標準出力まで）
- プロセスが終わって CT が止まったときに、自動で起動し直す仕組み（`/healthz` の外からの監視で気づく）
- zod の脆弱性（#33）
