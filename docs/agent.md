---
name: mdv
description: Markdown を相手に見せる（mdv show）・PDF にする（mdv pdf）・スタイルを決める（mdv style）。「md を見せて」「PDF にして」「提案書の体裁で」「この節だけ出して」で起動。
---

# mdv を AI エージェント（Claude Code）から使う

mdv（npm の `mdv-live`）は、エージェントが書いた Markdown を、スタイルを当てて人に見せるローカルの表示サーバー。エージェントが下のコマンドを実行する。

- 結果を読むコマンド（`show`・`pdf`・`style`・`styles`・`styles new`）には必ず `--json` を付ける（`--help`・`--version`・`-l` には付けない）。標準出力は JSON 1行のみ（エラー時も）。成功は「終了コード 0」と下の「成功条件」の両方、失敗は「終了コードが非ゼロ」と JSON の `code` で判断する。失敗した `mdv style` は何も書き換えていない。
- サーバーの起動・ポートは `mdv show` が決める。自分で `mdv <フォルダ>` を起動しない。動いているサーバーを停止しない（`mdv -k` を実行しない）。例外：Codex などサンドボックス内の AI はサーバーを起動できない（`SERVER_START_DENIED`）。その場合は、サンドボックス外で `mdv <プロジェクトフォルダ> --no-browser` を起動してから（サンドボックス外で実行する許可を人に求めるか、人に実行してもらう）`mdv show` を使う。
- 人に CSS を書かせない。スタイルを決めるのはエージェントの `mdv style` だけ。
- mdv のコマンドは md を書き換えない（書くのはプロジェクトの `.mdv/state.json`・`mdv.config.json`・スタイル用フォルダ内のファイルと、`mdv pdf` の PDF だけ）。md を変更するのは人に頼まれたときだけで、変更する前に何を変えるかを伝える。`.mdv/state.json`・`mdv.config.json`・`styles.json` は消さない。

## 見せる順（毎回この順。先に `--open` を打たない＝素の見た目が相手の画面に出る）

1. `mdv style <md> --json` で今のスタイルを確認する。頼まれた見た目と違う、または `styleReason` が `undecided` なら、2 で決める。`undecided` になるのは、md のフロントマターの `css:`・保存済みのスタイル・`mdv.config.json` の `css` のどれも無く、md のフォルダからプロジェクトのフォルダまでのどこかに `styles/` の CSS があるときだけ（その CSS はそのプロジェクトの特定の文書向けのため、勝手には適用しない）。Marp のスライドは `undecided` にならない。
2. `mdv style <md> <名前> --json` で決める。成功条件は `ok:true` **かつ** `effective:true`。
   - `<名前>`：`mdv styles --json` の `styles` の `name`・`label`（例 `提案書`）・`aliases` のどれか。デフォルトは `default`（`標準`）。`undecided` のときは、返った `styleCandidates`（プロジェクトの `styles/` の CSS のパス。そのプロジェクト向けに調整したもの）を1つ、そのまま渡してもよい。
   - 合うスタイルが無いとき（インストール直後は `default`（`標準`）だけ）は、`mdv styles new <名前> --from default --label <表示名> --json` で作り、返った `css` のファイルを頼まれた見た目に編集してから、その名前で決める。`default` から複製した CSS には同梱のサンプル（装飾の少ない汎用の見た目）が入っているので、その内容を変更する。PDF の余白などは、返った `pdfOptions` の JSON を変更する。
   - `effective:false` で `styleReason:"front-matter"` の場合は、md のフロントマターの `css:` が優先されている。md を変更しないとスタイルは変わらない。人に「md のフロントマターの `css:` の1行を削除する」と伝え、了承を得てから編集して削除し、1 からやり直す。
   - Marp のスライド（`marp:true`）には**スライド用のスタイル**（`mdv styles --json` で `slides:true` のもの）だけが適用される。決めると、画面と PDF でスライド自身のテーマの後ろに追加される。スライド用でないスタイル（`提案書` など文書のスタイル）を決めると `effective:false`・`styleIgnored:"not-slide-style"` が返り、スライドは Marp のテーマのままになる。その場合はスライド用のスタイルを選び直す。合うものが無ければ `mdv styles new <名前> --from default --slides --label <表示名> --json` で作り、返った `css`（スライド用のサンプルが入っている）を Edit する（`section` が1枚のスライド。セレクタは Marp がスライドの中に閉じ込める）。逆に、通常の md にスライド用のスタイルを決めると `styleIgnored:"slide-style"` が返り、標準の見た目のままになる。
