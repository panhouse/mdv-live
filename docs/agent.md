---
name: mdv
description: Markdown を相手に見せる（mdv show）・PDF にする（mdv pdf）・スタイルを決める（mdv style）。「md を見せて」「PDF にして」「提案書の体裁で」「この節だけ出して」で起動。
---

# mdv を AI エージェント（Claude Code）から使う

mdv（npm の `mdv-live`）は、エージェントが書いた Markdown を、スタイルを当てて人に見せるローカルの表示サーバー。エージェントが下のコマンドを打つ。

- 必ず `--json` を付ける。標準出力は JSON 1行だけ（誤りの時も）。成功は「終了コード 0」と下の「成功の印」の両方、失敗は「終了コードが非ゼロ」と JSON の `code` で見る。失敗した `mdv style` は何も書き換えていない。
- サーバーの起動・ポートは `mdv show` が決める。自分で `mdv <フォルダ>` を起こさない。動いているサーバーを止めない（`mdv -k` を打たない）。例外：Codex など枠（サンドボックス）の中の AI はサーバーを起こせない（`SERVER_START_DENIED`）＝枠の外で `mdv <案件フォルダ> --no-browser` を立ててから `mdv show` を使う。
- 人に CSS を書かせない。スタイルを決めるのはエージェントの `mdv style` だけ。
- 入っているかは `mdv --version`（0.6.37 以上）。無ければ `npm install -g mdv-live`。

## 見せる順（毎回この順。先に `--open` を打たない＝素の見た目が相手の画面に出る）

1. `mdv style <md> --json` で今のスタイルを見る。頼まれた見た目と違う・`styleReason` が `undecided` なら、2 で決める。
2. `mdv style <md> <名前> --json` で決める。成功の印は `ok:true` **かつ** `effective:true`。
   - `<名前>`：`mdv styles --json` の `styles` の `name`・`label`（例 `提案書`）・`aliases` のどれか、既定は `default`（`標準`）。`undecided` の時は、返った `styleCandidates`（案件の `styles/` の CSS のパス。その案件向けに調整した物）を1つ、そのまま渡してもよい。
   - `effective:false` で `styleReason:"front-matter"`＝md の前文の `css:` が勝っている。頼まれたスタイル替えなら、その `css:` の行を Edit で消して 1 からやり直す。`marp:true`＝Marp のスライドで、スライド自身のテーマが使われる（スタイルは決めなくてよい）。
3. `mdv show <md> --open --json` で見せる。成功の印は `shown:true` で、`styleReason` が `undecided` でない事。**`shown:true` を見てから「出しました」と言う。**
   - サーバーを新しく立てた時だけ `watchReady` が付く。`true`＝ファイルの見張りの準備ができてから返った（この後の md の直しは画面に届く）。`false`＝大きなフォルダで 10 秒以内に準備が終わらなかった＝その間の md の直しは画面に届かない事がある＝直す前に `http://localhost:<server.port>/api/info` の `watching` が `true` になるのを待つ。`false` に `watchReason:"depth"` が付いた時は、その md が見張りの深さ（`mdv.config.json` の `depth`・既定 3）より下にあり、待っても直しは画面に届かない＝md を浅い所に置くか `depth` を上げてサーバーを立て直す。

PDF は 1・2 の後に `mdv pdf <md> [-o <out.pdf>] --json`（成功の印 `ok:true`・`fresh:true`）。

| やりたい事 | コマンド | 成功の印 |
|---|---|---|
| 見せる | `mdv show <md> [--heading <見出し>] --open --json` | `shown:true` |
| 節だけ別ウィンドウで | `mdv show <md> --heading <見出し> --popout --json` | `shown:true`・`view:"popout"` |
| コードブロック1つだけ別ウィンドウで | `mdv show <md> [--heading <見出し>] --popout --block [n] --json` | 同上 |
| アプリ内のブラウザ（Codex・ChatGPT）で節を別タブに | 上の2つに `--url-only` を足し、返った `url` を新しいタブで開く（mdv はウィンドウを開かない） | `status:"url"`・`url` |
| URL だけ（画面は変えない） | `mdv show <md> --json` | `status:"ready"`・`url` |
| 案件の既定を決める | `mdv style <フォルダ> <名前> --json` | `ok:true`・`effective:true` |
| 決めたスタイルを外す | `mdv style <md かフォルダ> --unset --json` | `ok:true` |
| スタイルを写して直す | `mdv styles new <新しい名前> --from <元> [--label <呼び名>] [--for <何向け>] --json` | `ok:true`（返った `css` を Edit で直し、2 で当てる） |

JSON に `warning` が在れば、使い回したサーバーが別のスタイルの置き場（`MDV_STYLES_DIR`）を見ている＝画面と `mdv pdf` の CSS が違いうる。人にそのまま伝える。

## 見せている間と終わり方

- `--open` は「見せる画面」1つ（中身だけ・ほかのファイル名は出ない）に出す。無ければ背面で1つ開く。次の md も同じコマンドで、同じ画面が替わる。md を書き換えると画面は自動で追従する。
- 今その画面に出ているのは、最後に `shown:true` を返した `mdv show --open` の md。迷ったら、見せたい md で 3 を打ち直す（同じ画面がその md になる）。
- 終わる時：サーバーは止めない。別の相手の文書を出す前に、同じ画面に前の相手の文書が残っている事を人に伝える（画面は人が閉じる。閉じた後の `--open` は新しい画面を背面で開く）。

## 決まり

