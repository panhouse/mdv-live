# MDV - Markdown Viewer with Marp Support

ファイルツリー + ライブプレビュー + Marp完全対応のMarkdownビューア

[![npm version](https://badge.fury.io/js/mdv-live.svg)](https://www.npmjs.com/package/mdv-live)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## Claude Code（AI エージェント）から使う

エージェントが書いた Markdown を、スタイルを当てて相手に見せる・PDF にする使い方は [`docs/agent.md`](docs/agent.md) の1枚にまとめてあります（見せる・節だけ別ウィンドウ・スタイルを決める・PDF・失敗コード）。人は CSS のパスも設定も入れません。Claude Code には次の一言を貼れば、道具とスキルを自分で置きます。

```text
npm install -g mdv-live で mdv を入れて、
mkdir -p ~/.claude/skills/mdv && cp "$(npm root -g)/mdv-live/docs/agent.md" ~/.claude/skills/mdv/SKILL.md
でスキルに置いて。以後 Markdown を見せる・PDF にする時はこのスキルに従って。
```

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
- 📥 PDF出力（Cmd+P / CLI convert）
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
まで、レビュー関連の表示をまとめて出し入れします。既定はOFF（普段は素の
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
  差分のあるタブでだけツールバーに「変更 N」（クリックで次の変更へ
  ジャンプ）と「✓ 確認」の2ボタンが現れる（0.6.8 — Wordの変更履歴と同じ
  操作感を狙い、専用の3列目バーは廃止。0.6.12 — 表示そのものが上の
  Reviewボタンの ON/OFF に統合され、ONの間はハイライト/取り消し線が
  常時表示）。
- ✅ **未読● ツリーバッジ**（0.6.5〜） — 外部で変更/新規作成されたファイルに
  未読●。フォルダ行に未読数バッジ、サイドバーヘッダに合計チップ、チップ
  クリック / `⌥⇧↓` で「次の未読へ」ジャンプ（0.6.8 で確認済みの緑✓表示は
  廃止 — 未読は●の有無だけで判断します。0.6.12 — こちらもReviewボタンが
  ONのときだけ表示）。

「前回確認した内容」の基準はブラウザの localStorage に保存され（サーバーや
リポジトリには何も書き込みません）、配信ルート（プロジェクト）ごとに
分離されます。

## Installation

```bash
# グローバルインストール（推奨）
npm install -g mdv-live

# または npx で直接実行
npx mdv-live
```

## Usage

```bash
# カレントディレクトリを表示
mdv

# 特定のディレクトリを表示
mdv ./docs

# 特定のファイルを開く
mdv README.md

# ポート指定（デフォルト: 8642）
mdv -p 9000

# ブラウザを自動で開かない
mdv --no-browser

# 起動中のサーバー一覧
mdv -l

# サーバーを停止（PID指定）
mdv -k 12345

# 全サーバーを停止
mdv -k -a

# PDFに変換
mdv convert report.md                       # 出力は report.pdf
mdv convert report.md --style report --json # プリセット名で・結果を1行のJSONで
mdv convert --list-styles                   # 使えるプリセットの一覧

# PDFに変換（CSSとPDF optionsを指定）
mdv convert \
  -i report.md \
  -o report.pdf \
  -s ./src/styles/report.example.css \
  --pdf-options ./src/styles/report.pdf-options.example.json

# バージョン表示
mdv -v
```

## PDF Export

Markdown ファイルは CLI または Web UI から PDF に変換できます。

> **依存パッケージは optional 扱い** — `@marp-team/marp-cli` (Marp 用) と `md-to-pdf` (Plain Markdown 用) は `optionalDependencies`。デフォルト `npm install` でも入りますが、CI 等で `--omit=optional` 指定すると入りません。**PDF 機能を使うなら**:
> ```bash
> npm install -g mdv-live  # 通常はこれで OK (optional も入る)
> # CI などで --omit=optional する場合:
> npm install --include=optional
> ```
> 不在のまま PDF 生成すると、サーバーは 503 + 案内、CLI は exit 1 + `npm install --include=optional` 提案を返します。

### CLI

```bash
mdv convert -i input.md -o output.pdf
```

CSS を指定する場合は `-s` に CSS ファイルパスを渡します。

```bash
mdv convert \
  -i input.md \
  -o output.pdf \
  -s ./src/styles/report.example.css
```

`printBackground` や余白などの PDF 生成オプションは、CSS と分離して JSON ファイルで指定できます。

```bash
mdv convert \
  -i input.md \
  -o output.pdf \
  -s ./src/styles/report.example.css \
  --pdf-options ./src/styles/report.pdf-options.example.json
```

`src/styles/report.example.css` と `src/styles/report.pdf-options.example.json` はサンプルです。必要に応じて任意の CSS / JSON ファイルを指定してください。

#### `mdv show` / `mdv pdf` / `mdv styles`（AI エージェント向けの入口, 0.6.18〜）

エージェントに読ませる1枚は [`docs/agent.md`](docs/agent.md)（失敗コードの一覧つき）。下はその背景の説明です。

```bash
mdv styles --json                                              # 選べるスタイル（名前・呼び名・何向けか・場所）
mdv show 04_提案/提案.md --style 提案書 --open --json            # 見せる画面に出す。スタイルはこのファイルに覚える
mdv show 04_運営/ツリー.md --heading 第3回 --popout --json        # その見出しの節だけ別ウィンドウに（追従する）
mdv show 04_運営/ツリー.md --heading 第3回 --popout --block --json   # その節の最初のコードブロックだけ（--block 2 で2つ目）
mdv pdf 04_提案/提案.md --json                                   # 覚えたスタイルで PDF
```

- `mdv show <file>`：`--open` が無ければ画面は変えず URL だけ返す（`status:"ready"`・`shown:false`）。`--open` は最後に使った**見せる画面**1つに
  （普通の画面は使わない。無ければ見せる画面を背面で開く）、`--popout` は見出しの節（`--block [n]` ならコードブロック1つ）を別ウィンドウに出し、
  **画面から返事が来て初めて** `status:"shown"`・`shown:true`（来なければ非ゼロ）。出す前にファイルを読み直す。
  見出しが曖昧なら `HEADING_AMBIGUOUS`＋候補、無ければ `HEADING_NOT_FOUND`。`--json` は誤りも含めて必ず JSON 1行。
  サーバーは案件のフォルダ（`~/projects/<番号>_*` → git の root → 親フォルダ）で起こす。止めたり立て直したりしない。
- `mdv show` が開く画面は見せる画面（`?view=present`）：文書とスタイルだけを真ん中に広く出す。ファイルの一覧は読み込みもしない
  （開く手段も無い）・タブの帯・編集のボタン・接続の表示・⌘K の検索・別ファイルへのリンク・未読の印・変更の確認モードの表示・Marp の発表者ノートは出さない。
  横に長いコードブロックは折り返さず、枠に合わせて字を縮める（10px より小さくなる時は横に動かせる）。1度に1つの文書だけ。
- スタイル：`--style`（名前・呼び名・CSS のパス・`default`）で選んだ物は、案件フォルダの `.mdv/state.json` に覚える（**md は書き換えない**）。
  決まり：`--style` の明示 → md の前文の `css:`（読むだけ）→ 覚えた物 → `mdv.config.json` → 既定。CSS は案件の中かスタイルのフォルダの中の物だけ使う。
  画面・画面の PDF ボタン・`mdv pdf`・別ウィンドウは同じ決まり。案件の `styles/` の CSS は勝手に当てず、決まらない時は `mdv pdf` が `STYLE_UNDECIDED`＋候補で止まる
  （画面の PDF ボタンは今までどおり印刷に回る）。スタイルが決まらない・見つからない時の JSON には選べる一覧 `styles`（name・label・for）が付く。
  前文として隠すのは、`---` の間が YAML の鍵（`css:` など）として読める時だけ（水平線で挟んだ表は本文として出る）。
  呼び名と説明はスタイルのフォルダの `styles.json`（`{"report": {"label": "提案書", "aliases": [...], "for": "..."}}`）。
- `$MDV_OPENER`：ブラウザの代わりに URL を渡すコマンド（試験・別のブラウザ用）。
- `mdv show` / `mdv pdf` を引数なしで打ち、同名のフォルダがある時は、従来どおりそのフォルダを表示する。

#### プリセット名・`--json`（スクリプト・AI エージェント向け, 0.6.18）

- 入力は `-i` でも第1引数でもよい（`mdv convert doc.md`）。`--css` は `--style` の別名。
- `--style <名前>` は **プリセットフォルダ**（`$MDV_STYLES_DIR` → `~/.mdv/styles` の順）の `<名前>.css` を使い、
  同じフォルダの `pdf-options-<名前>.json`（無ければ末尾の `-xxx` を外した名前 → `pdf-options.json`）を自動で組み合わせる。
  `--pdf-options` を明示すればそちらが勝つ。`/` を含む値や `.css` で終わる値は常にファイルパス。
- `--json` は標準出力に1行だけ `{"ok","input","output","style","pdfOptions","bytes","pages","fresh"}` を出す（進行の表示は標準エラー）。
  `fresh:false` は「この実行で PDF が書かれていない」＝前回の PDF が残っているだけ。
- 知らないオプションはエラー（以前は黙って無視され、CSS の当たらない PDF ができていた）。
- `mdv convert --list-styles [--json]` でプリセットと組になる pdf-options の一覧。

```bash
mdv convert doc.md --style onepager --json
# {"ok":true,"output":"/…/doc.pdf","style":"/…/onepager.css","pdfOptions":"/…/pdf-options-onepager.json","pages":1,"fresh":true,…}
```

### スタイルを決めるのは Claude Code（AI エージェント）

人は CSS のパスを画面に入れません（0.6.27 で Style ボタンと欄をなくしました）。スタイルは次の3つで決まり、画面・画面の PDF ボタン・`mdv pdf` が同じ物を使います（細目は [`docs/agent.md`](docs/agent.md)）。

- **ファイルごと**：`mdv style <file> <名前>`（`mdv show`／`mdv pdf` の `--style <名前>` でも同じ）。案件フォルダの `.mdv/state.json` に覚える（md は書き換えない）。
- **案件の既定**：`mdv style <フォルダ> <名前>`＝そのフォルダの `mdv.config.json` の `css` に書く（下の Config File）。
- **md の front matter の `css:`**：人が書いた物を読むだけ。

### ポート自動増分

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

サーブ対象のディレクトリ（`mdv convert` の場合はカレントディレクトリ）に
`mdv.config.json` を置くと、毎回 CLI 引数を打たなくてもデフォルト値を
プロジェクトごとに固定できます。

```json
{
  "port": 3000,
  "depth": 5,
  "open": false,
  "css": "./styles/report.css",
  "pdfOptions": "./styles/report.pdf-options.json"
}
```

| キー | 型 | 効くところ |
|---|---|---|
| `port` | number | ビューワ（`-p, --port` 相当） |
| `depth` | number | ビューワ（`-d, --depth` 相当） |
| `open` | boolean | ビューワ（`--no-browser` の逆） |
| `css` | string（スタイルの名前、または `mdv.config.json` からの相対パス） | その案件の既定のスタイル（画面・`mdv pdf`）。`mdv convert` の `-s` 相当 |
| `pdfOptions` | string（`mdv.config.json` からの相対パス） | `mdv pdf`・`mdv convert` の `--pdf-options` 相当 |

`css` は案件の既定です。ファイルごとに `--style` で覚えた物と、md の front matter の `css:` が在れば、そちらが先に効きます。

**優先順位: CLI 引数 > `mdv.config.json` > 組み込みデフォルト**。未知のキーは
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

- **テーマ**: default, gaia, uncover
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

別ウィンドウの Presenter View (`P` キー) と **同じノートを共有**します。両方同時に開いて編集することも可能ですが、ETag 楽観ロックで **STALE 検出** されます (片方が STALE になったら後勝ちで上書きせず、ローカルストレージに退避)。

## Presenter View

Marp ファイルを開いた状態で **`P` キー** を押すと、別ウィンドウで登壇者ビューが起動します。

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

ツールバーの「Pop out」ボタン（0.6.25 までの字は「別ウィンドウ」）を押すと、今のページを丸ごと見せる画面（中身だけ）で別ウィンドウに開き、元のファイルが変わると追従します。
コードブロック（罫線の図など）や見出しの節だけを別ウィンドウに出すのは CLI から：`mdv show <file> --heading <見出し> --popout [--block [n]]`（[`docs/agent.md`](docs/agent.md)）。
開いているファイルが1つの時は、上のタブの帯を出しません（2つ目を開くと出ます）。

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
| `/api/file` | DELETE | ファイル/ディレクトリ削除 |
| `/raw/*` | GET | 生ファイル配信（Range Request対応。動画/音声ストリーミング等に使用） |
| `/api/tree` | GET | ファイルツリー取得 |
| `/api/tree/expand` | GET | ディレクトリ展開（遅延読み込み） |
| `/api/tree/page` | GET | 大きなディレクトリの追加ページ取得 |
| `/api/mkdir` | POST | ディレクトリ作成 |
| `/api/move` | POST | ファイル移動/リネーム |
| `/api/download` | GET | ファイルダウンロード |
| `/api/upload` | POST | ファイルアップロード |
| `/api/search` | GET | 全文検索 (`q` 必須, `limit` 省略可。⌘K / Ctrl+K パレット、0.6.1〜) |
| `/api/diff` | GET | 変更ハイライト用の差分取得 (`path` 必須, `from`=前回確認時のETagハッシュ。0.6.3〜) |
| `/api/pdf/export` | POST | PDF出力 |
| `/api/info` | GET | サーバー情報 |
| `/api/shutdown` | POST | Web UI の Stop server ボタンからサーバーを停止 |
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
│   │   ├── convert.js            # `mdv convert` subcommand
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
│   │                              #   tailwind/html2pdf + versions.json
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

- Node.js 18+

## Migration from Python version

以前のPython版（`pip install mdv-live`）からの移行：

```bash
# Python版をアンインストール
pip uninstall mdv-live

# Node.js版をインストール
npm install -g mdv-live

# macOSアプリを再設定（必要な場合）
npm run setup-macos
```

## License

MIT