3. `mdv show <md> --open --json` で見せる。成功条件は `ok:true`（`mdv show` はどの出し方でもこれ1つ。`--open` では `shown:true` も付く）。**`ok:true` を確認してから「出しました」と言う。** スタイルが `undecided` のときは画面に何も出さずに `STYLE_UNDECIDED` で止まる（`mdv pdf` と同じ）。その場合は、返った `next`（同じコマンドに `--style <style>` を付けたもの）の `<style>` を `styleCandidates` の1つか `styles` の名前に置き換えて実行する。`--style` は md ごとに保存され、次からは無しで通る。
   - `server` は `{port, root, version, started}`。`started:true` は、この `mdv show` がサーバーを起動したことを示す（そのときだけ `pid` も付く）。`false` は、動いていたサーバーを使ったことを示す。
   - サーバーを新しく起動したときだけ `watchReady` が付く。`true` は、ファイル監視の準備ができてから返ったことを示す（この後の md の変更は画面に反映される）。`false` は、大きなフォルダで 10 秒以内に準備が終わらなかった状態。その間は md の変更が画面に反映されないことがあるため、変更する前に `http://localhost:<server.port>/api/info` の `watching` が `true` になるのを待つ。`false` に `watchReason:"depth"` が付いたときは、その md が監視の深さ（`mdv.config.json` の `depth`・デフォルト 3）より下にあり、待っても変更は画面に反映されない。人に伝える（md を浅い場所に置くか、`depth` を上げてサーバーを起動し直す。どちらも人の了承を得てから）。

PDF は 1・2 の後に `mdv pdf <md> [-o <out.pdf>] --json`（成功条件は `ok:true`・`fresh:true`）。

| やりたいこと | コマンド | 成功条件 |
|---|---|---|
| 見せる | `mdv show <md> [--heading <見出し>] --open --json` | `ok:true` |
| 節だけ別ウィンドウで | `mdv show <md> --heading <見出し> --popout --json` | `ok:true` |
| コードブロック1つだけ別ウィンドウで | `mdv show <md> [--heading <見出し>] --popout --block [n] --json` | `ok:true` |
| URL だけ（mdv はウィンドウを開かず、画面も変えない）。人の画面のブラウザを開けない環境（Codex などのサンドボックス内・アプリ内のブラウザ）で見せるとき | 上の3つのどれにも `--url-only` を付け、返った `url` をアプリ内のブラウザ（新しいタブ）で開くか人に渡す | `ok:true`（`status:"url"`） |
| プロジェクトのデフォルトを決める | `mdv style <フォルダ> <名前> --json` | `ok:true`・`effective:true` |
| 決めたスタイルを外す | `mdv style <md かフォルダ> --unset --json` | `ok:true` |
| スタイルを複製して変更する | `mdv styles new <新しい名前> --from <元> [--label <表示名>] [--for <何向け>] --json` | `ok:true`（返った `css` を編集し、2 で適用する） |
| Marp のスライド用のスタイルを作る | 上に `--slides` を付ける（スライド用のスタイルから複製すると、`--slides` が無くてもスライド用） | `ok:true`・`slides:true` |

JSON に `warning` があれば、使い回したサーバーが別のスタイル用フォルダ（`MDV_STYLES_DIR`）を見ている。このため、画面と `mdv pdf` の CSS が異なることがある。人にそのまま伝える。

## 見せている間と終わり方