- `--heading <見出し>` は `#` を付けない見出しの字。完全一致 → 無ければその字を含む見出しが1つならそれ。決まらなければ画面に触らず `HEADING_AMBIGUOUS`／`HEADING_NOT_FOUND` と `candidates` を返す＝会話に合う物を選んで打ち直す。`A > 概要`（道筋）の形の候補をそのまま渡せるのは `--popout` の時だけ。
- `--popout` は、その見出しから次の同じ深さか浅い見出しの手前までを別ウィンドウに出す（`--heading` か `--block` が要る・`--open` と一緒に付けない）。`--block [n]` は `--heading` が在ればその節の n 番目、無ければファイルの n 番目、番号なし＝1。同じ部分は同じウィンドウ、別の部分は別のウィンドウ。Marp のスライドの節は別ウィンドウに出せない（`USAGE`）＝`--heading <見出し> --open` で出す。
- スタイルの決める順は 前文の `css:` → `mdv style <md>` で覚えた物（案件の `.mdv/state.json`。md は書き換えない）→ `mdv.config.json`（md のフォルダから案件のフォルダまで）→ 既定。`styleReason` はどこから読んだか（`front-matter`／`remembered`／`mdv.config.json`／`default`／`undecided`。`mdv show/pdf --style` を付けた時だけ `option`）。
- 案件＝`~/projects/<案件>`、無ければ git の root、無ければ md のフォルダ。CSS も PDF の設定（`pdfOptions`・前文の `pdf-options:`）も案件の中かスタイルの置き場の物しか使わない。`mdv style <フォルダ>` は `~/projects/<案件>` の中だけ、`mdv style <md>` もリンクで別の案件を指すフォルダ越しには書かない（どちらも `OUTSIDE_PROJECT`）。
- 新しいスタイルの名前は英数字・`-`・`_` だけ（日本語・`default` は不可。日本語の呼び名は `--label`）。元のスタイルの CSS は直接直さない（それを使う全部の文書が変わる）。
- 本文に `<style>` を書かず、`mdv styles new` で作った CSS を直す。
- `effective:false` で `styleReason:"front-matter"` なら、前文の `css:` が優先されている。
- 画面と PDF で `rem`・`:has()`・入れ子の効き方が違うことがある。両方で確かめる。
- PDF は出たら `pages` を見て、ページを自分で読んで確かめる（空いたページ・切れた表・入らない画像は JSON では分からない）。人の画面に PDF を開くのは頼まれた時だけ。`mdv pdf` の JSON では、スタイルの名前は `styleName`、`style` は CSS のパス。画像は md と同じフォルダかその下に置き、相対パスで書く。

## 失敗コード（`ok:false` の `code`。終了コードは非ゼロ）

| code | 出す | 意味と次の手 |
|---|---|---|
| `USAGE` | 全部 | 引数の誤り。`error` を読んで直す |
| `NOT_FOUND`／`NOT_MARKDOWN` | show・pdf・style | ファイルが無い／`.md`・`.markdown` でない |
| `HEADING_AMBIGUOUS`／`HEADING_NOT_FOUND` | show | 上の「決まり」。`candidates` から選んで打ち直す。`--block` で `candidates` が無い時は、そのブロックの上の見出しと同じ見出しがほかにも在る＝別ウィンドウで指せない。見出しの片方を別の名前に直して打ち直す |
| `BLOCK_NOT_FOUND` | show | その番号のコードブロックが無い。`candidates`（`番号: 先頭の行`）から選ぶ |
| `STYLE_NOT_FOUND` | show・pdf・style・styles new | その名前のスタイルが無い・CSS が無い・CSS か PDF の設定が案件の外。返った `styles` から選ぶ |
| `STYLE_UNDECIDED` | pdf | `undecided`。見せる順の 2 で決めてから打ち直す |
| `STYLES_UNREADABLE` | show・pdf・style | 案件の `styles/` が読めない（権限）。人に伝え、決めるなら `mdv style <md> <名前>` |
| `STATE_INVALID`／`CONFIG_INVALID` | show・pdf・style | `.mdv/state.json`／`mdv.config.json` が壊れている（mdv は上書きしない）。直すか消す |
| `CATALOG_INVALID` | show・pdf・style・styles new | スタイルの置き場の `styles.json` が `{"名前":{"label":"…","aliases":["…"],"for":"…"}}` の形でない。直すか消す |
| `OUTSIDE_PROJECT` | style・show・pdf | 書き先が案件の中でない・リンクで別の案件を指す。何も書いていない |
| `BAD_NAME`／`STYLE_EXISTS` | styles new | 名前が英数字・`-`・`_` でない／その名前か呼び名が既に在る（上書きしない）。別の名前で |
| `OUTPUT_INVALID` | pdf | `-o` が `.pdf` でない・入力の md と同じ。何も書いていない |
| `BAD_ROOT` | show | `--root` のフォルダにその md が入っていない |
| `BAD_PDF_OPTIONS` | pdf | `--pdf-options` が JSON のファイルのパスでない |
| `SERVER_START_DENIED` | show | サンドボックスがサーバーの起動（ポートの listen）を止めた可能性。枠の外で `mdv <案件フォルダ> --no-browser` を立てて打ち直す |
| `NO_WINDOW` | show | ウィンドウが 20 秒で答えない。もう一度打つ。だめなら `--open`・`--popout`・`--block`・`--url-only` を外して打ち直し（`--heading` は残してよい）、返った `url` を人に渡す |
| `SHOW_TIMEOUT`／`PART_NOT_FOUND` | show | ウィンドウが答えない／その節・ブロックが見つからない（前の表示のまま）。md を確かめて打ち直す |
| `PDF_FAILED` | pdf | 理由は標準エラーだけ（`Could not find Chrome (ver. X)` なら `npx puppeteer browsers install chrome@X`） |
| `SHOW_FAILED`／`STYLE_FAILED`／`ERROR` | show／style・styles new／全部 | そのほか。`error` を読む |
