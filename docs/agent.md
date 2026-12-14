---
name: mdv
description: Markdown を相手に見せる（mdv show）・PDF にする（mdv pdf）・スタイルを決める（mdv style）。「md を見せて」「PDF にして」「提案書の体裁で」「この節だけ出して」で起動。
---

# mdv を AI エージェント（Claude Code）から使う

mdv（npm の `mdv-live`）は、エージェントが書いた Markdown を、スタイルを当てて人に見せるローカルの表示サーバー。エージェントが下のコマンドを打つ。

- 必ず `--json` を付ける。標準出力は JSON 1行だけ（誤りの時も）。成功は「終了コード 0」と下の表の「成功の印」の両方、失敗は「終了コードが非ゼロ」と JSON の `code` で見る。
- サーバーの起動・ポート・使い回しは `mdv show` が決める。自分で `mdv <フォルダ>` を起こさない。動いているサーバーを止めない（`mdv -k` を打たない）。
- 人に CSS を書かせない。画面に Style の入力欄は無い。スタイルを決めるのはエージェントのコマンドだけ（`mdv style`）。
- 入っているかは `mdv --version`（0.6.31 以上）。無ければ `npm install -g mdv-live`。

| やりたい事 | コマンド | 成功の印 |
|---|---|---|
| 相手に見せる | `mdv show <md> --open --json` | `shown:true` |
| 節だけ別ウィンドウで見せる | `mdv show <md> --heading <見出し> --popout --json` | `shown:true`・`view:"popout"` |
| コードブロック1つだけ別ウィンドウで | `mdv show <md> [--heading <見出し>] --popout --block [n] --json` | 同上 |
| スタイルを選ぶ | `mdv styles --json` で選び `mdv style <md> <name か label> --json` | `ok:true` |
| PDF にする | `mdv pdf <md> [-o <out.pdf>] --json` | `ok:true`・`fresh:true` |
| URL だけ欲しい（画面は変えない） | `mdv show <md> --json` | `status:"ready"`・`url` |

`mdv show` のどの行も、返った `styleReason` が `undecided` なら成功にしない（スタイルが決まっていない＝下の「スタイル」で決めて打ち直す）。JSON に `warning` が在れば、使い回したサーバーがスタイルを別の置き場（`MDV_STYLES_DIR`）から探している＝画面と `mdv pdf` の CSS が違いうる。人にそのまま伝える。

**見せる**

- `--open` は、最後に使った「見せる画面」1つにその md を出す。無ければ背面で1つ開く（macOS は Chrome のアプリウィンドウ）。ウィンドウが「出した」と答えて初めて `shown:true`。**`shown:true` を見てから「出しました」と言う。** `--heading <見出し>` を足すとその見出しの位置で出す（見出しの決まりは下）。
- 見せる画面は中身だけ：文書とスタイルのみ。ツールバー・ファイルの一覧・タブ・ほかのファイル名は出ない（画面共有にそのまま映せる）。1度に1つの文書で、次の md は同じコマンドを打ち直す（同じウィンドウが替わる）。md を書き換えると画面は自動で追従する。
- 人が普通の画面（`mdv <フォルダ>`・一覧あり）で読んでいる時は、ツールバーの「Pop out」ボタンで、今のページを同じ見せる画面として別ウィンドウに開ける。

**節・コードブロックだけ別ウィンドウ（`--popout`）**

- `--heading <見出し> --popout` は、その見出しから、次の同じ深さかそれより浅い見出しの手前までを別ウィンドウに出す。`--block [n]` を足すとコードブロック1つ（罫線の図など）：`--heading` が在ればその節の n 番目、無ければファイルの n 番目、番号なし＝1（返る JSON の `block.index` はこの n）。どちらもファイルが変わると追従する。同じ部分をもう一度出すと同じウィンドウを使い、別の部分は別のウィンドウになる。
- `<見出し>` は `#` を付けない見出しの字（`--open` でも `--popout` でも同じ決まり）。完全一致 → 無ければその字を含む見出しが1つならそれ。決まらなければ画面に触らず `HEADING_AMBIGUOUS`／`HEADING_NOT_FOUND` と `candidates`（見出しの一覧）を返す＝会話に合う物を選び、完全な見出しで打ち直す。同じ字の見出しが複数ある時の `candidates` は `A > 概要`（上の見出しからの道筋）の形で、そのまま `--heading` に渡せるのは `--popout` の時だけ（`--open` と URL は見出しの字で探すので、同じ字が複数あると `HEADING_AMBIGUOUS` のまま）。
- `--popout` には `--heading` か `--block` が要る。`--block` は `--popout` と一緒にだけ使える。`--popout` と `--open` は一緒に付けない。