- `--open` は「見せる画面」1つ（内容だけ・ほかのファイル名は出ない）に表示する。無ければ背面で1つ開く。次の md も同じコマンドで、同じ画面の内容が替わる。md を書き換えると画面は自動で追従する。
- 今その画面に出ているのは、最後に `shown:true` を返した `mdv show --open` の md。迷ったら、見せたい md で 3 を再実行する（同じ画面がその md になる）。
- 終わるとき：サーバーは停止しない。別の相手の文書を出す前に、同じ画面に前の相手の文書が残っていることを人に伝える（画面は人が閉じる。閉じた後の `--open` は新しい画面を背面で開く）。

## 決まり

- `--heading <見出し>` は `#` を除いた見出しの文字列。完全一致 → 無ければその文字列を含む見出しが1つならそれ。決まらなければ画面に触らず `HEADING_AMBIGUOUS`／`HEADING_NOT_FOUND` と `candidates` を返す。会話に合うものを選んで再実行する。`candidates` の `A > 概要`（階層パス）の形式は、どの出し方（`--open`・`--popout`・`--url-only`）にもそのまま渡せる。
- `--popout` は、その見出しから次の同じ深さか浅い見出しの手前までを別ウィンドウに出す（`--heading` か `--block` が必要・`--open` と一緒に付けない）。`--block [n]` は `--heading` があればその節の n 番目、無ければファイルの n 番目、番号なしは1。同じ部分は同じウィンドウ、別の部分は別のウィンドウに出る。Marp のスライドの節は別ウィンドウに出せない（`USAGE`）ため、`--heading <見出し> --open` で出す。
- スタイルが適用される順（優先順位）は、フロントマターの `css:` → 保存済みのスタイル（`mdv style <md> <名前>` か `mdv show/pdf --style <名前>` で、プロジェクトの `.mdv/state.json` に保存する。md は書き換えない）→ `mdv.config.json`（md のフォルダからプロジェクトのフォルダまで）→ デフォルト。`styleReason` はどこから読んだか（`front-matter`／`remembered`／`mdv.config.json`／`default`／`undecided`。`mdv show/pdf --style` を付けたときだけ `option`）。
- プロジェクトは `~/projects/<プロジェクト>`、それが無ければ git の root、それも無ければ md のフォルダ。CSS も PDF の設定（`pdfOptions`・フロントマターの `pdf-options:`）も、プロジェクトの中かスタイル用フォルダにあるものしか使わない。`mdv style <フォルダ>` はプロジェクトの中のフォルダに書ける（git の root まで。git でないフォルダはそのフォルダ自身）。ホーム・それより上・`~/projects` そのものには書かず、`mdv style <md>` も含めて、シンボリックリンクで別のプロジェクトを指すフォルダ経由では書かない（どれも `OUTSIDE_PROJECT`）。
- 新しいスタイルの名前は先頭が半角英数字、続きは半角英数字・`-`・`_`（日本語・`default` は不可。日本語の表示名は `--label`）。元のスタイルの CSS は直接変更しない（それを使う全部の文書が変わる）。
- 本文に `<style>` を書かず、`mdv styles new` で作った CSS を変更する（Marp のスライドも同じ。`--slides` で作ったスライド用のスタイルを変更する）。スライド用のスタイルの CSS の中の相対パスの `url()` は、スタイル用フォルダからは読まれない（PDF では md のフォルダから読まれ、画面では読まれない）。このため、CSS で使う画像は `data:` の URI にして CSS に埋め込む。
- `effective:false` で `styleReason:"front-matter"` なら、フロントマターの `css:` が優先されている。
- 画面と PDF で `rem`・`:has()`・CSS の入れ子（ネスト）の効き方が違うことがある。両方で確認する。
- PDF は出力されたら `pages` を見て、ページを自分で読んで確認する（空白ページ・途切れた表・表示されていない画像は JSON では分からない）。人の画面に PDF を開くのは頼まれたときだけ。`mdv pdf` の JSON では、スタイルの名前は `styleName`、`style` は CSS のパス。画像は md と同じフォルダかその下に置き、相対パスで書く。

## 失敗コード（`ok:false` の `code`。終了コードは非ゼロ）

