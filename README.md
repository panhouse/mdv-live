# MDV - Markdown Viewer with Marp Support

ファイルツリー + ライブプレビュー + Marp完全対応のMarkdownビューア

[![npm version](https://badge.fury.io/js/mdv-live.svg)](https://www.npmjs.com/package/mdv-live)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## Claude Code（や Codex）に頼むだけ

コマンドを覚える必要はありません。mdv を入れて、AI エージェントに「見せて」「PDF にして」と頼むだけです。スタイルを決める・サーバーを起動する・画面に表示するのはエージェントが行います。

### 1. 前提

Node.js 22.12 以上と npm です（`node -v` で確認できます。PDF 生成に使うパッケージが 22.12 以上を必要とします）。mdv のインストールは、次の一言を貼った AI が行います。

**Windows でも使えます**（Windows 11 で、インストール・表示・PDF 出力・スライドの PDF 出力を確認しています）。知っておくことは1つです。

- PDF は、デスクトップ画面にサインインして操作しているときに作成できます。SSH 接続のセッションやバックグラウンドサービスからは、PDF 生成用のブラウザを起動できず失敗します。

### 2. Claude Code に一言貼る（最初の1回だけ）

次の一言を Claude Code に貼ると、AI が mdv をインストールし、mdv のスキル（短い SKILL.md）を作ります（OS を問わず、AI がファイルを書きます）。スキルは使うたびに `mdv --help` から、インストールされているバージョンの手順書（同梱の [`docs/agent.md`](docs/agent.md)）の場所を調べて読むので、mdv を更新しても、常にそのバージョンに合った手順が読まれます。

````text
mdv（Markdown を見せる・PDF にする道具）を使えるようにして。

1. `npm install -g mdv-live@latest` で mdv を入れる（入っていても最新にする）。
2. `~/.claude/skills/mdv/SKILL.md` を、下の「SKILL.md の内容」で作る。既にそのファイルが在る時は、中を読んでこう扱う：
   - 「AI agents: read this guide first」を含む入口の行が既に在る → 何もしない。
   - 見出し「# mdv を AI エージェント（Claude Code）から使う」が在る（mdv 0.7.0 以前の README の手順で置いた手順書の丸写し）→ 同じフォルダの `SKILL.md.bak` に退避してから、下の内容で置き換える（`SKILL.md.bak` が既に在れば上書きせず、`SKILL.md.bak.1`・`.bak.2` と空いている名前を使う）。
   - そのどちらでもなく、自分で足した決まりが在る → その決まりは残し、前文（`---` で囲んだ所）の直後に、下の本文の2行を足す（前文が無ければ下の前文も足す）。
3. 何をしたか（新しく作った／何もしなかった／置き換えた／2行を足した）を1行で返す。

SKILL.md の内容：

```markdown
---
name: mdv
description: Markdown を相手に見せる（mdv show）・PDF にする（mdv pdf）・スタイルを決める（mdv style）。「md を見せて」「PDF にして」「提案書の体裁で」「この節だけ出して」で起動。
---

mdv を使う前に毎回 `mdv --help` を打ち、出力の「AI agents: read this guide first →」の後ろから行末までを手順書のパス（空白を含むことがある）として Read し、その手順に従う（その行が化けている時は、次の行の「Same guide, ASCII-only line:」の後ろから行末までを使う）。
`mdv` が無い、または `mdv --help` にその行が無い（版が古い）時は `npm install -g mdv-live@latest` で入れ直す。
```
````

- mdv 0.7.0 以前の README の手順でスキルを作成した方も、同じ一言を貼れば済みます（mdv を最新にし、古いコピーを退避して置き換えます）。
- スキルを作成・変更した後は、新しい会話で頼んでください（その会話で以前に読んだスキルの内容が残っていることがあります）。

**Codex の場合**：同じ一言の `~/.claude/skills/mdv/SKILL.md` を `~/.agents/skills/mdv/SKILL.md`（Codex のユーザースキルの保存先。[Codex の skills](https://developers.openai.com/codex/skills/)）に替えて貼ります。`AGENTS.md` に追記する場合は、本文の2行の前に「Markdown を相手に見せる・PDF にする・見た目を整える時は mdv を使う。」の1文も追記します。Codex のサンドボックス内ではサーバーを起動できないことがあります（`SERVER_START_DENIED`）。そのときの手順は [`docs/agent.md`](docs/agent.md) にあります。

### 3. 頼む

ふだんの言葉で頼めば、エージェントがスタイルを決めて、見せる画面（文書だけを大きく表示する画面）に表示します。

- 「この提案書をおしゃれにして相手に見せて」
- 「この md の『第3回』の節だけ、別のウィンドウで出して」
- 「この契約書を PDF にして」
- 「このフォルダの議事録は全部、見せる時と PDF の見た目を議事録のスタイルにそろえて」

フォルダごとにスタイルをそろえられます（対象範囲は `~/projects/<プロジェクト>` の中または git リポジトリの中、それ以外は該当フォルダ自身です。ホームフォルダとそれより上には設定を書き込みません）。

画面に表示した後に md を変更すると、画面も自動で追従します。

mdv のコマンドは md を書き換えません（保存したスタイルはプロジェクトの `.mdv/state.json`・`mdv.config.json` に書きます）。md の内容を変更するのは、頼まれたときのエージェントです。見た目を変えるために md のフロントマター（`css:`）を変更する必要があるときは、エージェントが何を変えるかを先に伝えます。

## Features

- 📁 左側にフォルダツリー表示（遅延読み込み対応）
- 📄 Markdownをリアルタイムレンダリング
- 🎬 **Marp完全対応**（公式テーマ・ディレクティブ・数式）
- 🎤 **Presenter View**（スピーカーノート別ウィンドウ・自動保存・タイマー） — `P` キーで起動
- 🪟 **PowerPoint 風 Split Layout** — 上にスライド / 下にスピーカーノート、間にドラッグハンドルでサイズ変更（0.5.16+）
- 📝 **Inline Speaker Notes Editor** — メイン画面で直接ノート編集 → 800ms デバウンスで自動保存（0.5.16+）
- 🔄 ファイル更新時に自動リロード（WebSocket）
- 🎨 シンタックスハイライト（highlight.js）
- 📊 Mermaid図のレンダリング
- 🌙 ダーク/ライトテーマ切り替え
- ✏️ **インラインエディタ + 自動保存** — `Cmd+E` で編集モード、入力 → 1500ms で自動保存（0.5.17+）
- ✅ タスクリスト（チェックボックス）対応
- 📥 PDF出力（Cmd+P / `mdv pdf`）
- 🖥️ **見せる画面** — スタイルを適用した文書だけを大きく表示する画面と、見出しの節・コードブロックだけの別ウィンドウ（エージェントが `mdv show` で表示）
- 🎛️ PDF用CSS・PDF options指定（CLI・`mdv.config.json`）
- 🎬 動画/音声ストリーミング再生（Range Request対応・非対応コーデックは案内+ダウンロードにフォールバック）
- 📊 **Office 雰囲気プレビュー** — `.xlsx`/`.pptx`/`.docx` の中身をレイアウト再現なしで素早く確認（0.6.0+）
- 📤 ファイルアップロード（ドラッグ&ドロップ）
- 🔒 セキュリティ強化（パストラバーサル防止 + ETag 楽観ロック + CSRF 防御）

## AIエージェント時代の検収ビュー

MDV はビューアですが、0.6.x 系では「**AIエージェント（Claude Code 等）が
書いた成果物を、人間が確認する画面**」としての使い方を軸に機能を重点強化
しています。指示は引き続き Claude Code 側に直接出す前提（レビューコメント
や通知機能は持ちません）で、「何が変わったか」を素早く把握し「見た/OK」を
記録することに絞っています。

**校閲（Review）ボタン1つで全部ON/OFF**（0.6.12）— ツールバーの「Review」
ボタンが、未読●・変更ハイライト・削除の取り消し線・「次の変更 N」/「✓ 確認」
まで、レビュー関連の表示をまとめて出し入れします。デフォルトはOFF（普段は素の
プレビュー）。Wordの校閲タブと同じ考え方で、裏側の追跡（既読の記録など）
は表示ON/OFFに関係なく常に動き続けるので、ONにした瞬間から正しい状態が
見えます。「次の変更 N」「✓ 確認」は Review ボタンの右に常に並び、
対象がないタブではグレーアウトします（0.6.14 — ボタンの出没でツールバーが
ガタつかない）。

- 🔍 **⌘K / Ctrl+K 全文検索**（0.6.1〜） — フォルダ横断で markdown/コード/
  テキストをリテラル検索。ファイル別グルーピング、Enter で該当ファイルを
  開いて該当行へスクロール+フラッシュ表示。
- 📊 **Excel/Office プレビューの実務対応**（0.6.2〜） — 日付書式・数式セル・
  %・桁区切りを正しく表示（詳細は後述の「Office 雰囲気プレビュー」）。
- 🟡 **変更ハイライト**（0.6.3〜） — 前回確認時からの差分を検出し、追加・
  変更行は黄でブロックハイライト、削除行は該当箇所にWordの取り消し線の
  ように削除内容そのものをインライン表示、`⌥↑↓` で変更箇所へジャンプ。
  ツールバーの「次の変更 N」（クリックで次の変更へジャンプ）と「✓ 確認」は
  Review ボタンの右に常に並び、対象がないタブではグレーアウト（0.6.14）。
  ハイライト/取り消し線は Review ボタンが ON の間だけ表示。
- ✅ **未読● ツリーバッジ**（0.6.5〜） — 外部で変更/新規作成されたファイルに
  未読●。フォルダ行に未読数バッジ、サイドバーヘッダに合計チップ、チップ
  クリック / `⌥⇧↓` で「次の未読へ」ジャンプ（0.6.8 で確認済みの緑✓表示は
  廃止 — 未読は●の有無だけで判断します。0.6.12 — こちらもReviewボタンが
  ONのときだけ表示）。

「前回確認した内容」の基準はブラウザの localStorage に保存され（サーバーや
リポジトリには何も書き込みません）、配信ルート（プロジェクト）ごとに
分離されます。

## コマンド（自分で打つ時）

ふだんはエージェントが実行します。エージェント向けの手順・JSON の読み方・失敗コードの一覧は [`docs/agent.md`](docs/agent.md) が正本です（`mdv --help` がその場所を表示します）。ここは手動で実行するときの早見表です。

```bash
npm install -g mdv-live@latest   # 入れる・最新にする（npx mdv-live でも起動できる）

# ビューア（ファイルツリー＋ライブプレビュー）
mdv                          # カレントディレクトリ
mdv ./docs                   # 指定のフォルダ
mdv README.md                # そのファイルを開く
mdv -p 9000 --no-browser     # ポート指定（既定 8642）・ブラウザを開かない
mdv -l                       # 動いているサーバーの一覧
mdv -k 12345                 # PID 12345（mdv -l で見た番号）のサーバーを止める（-k -a で全部）
mdv -v                       # 版

# スタイル（画面と PDF が同じ物を使う）
mdv styles                                       # 選べるスタイル（入れた直後は default＝標準 だけ）
mdv styles new proposal --from default --label 提案書   # スタイルを写して作る（default からはサンプルの中身が入る。その CSS を直して使う）
mdv style 04_提案/提案.md                         # このファイルに今効くスタイルと理由
mdv style 04_提案/提案.md 提案書                   # このファイルのスタイルを決める
mdv style 04_提案 提案書                           # このフォルダの md 全部の既定にする

# 見せる・PDF
mdv show 04_提案/提案.md --open                    # 見せる画面に出す
mdv show 04_提案/提案.md --heading 第3回 --popout  # その見出しの節だけ別ウィンドウに（--block でコードブロック1つ）
mdv pdf 04_提案/提案.md                            # 決めたスタイルで PDF（-o で出力先）
```

- 全部のサブコマンドに `-h`（使い方）と `--json`（結果を JSON 1行で返す）があります。
- Windows など `lsof` が無い環境では、`mdv -l` はポート 8642〜8741 のサーバーを探し、`mdv -k` はそのサーバーを止めます。止めるのは自分が起動したと確認できたサーバーだけで、別のユーザーのサーバーと、PID を返さない古いバージョン（0.8.3 以前）のサーバーは止めずに理由を表示します。
- スタイルの名前：インストール直後にあるのは `default`（表示名 `標準`）だけです。ほかは `mdv styles new` で作るか、`~/.mdv/styles`（`$MDV_STYLES_DIR`）に CSS を置きます。表示名（`提案書` など）は同じフォルダの `styles.json` に書きます。
- `mdv style <md> <名前>`・`mdv show/pdf --style <名前>` は、選んだスタイルをプロジェクトフォルダの `.mdv/state.json` に保存します（**md は書き換えません**）。`mdv style <フォルダ> <名前>` はそのフォルダの `mdv.config.json` の `css` に書きます（プロジェクトの中だけ。ホームフォルダとそれより上・`~/projects` そのものには書きません）。`--unset` で外します。
- 優先される順は、md のフロントマターの `css:` → 保存したスタイル（`mdv style <md> <名前>` か `mdv show/pdf --style <名前>`）→ `mdv.config.json`（md のフォルダからプロジェクトのフォルダまで）→ デフォルトです。`--style` を付けてもフロントマターの `css:` が優先されます（JSON の `effective:false`）。プロジェクトの `styles/` に CSS があるのにスタイルを決めていないときは、`mdv pdf` が止まって候補を返します。
- プロジェクトは `~/projects/<プロジェクト>`、それが無ければ git の root、それも無ければ md のフォルダです。CSS・PDF の設定はプロジェクトの中かスタイル用フォルダにあるものだけを使い、シンボリックリンク経由で別のプロジェクトのものを読み書きすることはありません。
- スタイルの CSS は文書の表示領域の中にだけ適用されます（本文の `<style>`・固定配置も、ツールバーやファイルツリーには影響しません）。
- Marp のスライド（フロントマター `marp: true`）には、スライド用のスタイル（`styles.json` で `"slides": true`。`mdv styles new <名前> --from default --slides` で作る）だけが適用されます。画面（Presenter View も）と PDF で、スライド自身のテーマの後ろに追加されます。文書用のスタイルを決めたスライドは Marp のテーマのまま、スライド用のスタイルを決めた通常の md は標準の見た目のままで、JSON の `effective:false`・`styleIgnored` で分かります。サンプルは `src/styles/slides.example.css` にあります。

## PDF Export

Markdown は CLI（`mdv pdf`）か画面の PDF ボタン（`Cmd+P`）で PDF にできます。どちらも上のスタイルの決まりで同じ CSS を使います。

通常の md は、mdv が `marked` で HTML にし、`puppeteer` のブラウザ（Chrome）で印刷して PDF にします。印刷のあいだだけ、md のフォルダのファイルを `127.0.0.1`（この PC の中）だけに見せる小さなサーバーを立て、md のフォルダには何も書きません。Marp のスライドは `@marp-team/marp-cli` で PDF にします。

> **PDF 用のパッケージは optional です** — `@marp-team/marp-cli`（Marp 用）と `marked`・`puppeteer`（通常の md 用）は `optionalDependencies` です。通常の `npm install` でインストールされますが、CI などで `--omit=optional` を指定するとインストールされません。**PDF 機能を使う場合**:
> ```bash
> npm install -g mdv-live  # 通常はこれで十分です（optional もインストールされます）
> # CI などで --omit=optional を指定する場合:
> npm install -g mdv-live --include=optional
> ```
> パッケージがない状態で PDF を作成すると、サーバーは 503 と案内を、CLI は exit 1 と `npm install --include=optional` の案内を返します（`-g` でインストールした mdv の場合は `npm install -g mdv-live --include=optional` で入れ直してください）。

### `mdv convert`（CSS を毎回指定する変換）

PDF の作成は `mdv pdf` に一本化しました（エージェント向けの手順書にも `mdv pdf` だけを載せています）。`mdv convert` は以前からの使い方のために残してあり、保存したスタイルを使わず、渡したものだけで変換します（`mdv.config.json` はカレントディレクトリのものを読みます）。

```bash
mdv convert report.md                                 # 出力は report.pdf
mdv convert report.md --style proposal --json         # スタイルの名前か CSS のパス（--css は別名）
mdv convert -i report.md -o out.pdf -s ./report.css --pdf-options ./report.pdf-options.json
mdv convert --list-styles                             # 使えるスタイルと組になる pdf-options
```

- `--style <名前>` はスタイル用フォルダ（`$MDV_STYLES_DIR` → `~/.mdv/styles`）の `<名前>.css` と、同じフォルダにある PDF の設定ファイルを組で使います。設定は `pdf-options-<名前>.json` → 名前の末尾の `-xxx` を1つずつ外した名前（`report-tight` なら `pdf-options-report.json`）→ `pdf-options.json` の順に探します。`--pdf-options` を明示すればそちらが優先されます。
- `--pdf-options` は Puppeteer の PDF options を書いた JSON ファイルのパスです。CSS と JSON のサンプルはパッケージの `src/styles/report.example.css`・`report.pdf-options.example.json`（`$(npm root -g)/mdv-live/src/styles/`）にあります。
- `--json` は標準出力に1行だけ出力します（成功したとき、標準エラーには何も出しません。失敗したときは進捗表示とエラーが標準エラーに出ます）。`fresh:false` は「今回の実行では PDF が生成されていない（以前の PDF が残っているだけ）」という意味です。
- 未知のオプションを指定するとエラーになります。

## ポート自動増分

ポートが使用中の場合、自動的に次のポート番号を試します。

```
$ mdv -p 8642
ポート 8642 は使用中のため、8643 で起動します
MDV server running at http://localhost:8643

  MDV - Markdown Viewer with Marp support

  Server running at: http://localhost:8643
  Root directory: <cwd>

  Press Ctrl+C to stop
```

## Office 雰囲気プレビュー & 動画フォールバック

- **Office 雰囲気プレビュー**: `.xlsx` / `.pptx` / `.docx`（20MB以下）を開くと、レイアウトそのままの完全再現ではなく「中身の雰囲気」だけを素早く確認できるプレビューを表示します（xlsx = 先頭シートの表、pptx = スライドごとのタイトル+箇条書き、docx = 段落の羅列）。行・列・スライド・段落が多い場合は自動的に先頭のみ表示し、省略した旨を通知します。常にダウンロードリンクを表示するので、正確なレイアウトは元アプリ（Excel/PowerPoint/Word）で確認してください。20MB超のファイルや破損ファイル、旧形式（`.doc`/`.xls`/`.ppt`）は従来通りダウンロードカードのみの表示です。
- **動画フォールバック**: MPEG-4 Part 2 や HEVC など、ブラウザが再生できない形式の動画ファイルを開くと、これまでは真っ黒な再生不可プレイヤーが表示されるだけでしたが、「この動画はブラウザで再生できない形式です」という案内とダウンロードボタンに自動的に切り替わります。QuickTime 等の外部プレイヤーでご覧ください。再生可能な動画（h264 等）の挙動は変わりません。

## Config File (mdv.config.json)

サーブ対象のフォルダ（`mdv convert` の場合はカレントディレクトリ）に
`mdv.config.json` を置くと、毎回 CLI 引数を指定しなくてもデフォルト値を
プロジェクトごとに固定できます。スタイル（`css`・`pdfOptions`）は、画面と
`mdv pdf` が md のフォルダからプロジェクトのフォルダまでで一番近いものを読みます
（`mdv style <フォルダ> <名前>` が `css` を書きます）。

```json
{
  "port": 3000,
  "depth": 5,
  "open": false,
  "css": "./styles/report.css",
  "pdfOptions": "./styles/report.pdf-options.json"
}
```

| キー | 型 | 適用先 |
|---|---|---|
| `port` | number | ビューア（`-p, --port` 相当） |
| `depth` | number | ビューア（`-d, --depth` 相当） |
| `open` | boolean | ビューア（`--no-browser` の逆） |
| `css` | string（スタイルの名前、または `mdv.config.json` からの相対パス） | そのプロジェクトのデフォルトのスタイル（画面・`mdv pdf`）。`mdv convert` の `-s` 相当 |
| `pdfOptions` | string（`mdv.config.json` からの相対パス） | `mdv pdf`・`mdv convert` の `--pdf-options` 相当 |

`css` はプロジェクトのデフォルトです。画面と `mdv pdf` のスタイルは、md のフロントマターの `css:` → 保存したスタイル（`mdv style <md> <名前>` か `mdv show/pdf --style <名前>`）→ `mdv.config.json` → デフォルト、の順に優先されます。

**`port`・`depth`・`open` と `mdv convert` の優先順位: CLI 引数 > `mdv.config.json` > 組み込みデフォルト**。未知のキーは
警告を出して無視されます（エラーにはなりません）。

## macOS Finder Integration

macOSで`.md`ファイルをダブルクリックしてMDVで開けるようにする設定です。

### セットアップスクリプトを使用（推奨）

```bash
# mdvがインストールされていることを確認
which mdv

# セットアップスクリプトを実行
curl -fsSL https://raw.githubusercontent.com/panhouse/mdv-live/main/scripts/setup-macos-app.sh | bash
```

または、リポジトリをクローンしている場合：

```bash
npm run setup-macos
```

### デフォルトアプリに設定

1. Finderで任意の`.md`ファイルを右クリック
2. 「情報を見る」を選択
3. 「このアプリケーションで開く」で「MDV」を選択
4. 「すべてを変更...」をクリック

## Marp Support

`marp: true` フロントマターを含むMarkdownファイルは自動的にMarpスライドとしてレンダリングされます。

```markdown
---
marp: true
theme: default
paginate: true
---

# スライドタイトル

内容...

<!-- スピーカーノート (Presenter View で表示・編集できます) -->

---

# 次のスライド

- 箇条書き
- 数式: $E = mc^2$
```

### サポートされるMarp機能

- **テーマ**: default, gaia, uncover（その上にスライド用のスタイルを足せます。上の「スタイル」の節）
- **ディレクティブ**: paginate, header, footer, backgroundColor, lang, headingDivider, etc.
- **headingDivider**: scalar (`headingDivider: 2`) / inline-array (`[1, 2]`) / block-array 全形式
- **スライド区切り**: `---` / `***` / `___` (CommonMark thematic break 全形式)
- **画像構文**: `![bg]`, `![w:100px]`, `![bg left]`
- **数式**: KaTeX対応（インライン `$...$`、ブロック `$$...$$`）
- **スピーカーノート**: HTML コメント (`<!-- ... -->`) で記述

## Inline Speaker Notes (PowerPoint-style Split Layout)

Marp ファイルを開くとメイン画面が **上下 2 ペイン** に分かれます。上がスライド、下がスピーカーノートエディタ、間に **ドラッグ可能な仕切り**。Presenter View を別ウィンドウで開かなくても、その場でノート編集できます。

### 使い方

- **仕切りをドラッグ**: スライド / ノートの比率を変更
- **仕切りをダブルクリック**: 240px (デフォルト) にリセット
- **完全に閉じる**: 仕切りを画面下まで → ノート 0px (リロードしても復元)
- **ノートをクリックして入力**: 800ms デバウンスで自動保存。マークダウンソースの `<!-- ... -->` コメントが書き換わります
- **保存ステータス**: 編集中… / 保存中… / 保存済み / 失敗 (パネル右上に表示)
- **スライド切替で連動**: ナビ ←/→ または `Space` で active スライドが切り替わるとノートも対応スライドのものに

### Presenter View との関係

別ウィンドウの Presenter View (`P` キー) と **同じノートを共有**します。両方同時に開いて編集することも可能ですが、ETag 楽観ロックで **STALE 検出** されます (片方が STALE になったら、後の編集で上書きせず、ローカルストレージに退避)。

## Presenter View

Marp ファイルを開いた状態で **`P` キー** を押すと、別ウィンドウで Presenter View が起動します。

### 機能

- **3 ペインレイアウト**: 現在のスライド (大) / 次のスライド (小) / スピーカーノート
- **経過タイマー**: 上部に MM:SS 表示、Reset ボタンで 0 にリセット
- **ノート編集 → 自動保存**: ノートパネルをクリックして編集 → 800ms デバウンスで markdown ソースのコメントを書き戻し
- **キーボードナビ**: ← / → でスライド移動、メイン画面と双方向同期
- **レイアウト調整**: ペイン境界をドラッグで自由に変更、ダブルクリックでデフォルト復元 (localStorage 永続化)
- **Multi-note Guard**: 1 スライドに複数のノートコメントがある場合は自動保存を無効化（先頭ノート消失防止）
- **STALE 検出**: 外部エディタによる変更を ETag 楽観ロックで検出、編集中テキストを localStorage に自動退避

### スピーカーノートの書き方

```markdown
# スライドタイトル

スライドの本文

<!-- ここがスピーカーノート。Presenter View で編集すると
     このコメントが書き換わります。 -->
```

複数行のノートも OK:

```markdown
<!--
- ポイント 1: 〜を強調する
- ポイント 2: ここで質問を投げかける
- 想定時間: 2 分
-->
```

### Presenter View ショートカット

| キー | 動作 |
|---|---|
| `← / → / PageUp` | 前のスライド（← / PageUp）・次のスライド（→） |
| `Space / PageDown` | 次のスライド |
| `Home / End` | 最初 / 最後のスライド |

## Editor (Edit モード)

`Cmd+E` で **編集モード** に入ると textarea が開きます。**入力 → 1500ms で自動保存**するので、`Cmd+S` を押し忘れて変更が消える心配はありません。

### 自動保存の挙動

- **入力 → 1500ms debounce → POST `/api/file`** → ステータスバー: `Modified → Saving... → Saved! → Ready`
- **`Cmd+S`** は引き続き使えます。押すと **debounce を待たず即時 flush**
- **View 切替 / タブ切替 / 別ファイル open** 時に **flush + await** — 保存完了するまで遷移しません
- **保存失敗時** (ネットワーク断など) はエディタを閉じず Edit モードに留まります。`Error: ...` が表示されたらリトライしてください
- **Discard-on-close** (✕ で未保存タブを閉じる): 確認ダイアログが出ます。サーバーが既にリクエストを受信した直後の race window では、その時点までの内容がファイルに残る可能性があります（ダイアログに注記あり）

## 別ウィンドウに取り出す

ツールバーの「Pop out」ボタン（0.6.25 までの表記は「別ウィンドウ」）を押すと、今のページを丸ごと見せる画面（中身だけ）で別ウィンドウに開き、元のファイルが変わると追従します。
見出しの節やコードブロック（罫線の図など）だけを別ウィンドウに出すときは、エージェントに頼みます（「この節だけ別のウィンドウで」）。コマンドは `mdv show <file> --heading <見出し> --popout` で、コードブロックを出すときは `--block [n]` を付けます（[`docs/agent.md`](docs/agent.md)）。
開いているファイルが1つのときは、上部のタブバーを表示しません（2つ目を開くと表示されます）。

## Keyboard Shortcuts

> macOS では **Cmd のみ**がショートカット修飾キーです（Ctrl+K 等は OS のテキスト編集キーと衝突するため 0.6.7 で意図的に無効化）。Windows/Linux では **Ctrl のみ**です。

| ショートカット | 機能 |
|---------------|------|
| Cmd/Ctrl + B | サイドバー表示切替 |
| Cmd/Ctrl + E | 編集モード切替 (open: textarea / close: flush + 再 fetch + render) |
| Cmd/Ctrl + S | **保存を即時 flush** (編集モード時。autosave debounce 中なら待たずに POST) |
| Cmd/Ctrl + P | PDF出力 |
| Cmd/Ctrl + W | タブを閉じる |
| Cmd/Ctrl + K | 全文検索パレットを開く |
| ← / → | スライド移動（Marp時） |
| F | フルスクリーン切替（Marp時） |
| N | ナビバー表示切替（Marp時） |
| **P** | **Presenter View 起動（Marp時）** |
| Esc | フルスクリーン解除 |
| F2 | ファイル名変更 |
| Delete | ファイル削除 |
| Option(⌥) + ↑ / ↓ | 変更箇所へジャンプ（Review ON かつ差分がある時のみ有効） |
| Option(⌥) + Shift + ↓ | 次の未読ファイルへジャンプ（Review ON時のみ有効） |

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/file` | GET | ファイル内容取得 (Marp 時は etag/notes/notesMultiplicity も同梱) |
| `/api/file` | POST | ファイル保存 |
| `/api/file` | DELETE | ファイル/フォルダ削除 |
| `/raw/*` | GET | 生ファイル配信（Range Request対応。動画/音声ストリーミング等に使用） |
| `/api/tree` | GET | ファイルツリー取得 |
| `/api/tree/expand` | GET | フォルダ展開（遅延読み込み） |
| `/api/tree/page` | GET | 大きなフォルダの追加ページ取得 |
| `/api/mkdir` | POST | フォルダ作成 |
| `/api/move` | POST | ファイル移動/リネーム |
| `/api/download` | GET | ファイルダウンロード |
| `/api/upload` | POST | ファイルアップロード |
| `/api/search` | GET | 全文検索 (`q` 必須, `limit` 省略可。⌘K / Ctrl+K パレット、0.6.1〜) |
| `/api/diff` | GET | 変更ハイライト用の差分取得 (`path` 必須, `from`=前回確認時のETagハッシュ。0.6.3〜) |
| `/api/pdf/export` | POST | PDF出力 |
| `/api/info` | GET | サーバー情報（`watching`＝ファイル監視の準備ができたか、`pid`＝サーバーのプロセス ID） |
| `/api/show` | POST | 開いている見せる画面・別ウィンドウに文書を出す（`mdv show` が使う） |
| `/api/doc-style` | GET | そのファイルに効くスタイルの CSS（画面が使う） |
| `/api/shutdown` | POST | Web UI の Stop server ボタンからサーバーを停止。`?pid=<n>` を付けると、その PID のサーバーのときだけ停止（違えば `PID_MISMATCH`） |
| `/api/marp/decks/:path` | GET | Marp デッキ情報取得 (etag, notes, notesMultiplicity) |
| `/api/marp/decks/:path/slides/:N/note` | PUT | スピーカーノート更新 (`If-Match` 必須、ETag 楽観ロック) |

`/api/marp/decks/*` は Origin / Sec-Fetch-Site / Content-Type を厳密に検証し、cross-origin / cross-site / non-JSON リクエストは `403 ORIGIN_REJECTED` または `415 UNSUPPORTED_MEDIA_TYPE` で拒否します（CSRF / DNS rebinding 防御）。

## Tech Stack

- **Backend**: Node.js + Express
- **Frontend**: Vanilla JavaScript
- **Markdown**: markdown-it + markdown-it-task-lists
- **Marp**: @marp-team/marp-core
- **WebSocket**: ws
- **File Watching**: chokidar
- **Syntax Highlight**: highlight.js

## Development

```bash
# Clone repository
git clone https://github.com/panhouse/mdv-live.git
cd mdv-live

# Install dependencies
npm install

# Start development server
npm run dev

# Run unit/integration tests (must be all-PASS)
npm test

# Run Playwright E2E smoke suite (must be all-PASS)
npm run test:e2e

# Lint (must be clean)
npm run lint
```

## Project Structure

```
mdv/
├── bin/mdv.js                    # Thin CLI entry point (parses argv, exits)
├── src/
│   ├── cli/                      # CLI subcommand logic (unit-testable)
│   │   ├── registry.js           # Subcommand table + dispatch
│   │   ├── config.js             # mdv.config.json loader
│   │   ├── convert.js            # `mdv convert` / `mdv pdf`
│   │   ├── show.js               # `mdv show`
│   │   ├── style.js              # `mdv style` / `mdv styles`
│   │   ├── resolveTarget.js      # Positional path → { rootDir, initialFile }
│   │   └── serverRegistry.js     # `mdv -l` / `mdv -k`
│   ├── config/
│   │   └── constants.js          # Cross-module constants (port, depth, caps)
│   ├── server.js                 # Express server setup
│   ├── watcher.js                # File watching (chokidar)
│   ├── websocket.js              # WebSocket setup
│   ├── api/
│   │   ├── file.js               # File operations API
│   │   ├── pdf.js                # PDF export API
│   │   ├── tree.js               # File tree API
│   │   ├── upload.js             # Upload API
│   │   ├── marpNote.js           # Marp note autosave routes (orchestration)
│   │   ├── marpNote/
│   │   │   ├── guards.js         # Content-Type / If-Match / note guards
│   │   │   ├── readDeck.js       # Path-safe deck reader (realpath)
│   │   │   ├── handleGet.js      # GET /api/marp/decks/:path
│   │   │   └── handlePut.js      # PUT /api/marp/decks/:path/slides/:N/note
│   │   └── middleware/
│   │       └── originGuard.js    # Origin / Host (CSRF) guard — SSOT
│   ├── rendering/
│   │   ├── index.js              # Rendering entry
│   │   ├── markdown.js           # Markdown rendering
│   │   ├── marp.js               # Marp rendering (delegates to adapter)
│   │   ├── marpitAdapter.js      # Marpit token adapter (SSOT)
│   │   └── marpNoteWriter.js     # Pure-function note splice
│   ├── services/
│   │   └── pdf.js                # PDF generation, shared by API + CLI
│   ├── concurrency/
│   │   └── pathLock.js           # Promise-chain mutex (per-path serialization)
│   ├── utils/
│   │   ├── errors.js             # Error codes / status mapping (SSOT)
│   │   ├── etag.js               # sha256 ETag (SSOT)
│   │   ├── html.js               # HTML escaping (SSOT)
│   │   ├── ignorePatterns.js     # Ignored files/dirs (tree + watcher, SSOT)
│   │   ├── lineMath.js           # BOM / CRLF / line ↔ byte conversion
│   │   ├── atomicWrite.js        # Atomic file write (O_EXCL + EXDEV fallback)
│   │   ├── fileTypes.js          # File type detection
│   │   ├── version.js            # package.json version reader
│   │   └── path.js               # Path security (validatePath / validatePathReal)
│   ├── static/                   # Frontend — zero-build, native ES modules
│   │   ├── index.html
│   │   ├── app.js                # Bootstrap entry (imports + init())
│   │   ├── presenter.html        # Presenter View (3-pane + autosave)
│   │   ├── styles.css
│   │   ├── modules/              # One manager per module (~25 files)
│   │   ├── lib/
│   │   │   ├── apiClient.js      # HTTP client wrapper
│   │   │   ├── presenterChannel.js # BroadcastChannel SSOT
│   │   │   ├── saveQueue.js      # Per-deck save queue + per-slide coalesce
│   │   │   ├── tabRegistry.js    # Tab life-cycle hooks
│   │   │   ├── errorCodes.js     # Error code names (mirrors utils/errors.js)
│   │   │   ├── debounce.js       # Debounced-action factory
│   │   │   ├── marpZoom.js       # Pure zoom math (DOM-free)
│   │   │   └── notesEditor.js    # Shared speaker-notes editor helpers
│   │   └── vendor/               # Offline-vendored highlight.js/mermaid/
│   │                              #   tailwind + versions.json
│   │                              #   (tracked by scripts/sync-vendor.js)
│   └── styles/
│       ├── index.js
│       ├── report.example.css
│       └── report.pdf-options.example.json
├── scripts/
│   ├── setup-macos-app.sh        # macOS app setup
│   └── sync-vendor.js            # Re-populates src/static/vendor/
└── tests/
    ├── *.js                      # Unit/integration tests (node --test)
    └── e2e/                      # Playwright E2E smoke suite
```

See `docs/ARCHITECTURE.md` for the full module inventory and request/data-flow
maps, and `CLAUDE.md` for the coding conventions.

## Requirements

- Node.js 22.12+

## Migration from Python version

以前のPython版（`pip install mdv-live`）からの移行：

```bash
# Python版をアンインストール
pip uninstall mdv-live

# Node.js版をインストール
npm install -g mdv-live@latest

```

macOS で `.md` をダブルクリックで開く設定をし直すときは、上の [macOS Finder Integration](#macos-finder-integration) の手順を行ってください（`npm run setup-macos` はリポジトリをクローンした場合のみ使えます）。

## License

MIT