**スタイル**

- 「提案書の見た目で」「契約書の体裁で」「1枚で」と言われたら、`mdv styles --json` の `styles`（`name`・`label`・`aliases`・`for`）から選ぶ。下のコマンドの `<名前>` は `name` でも `label`（`/` を含む物も）でも `aliases` の語でもよい。既定は `default` でも `標準` でもよい。無い名前は `STYLE_NOT_FOUND` と `styles` の一覧が返る。
- 今効いているスタイルを見る：`mdv style <md> --json`（スタイルと `styleReason`）。
- その md に決める：`mdv style <md> <名前> --json`。案件フォルダ（`~/projects/<案件>`、無ければ git の root、無ければ md のフォルダ）の `.mdv/state.json` に md ごとに覚える。**mdv は md を書き換えない**（直後の Edit も通る）。以後、画面も `mdv pdf` もそのスタイルになる。`mdv show`／`mdv pdf` に `--style <名前>` を付けても同じに覚える。
- 案件の既定を決める：`mdv style <フォルダ> <名前> --json`。そのフォルダの `mdv.config.json` の `css` に書かれ、下の md のうち、自分のスタイルが決まっていない物に効く。書けるのは `~/projects/<案件>` の中のフォルダだけ（`~/projects` そのもの・その外・リンクで別の案件を指すフォルダは `OUTSIDE_PROJECT` で何も書かない）。案件の外の md は、md ごとに `mdv style <md> <名前>` で決める。
- `mdv.config.json` を探すのは md のフォルダから案件のフォルダまで。案件（`~/projects/<案件>` か git の root）の外、たとえば `~/projects/mdv.config.json` は、画面でも `mdv pdf` でも読まない。
- 外す：`mdv style <md かフォルダ> --unset --json`。
- 新しいスタイルを作る・今のスタイルを調整する：`mdv styles new <新しい名前> --from <元の名前> [--label <呼び名>] [--for <何向け>] --json` で写し、返った `css` のファイルを Edit で直してから、上のコマンドで当てる。元のスタイルの CSS は直接直さない（それを使っている全部の文書が変わる）。人に CSS を書いてもらわない。
- `styleReason` はスタイルをどこから読んだか：`option`（今回の `--style`）／`front-matter`（md の front matter の `css:`。人が書いた物を読むだけ）／`remembered`（その md に覚えた物）／`mdv.config.json`（案件の既定）／`default`／`undecided`。順は front matter の `css:` → 覚えた物 → `mdv.config.json` → 既定。
- md の front matter に `css:` が在ると、決めたスタイルは覚えられても画面にも PDF にも効かない（`mdv style`・`mdv show --style`・`mdv pdf --style` のどれも `effective:false`・`styleReason:"front-matter"` を返し、画面も PDF も front matter の CSS のまま）。だから、スタイルを決めた・替えた後は `effective` が `true` か、`mdv show <md> --json`（画面は変えない）の `style` が選んだ name かを見る。違えば、人に頼まれたスタイル替えなら md の `css:` の行を Edit で消す。そのあと、見せている最中なら `mdv show <md> --open --json`、PDF なら `mdv pdf` を打ち直す。
- `undecided`＝案件に `styles/*.css` が在るのに、この md のスタイルが決まっていない。`mdv show` は既定の見た目で出して（`shown:true` でも）`styleReason:"undecided"` を返し、`mdv pdf` は `STYLE_UNDECIDED` で止まる。どちらも、返った `styleCandidates`（案件の `styles/` に在る CSS のパス。その案件向けに調整した物）か `styles`（名前の一覧）からその文書に合う物を選び、`mdv style <md> <名前>` で決めてから打ち直す（案件の CSS をパスで当てる時は、`mdv show` か `mdv pdf` に `--style <CSS のパス>`）。黙って既定のまま出さない。