| code | 出すコマンド | 意味と次の対応 |
|---|---|---|
| `USAGE` | 全部 | 引数のエラー。`error` を読んで修正する |
| `NOT_FOUND`／`NOT_MARKDOWN` | show・pdf・style | ファイルが無い／`.md`・`.markdown` でない |
| `HEADING_AMBIGUOUS`／`HEADING_NOT_FOUND` | show | 上の「決まり」。`candidates` から選んで再実行する。`--block` で `candidates` が無いときは、そのブロックの上の見出しと同じ見出しがほかにもあるため、別ウィンドウで指定できない。人に伝え、頼まれたら見出しの片方を別の名前に変更して再実行する（変更しないなら `--heading` を外して文書ごと `--open` で出す） |
| `BLOCK_NOT_FOUND` | show | その番号のコードブロックが無い。`candidates`（`番号: 先頭の行`）から選ぶ |
| `STYLE_NOT_FOUND` | show・pdf・style・styles new | その名前のスタイルが無い・CSS が無い・CSS か PDF の設定がプロジェクトの外。返った `styles` から選ぶ |
| `STYLE_UNDECIDED` | show（`--open`・`--popout`・`--url-only`）・pdf | `undecided`。何も見せず、何も書いていない。返った `next` の `<style>` を `styleCandidates` の1つか `styles` の名前に置き換えて実行する（見せる順の 2 で決めてから再実行してもよい） |
| `STYLES_UNREADABLE` | show・pdf・style | プロジェクトの `styles/` が読めない（権限）。人に伝え、決めるなら `mdv style <md> <名前>` |
| `STATE_INVALID`／`CONFIG_INVALID` | show・pdf・style | `.mdv/state.json`／`mdv.config.json` が壊れている（mdv は上書きしない）。壊れた箇所を人に伝え、修正してよいと言われたら修正する（消さない） |
| `CATALOG_INVALID` | show・pdf・style・styles new | スタイル用フォルダの `styles.json` が `{"名前":{"label":"…","aliases":["…"],"for":"…","slides":true}}` の形式でない（`slides` は真偽値だけ）。壊れた箇所を人に伝え、修正してよいと言われたら修正する（消さない） |
| `OUTSIDE_PROJECT` | style・show・pdf | 書き込み先がプロジェクトの中でない・シンボリックリンクで別のプロジェクトを指す。何も書いていない |
| `BAD_NAME`／`STYLE_EXISTS` | styles new | 名前の先頭が半角英数字でない・続きに半角英数字・`-`・`_` 以外がある・`default`／その名前か表示名が既にある（上書きしない）。別の名前で作る |
| `OUTPUT_INVALID` | pdf | `-o` が `.pdf` でない・入力の md と同じ。何も書いていない |
| `BAD_ROOT` | show | `--root` のフォルダにその md が入っていない |
| `BAD_PDF_OPTIONS` | pdf | `--pdf-options` が JSON のファイルのパスでない |
| `SERVER_START_DENIED` | show | サンドボックスがサーバーの起動（ポートの listen）を止めた可能性。サンドボックス外で `mdv <プロジェクトフォルダ> --no-browser` を起動して再実行する |
| `NO_WINDOW` | show | ウィンドウから 20 秒以内に応答がない。もう一度実行する。それでも応答がない場合は同じコマンドに `--url-only` を付けて再実行し、返った `url` を人に渡す |
| `SERVER_CHANGED` | show | 起動したサーバーの準備を待つ間に、そのポートを別のサーバーが使用した。何も見せていないため、同じコマンドを再実行する |
| `READ_FAILED` | pdf | md が読めない（権限など）。何も保存していない。人に伝える |
| `SHOW_TIMEOUT`／`PART_NOT_FOUND` | show | ウィンドウが応答しない／その節・ブロックが見つからない（前の表示のまま）。md を確認して再実行する |
| `PDF_FAILED` | pdf | 理由は `error` に入る（長い場合は先頭のみで、詳細は標準エラーに出力）。`Could not find Chrome (ver. X)` なら `npx puppeteer browsers install chrome@X`、`npm install --include=optional` が出たら PDF 生成用のパッケージが無い。人に伝える |
| `SHOW_FAILED`／`STYLE_FAILED`／`ERROR` | show／style・styles new／全部 | そのほか。`error` を読む |