**PDF**

- 出力の既定は md と同じ場所の同名 `.pdf`。スタイルは画面と同じ決まりで選ばれる（`mdv pdf` の JSON は、スタイルの名前が `styleName`、`style` は CSS のパスで既定の時は `null`）。`fresh:false` は、この回に書けておらず前の PDF が残っているだけ＝失敗として扱う。
- 出たら `pages` を見て、PDF のページを自分で読んで全部確かめる（Claude Code なら Read。空いたページ・切れた表・入らなかった画像は JSON では分からない）。人の画面に PDF を開くのは、頼まれた時だけ。
- 画像は md と同じフォルダかその下に置き、相対パスで書く（上のフォルダをまたぐと入らない）。Marp のスライド（`marp: true`）はスライドの PDF になり、スタイルは効かない。

**失敗コード**（`ok:false` の `code`。終了コードは非ゼロ）

| code | 出す | 意味と次の手 |
|---|---|---|
| `USAGE` | show・pdf | 引数の誤り。`error` を読んで直す |
| `NOT_FOUND`／`NOT_MARKDOWN` | show・pdf／pdf | ファイルが無い／`.md`・`.markdown` でない |
| `HEADING_AMBIGUOUS`／`HEADING_NOT_FOUND` | show | 見出しが複数当たった／無い。`candidates` から選び、完全な見出しで打ち直す |
| `BLOCK_NOT_FOUND` | show | その番号のコードブロックが無い。`candidates`（`番号: 先頭の行`）から選ぶ |
| `STYLE_NOT_FOUND` | show・pdf・style | その名前のスタイルが無い・CSS が案件の外。返った `styles` から選ぶ |
| `STYLE_UNDECIDED` | pdf | 上の `undecided`。返った `styleCandidates`（案件の CSS）か `styles` から選び、決めてから `mdv pdf` を打ち直す |
| `STATE_INVALID` | show・pdf・style | `.mdv/state.json` が壊れている・`styles` が `{}` の形でない（mdv は上書きしない）。直すか消す |
| `CONFIG_INVALID` | show・pdf・style | `mdv.config.json` が JSON の `{}` でない（mdv は上書きしない）。直すか消す |
| `CATALOG_INVALID` | show・pdf・style・styles new | スタイルの置き場の `styles.json` が決まった形（`{"名前":{"label":"…","aliases":["…"],"for":"…"}}`）でない。直すか消す |
| `OUTSIDE_PROJECT` | style | `mdv style <フォルダ>` のフォルダが `~/projects/<案件>` の中でない。何も書いていない |
| `OUTPUT_INVALID` | pdf | `-o` が `.pdf` でない・入力の md と同じ。何も書いていない |
| `NO_WINDOW` | show | ウィンドウが開かなかった（開いて 20 秒待っても答えが無い）。もう一度打つ。だめなら `--open`・`--popout`・`--block [n]` を外して打ち、返った `url` を人に渡す（節・ブロックだけでなく文書全体の画面になる、と添える） |
| `SHOW_TIMEOUT` | show | ウィンドウは在るが答えが無い。もう一度打つ |
| `PART_NOT_FOUND` | show | 別ウィンドウがその節・ブロックを見つけられない（前の表示のまま）。md を確かめて打ち直す |
| `BAD_ROOT` | show | `--root` のフォルダにその md が入っていない |
| `BAD_PDF_OPTIONS` | pdf | `--pdf-options` が JSON のファイルのパスでない（JSON の文字列は渡せない） |
| `PDF_FAILED` | pdf | PDF を作れなかった。詳しい理由は標準エラーにだけ出る（`Could not find Chrome (ver. X)` なら `npx puppeteer browsers install chrome@X`） |
| `SHOW_FAILED`／`ERROR` | show／全部 | そのほか。`error` を読む |
