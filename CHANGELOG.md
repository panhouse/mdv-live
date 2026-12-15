# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.7.5] - 2026-12-15

動きを変えずに軽くする直し。

- 開いているフォルダの中で、どのウィンドウも開いていないファイルが変わっても、中身を描き直さない。大きな md を何度も保存する時や、バイナリが書き換わる時のメモリと CPU が減る。開いているファイルは今までどおりその場で更新され、未読の印と差分も今までどおり。
- 画面が毎回読んでいた使っていない部品（html2pdf・約 946KB）を外した。PDF はこれまでどおりサーバーで作る。
- `mdv --version`・`mdv -l` などが Marp の部品とサーバーを読まずに動き、すぐ返る。Marp・サーバー・PDF の部品は、そのコマンドが使う時だけ読む。
- `mdv show` で開く見せる画面が、差分（`/api/diff`）をサーバーに聞かなくなった。
- `mdv --depth 0`（と `mdv.config.json` の `"depth": 0`）が、既定の深さ 3 に戻っていたのを直した。0 なら開いたフォルダの直下だけを見張る。
- Marp を描き直すたびに、ナビのドラッグ用のマウスの受け手が増え続けていたのを直した。

## [0.7.4] - 2026-12-15

データを黙って消す・壊す動きを止める直し。画面の機能は今のまま。

- 表示する md・Marp・HTML の中のスクリプトが、ビューアーの書き込みの口（削除・保存・移動）を打てないようにした。前は md の `<img onerror>` や `javascript:` のリンク、プレビューした HTML の `<script>` が、同じ origin のままファイルを消せた。md と Marp の HTML は、画面に入れる前に `<script>`・`<base>`・`on…` 属性・フォームの送り先と、URL を取る属性（`href`・`src` 等）のうち `javascript:` で始まる物を落とす（本体・別ウィンドウ・発表者ビュー）。`javascript:` の字を含むだけの文（入力欄の値など）は残す。iframe の `srcdoc` は残し、その iframe をスクリプトの動かない sandbox に入れる。このため `srcdoc` の中から同じフォルダの画像（`/raw/` の下）は読み込めない。HTML・SVG・XML のファイルは `/raw/` から別の origin（CSP の sandbox）で配る。プレビューの HTML の中のスクリプトは今までどおり動くが、同じフォルダの他のファイルを `fetch` で読む事はできなくなった。HTML プレビューの印刷は、別のタブで開いて印刷する形にした。
- 開いているフォルダそのもの（`.`）の削除・移動を断る（`ROOT_FORBIDDEN`）。前はフォルダごと消えた。
- 既に在る名前への移動・アップロードを断る（`ALREADY_EXISTS`）。前は元のファイルが黙って置き換わった。大文字小文字だけの名前の変更は通る。
- 既に在るバイナリのファイル（PDF・Office・画像、中身に NUL を含む物）への文字の保存を断る（`NOT_TEXT_FILE`）。md やテキストの保存と新しいファイルの作成は今までどおり。
- `mdv -l`／`mdv -k` は、待ち受けているポートの `/api/info` が MDV として答えたプロセスだけを数える。前はコマンド行に `mdv` の字を含むだけの別の node（`mdv-tools` の下のサーバー等）も止めた。
- 範囲つきのダウンロード（動画の再生）で、読めないファイルを頼まれてもサーバーが落ちない。
- 見張りの除外を、ツリーと同じ1つの一覧にし、開いたフォルダより下の名前ごとに当てる。前は開いたフォルダのパスに `.claude`・`build`・`dist` 等を含むと中の全部の変更が画面に届かず、`building.md` のような名前も届かなかった。
- タブを閉じた後、閉じたファイルの変更が残ったタブ（画像・PDF 等）に描かれていたのを直した。受けた更新はそのタブのファイルの物だけを描き、閉じた後は表示中のファイルを見張り直す。

## [0.7.3] - 2026-12-15

- Marp のスライド（前文 `marp: true`）にも、選んだスタイルが効くようにした。スタイルの台帳 `styles.json` で `"slides": true` を付けたスタイル（スライド用）だけが Marp に効き、画面と PDF（`mdv pdf`・画面の PDF ボタン）の両方で、スライド自身のテーマの後ろに足される（前は Marp にはどのスタイルも当たらず、手順書どおりの AI は素の Marp の見た目しか出せなかった）。
- スライド用でないスタイル（文書のスタイル）を決めた Marp は今までどおり Marp のテーマのままで、`mdv style/show/pdf --json` に `effective:false`・`styleIgnored:"not-slide-style"` が返る。スライド用のスタイルを決めた普通の md は標準の見た目のままで、`styleIgnored:"slide-style"` が返る。スタイルを決めていない Marp は前と同じ（CSS も marp-cli に渡す物も同一）。
- Marp にも `mdv pdf --style` で決めたスタイルを覚えるようにした（前は Marp だけ覚えなかった）。
- `mdv styles new <名前> --from <元> --slides` でスライド用のスタイルを作れる（スライド用のスタイルから写すと、`--slides` が無くてもスライド用）。`mdv styles --json` の各項目に `slides` を足した。サンプル `src/styles/slides.example.css` を足した。
- 開いている Marp のスタイルを替える・CSS を直すと、画面がその場で追従する。
- Marp の PDF で `mdv pdf --json` の `pages` が null になっていたのを直した（marp-cli の PDF はページの情報を圧縮した塊に入れていて、数えられていなかった）。
- `docs/agent.md`・README を新しい動きに合わせた。

## [0.7.2] - 2026-12-15

- `mdv -k <PID>` は、`mdv -l` に出る MDV サーバーの PID だけを止めるようにした。それ以外の番号は止めず、理由を出して終了コード 1 で返す（前は相手を確かめずにどのプロセスでも止めていた）。
- README の `curl -fsSL …/setup-macos-app.sh | bash` が、パイプで流すとスクリプトの場所が分からず package.json を読めずに落ちていたのを直した。パイプの時は `npm root -g` の mdv-live を使い、入っていなければ入れ方を出して止まる。

## [0.7.1] - 2026-12-15

- README を 0.7.0 の使い方に合わせた。先頭を「Claude Code（や Codex）に頼むだけ」にし、貼る一言は `mdv --help` から同梱の `docs/agent.md` を毎回読む短い SKILL.md を置く形にした（写しが古いまま残らない）。コマンドの説明は後ろの早見にまとめ、今の `mdv style`／`mdv styles new`／`mdv show --popout`／`mdv pdf` と、入れた直後のスタイルは `default`（標準）だけである事に合わせた。

- 点検（Astra・Carbon）を受けて README の初回設定を直した：前提（Node.js 18 以上・npm）を先頭に、入れ方は `npm install -g mdv-live@latest`、貼る一言は AI に SKILL.md を作らせる形（OS を問わない）にし、既に在る SKILL.md の扱い（入口が在れば何もしない／0.7.0 以前の丸写しは `SKILL.md.bak` に退避して置き換える／自分の決まりは残して2行を足す）・古い mdv の入れ直し・Codex の置き場（`~/.agents/skills/mdv/SKILL.md`）を書いた。`docs/agent.md` は、合うスタイルが無い時に `mdv styles new` で作る手順とサンプル CSS の場所、最低版 0.7.0、`SERVER_CHANGED`・`READ_FAILED`、`server` の中身、md や設定ファイルを人の了承なしに直さない・消さない事に合わせた。`mdv --help` の使い方と例は `show`／`pdf`／`style` を主にし、入れた直後でも動く例にした（コードの変更はヘルプの文だけ）。README の細目（`npm install -g mdv-live --include=optional`・`mdv -k` の例・校閲ボタンの説明・PDF の設定の探す順・スタイルの効く順）も実装に合わせた。

- 要る Node.js を 22.12 以上にした（PDF を作る puppeteer 26 が求める。Node 20 は 2026-04 に保守終了）。CI も Node 22 で回す。
- 依存を上げ、`npm audit --omit=dev` を 0 件に戻した（express 4.22.3・qs、overrides で PDF 用の puppeteer-core を 26 系に、KaTeX を 0.19 系にそろえた）。

## [0.7.0] - 2026-12-15

0.6.17（npm の前の公開版）からのまとめ。細目は下の 0.6.18〜0.6.45 の各項。

- AI（Claude Code・Codex）が相手にスタイルつきの md を見せる道具に寄せた：`mdv show`（見せる画面・`--heading`／`--block` の別ウィンドウ・`--url-only`）、`mdv style`／`mdv styles`（前文・案件・既定の順でスタイルを決める）、`mdv pdf`。結果は `--json` で返す。
- AI 向けの使い方を `docs/agent.md` に置き、`mdv --help` からその場所を出す。
- 見せる画面の安全：別の案件・別のサーバーのファイルを出さない、接続先が変わったら書き込みを止める、Marp のスピーカーノートを相手に出さない。
- md の CSS は文書の枠の中にだけ効く（本文の `<style>`・`@import`・`position:fixed` も含む）。
- 案件の境：リンク越しに別の案件の設定・PDF・CSS を読み書きしない。
- `mdv show` で立てたサーバーは、変更の見張りの準備ができてから返る（直後の書き換えが画面に届く）。

## 0.6.45

- 0.7.0 の前の最後の点検（Astra）の5件を、公開版と同じ動きに戻すか仕掛けを外して直した。NFC と NFD の名前を同じファイルと見て照らすのを macOS だけにした（ほかの OS では別のファイルなので、別のファイルの中身が画面に届いていた。0.6.37 と同じ完全一致に戻す）。`mdv show` が立てたサーバーの見張りの準備を待つ間に、そのポートが別のサーバー（`serverId` が違う）に替わったら、表示を頼まず `SERVER_CHANGED` で失敗する（別の案件を出して `shown:true` を返していた）。`mdv pdf --style … --pdf-options <案件の外>` の `OUTSIDE_PROJECT` を、スタイルを覚える前に判定する（拒否したのに `.mdv/state.json` を書き換えていた）。見張りの深さ（`depth`）より下の md には `watchReady:false` と `watchReason:"depth"` を返す（見張っていないのに `true` を返していた。`/api/info` が `depth` を言う）。HTML の属性の値の中の `<h1>` を見出しと数えない（`--block` が `BLOCK_NOT_FOUND` になっていた）。

## 0.6.44

- 空きポートの判定を、127.0.0.1 と全部の宛先の両方で listen できる時だけ「空き」にした。macOS では、別のプロセスが全部の宛先で持っているポートでも 127.0.0.1 の listen が通り、判定の試験が Mac でだけ落ちていた。

## [0.6.43] - 2026-12-15

### Fixed

- `mdv show` でサーバーを新しく立てた直後に md を直すと、その直しが画面に届かない事があった（遅れでなく失われる。AI が「見せてすぐ直す」時の穴）→ サーバーの `/api/info` がファイルの見張りの最初の走査の終わりを `watching` で言い、`mdv show` はサーバーを新しく立てた時だけ、それが `true` になるまで最大 10 秒待ってから返す。JSON に `watchReady`（`true`／10 秒で終わらなければ `false`）を入れる。動いているサーバーを使う時は待たない。サーバーの起動（listen）は待たせない（大きなフォルダでは走査に数分かかる）。同じ原因で GitHub Actions の「Unit / API tests」が 0.6.35 からほぼ毎回赤だった（試験がサーバーを立てた直後、走査の前に md を書いていた）→ `createMdvServer()` が走査の終わりを `watching`（Promise）で返し、試験のサーバー（`tests/helpers/server.js`）はそれを待つ。同じ赤は 0.6.34 でも出る＝0.6.35 のスタイルの見張りが md の更新を奪っているのではない。

## [0.6.42] - 2026-12-14

### Fixed

- 0.7.0 の前の CLI とサーバーの点検の6件（別の案件を出す・書く・落ちる）。サーバーが動いている番号で2台目の `mdv <フォルダ> --no-browser -p <番号>` を立てると `EADDRINUSE` で落ちていた（空きの判定が `[::]` で listen し、macOS では `127.0.0.1` が使用中でも空きと見ていた）→ サーバーと同じ `127.0.0.1` で判定し、次の番号へ進む（mdv 以外が使う番号での `mdv show` も同じ）。CSS の隣の `pdf-options-<名前>.json`／`pdf-options.json` が別の案件へのリンクでも使われていた（画面の PDF のボタンも）、`mdv pdf --pdf-options` に案件の境の検査が無かった → どちらも案件かスタイルの置き場の中だけ（外は `STYLE_NOT_FOUND`／`OUTSIDE_PROJECT`）。案件 A の中の別の案件 B へのリンク越しの md に、`mdv show` が B 全体のサーバーを立て、`mdv pdf` が B の PDF を上書きし、`mdv style` が A の設定として成功していた／別の案件へのリンクの下のサブフォルダで `mdv style`・`mdv pdf --style` が B に `.mdv/state.json` を書いていた → リンクの先が別の案件なら `mdv style`・`mdv show`・`mdv pdf` は `OUTSIDE_PROJECT` で何もしない（実体のパスで打ち直す）。`~/projects` 自体がリンクの環境で `mdv style <フォルダ>` が常に `OUTSIDE_PROJECT`、`mdv style <md>` で決めたスタイルが `mdv show` で外れていた → リンクの先のパスも同じ案件と見る。HTML の見出し（表紙の `<div><h1>…</h1></div>`）を含む md で `--heading … --popout`（`--url-only` も）が開けない URL を返していた → 見出しの道筋に HTML の見出しも数える（別ウィンドウが DOM の見出しを全部数えるのに合わせる。`--heading` の候補には入れない）。

## [0.6.41] - 2026-12-14

### Fixed

- 0.7.0 の前の画面の点検（Carbon）の6件。見せる画面と別ウィンドウで、Mermaid の図のリンク（`click N "/B/x.md"`＝SVG の `xlink:href`）が止まらず別の案件のファイルとファイル一覧が出ていた → `xlink:href` と `<area href>` も同じく止める。見せる画面で Marp のスライドの発表者ツール（ボタンと P）が開き、スピーカーノートが出ていた → 見せる画面にはボタンを出さず、P も効かない。普通の画面で「接続先が変わりました」の後、⌘E の自動保存が別の案件の同じ名前の md を上書きし、左の一覧から別の案件のファイルが開き、帯が上の操作の列を隠していた → その画面からはサーバーに何も頼まない（保存・ファイル・一覧・アップロード・停止）・帯の分だけ画面を下げる。帯が出る前の数秒の保存も、画面からの書き込み（保存・削除・フォルダ作成・移動・アップロード・ノート）に最初に受け取ったサーバーの印（`X-Mdv-Server`）を付け、サーバーは自分の印と違えば何も書かずに 409 `SERVER_CHANGED` を返し、画面はそれで帯を出す（印の無い頼み＝CLI と読むだけの頼みは今のまま）。見せる画面で罫線の構成図（箱と矢印の図）が木として折り返され、右が切れて横にも送れなかった → 字の後ろにも罫線のある図は折り返さず横に送る（別ウィンドウは窓の幅に縮める）。macOS の濁点つきのファイル名（NFD）を `mdv show` で開くと書き換えに追従しなかった → 見張りのパスを NFC でそろえて照らす。Marp のスライドに `mdv show --heading … --popout` を打つと、体裁の崩れた1枚だけの別ウィンドウで成功を返していた → `USAGE` で失敗し `--open` を案内する（スライドの節は別ウィンドウで正しく出せないため、出さずに止めるのが一番簡単）。

## [0.6.39] - 2026-12-14

### Fixed

- 通常画面・見せる画面・別ウィンドウで、本文の `<style>`、`@layer` などの宣言直後の規則、固定配置が文書の枠を越えて操作や警告を隠す問題を修正。画面では `@import` を除き、PDF の処理は維持。`mdv styles new --from` でも `標準` と CSS パスを使えるようにし、`mdv --help` から CSS 編集時の注意をまとめた同梱ガイドへ案内する。

## [0.6.37] - 2026-12-14

### Fixed

- 0.7.0 の前の最後の点検の6件（別の案件を出す・失敗しながら書く・案内どおりで失敗する）。`mdv show --popout --url-only` が返した URL を後から開くと（初めの表示・再読み込み）、同じ番号に立った別のフォルダの mdv の同じ名前のファイルが出ていた → URL に発行したサーバーの印（`sid`）を入れ、開いた先のサーバーと違えば何も読まずに「接続先が変わりました」で止まる。`mdv style <フォルダ> --unset`（と `<名前>`）が `STYLE_NOT_FOUND` を返しながら `mdv.config.json` を消す・書き換えていた → 書いた後の答えを先に出し、失敗なら何も書かない。案件フォルダへのリンク越しの `mdv show --style` が、リンク先（別の案件）の `.mdv/state.json` を書いていた → `mdv style` と同じく、渡されたままのパスで判定して `OUTSIDE_PROJECT`。スタイルの置き場の `styles.json` が壊れていて `mdv style <md> <CSS>`（と `--unset`）が `CATALOG_INVALID` で失敗しても、`.mdv/state.json` は書き換わっていた → 失敗なら何も書かない。同じ見出しが2つある時、その下のコードブロックの `--popout --block n`（`--url-only` も）が開けない URL で成功を返していた → 別ウィンドウはブロックを見出しの道筋で探すため指せない＝`HEADING_AMBIGUOUS` で失敗を返す（URL の形は変えない）。`docs/agent.md` の `NO_WINDOW` の直し方に従うと `USAGE` になっていた → `--block`・`--url-only` も外すと書く。

## [0.6.36] - 2026-12-14

### Added

- `mdv show <md> --heading <見出し> [--block n] --popout --url-only`：ウィンドウを開かず・開いている画面にも送らず、節（コードブロック）の別ウィンドウの URL（`--popout` が開く物と同じ・リンクの止めと接続先の見張りつき）を JSON の `url` で返す（`status:"url"`・`shown:false`）。Codex・ChatGPT のアプリ内のブラウザ（1枚）では `--popout` が右側に出ず Chrome に出ていた → この URL を新しいタブで開けば「全体のタブ＋節のタブ」の2つで使える。`--popout` なしで付けると誤り（`USAGE`）。既定の `--popout` は変えない。

## [0.6.35] - 2026-12-14

### Fixed

- 見せる画面（`?view=present`・Pop out のウィンドウ）と節の別ウィンドウが、別の案件を出さない・PDF と同じ見た目で読める形にする（2026-12-14 の点検の画面側）。同じ番号で別のフォルダの mdv が立つと、再接続で同じ名前の別の会社のファイルに切り替わっていた → サーバーが接続のたびにフォルダの指紋（`{type:'server', id}`・`/api/info` の `serverId`）を言い、画面は最初の指紋と違えば描き直さずに止まって「接続先が変わりました」とだけ出す（同じフォルダの立て直しはそのまま追従）。`createMdvServer().stop()` は開いている画面が在っても終わる。見せる画面と別ウィンドウのリンクは、同じサーバーへの移動（相対・`/…`・`http://localhost:<番号>/…`）を止め、外のサイトは新しいタブで開く。前文の `css:` を別の CSS に替えた後・使っている CSS を消して戻した後・`~/.mdv/styles`（`$MDV_STYLES_DIR`）をサーバーの起動後に作った時も、開いている画面がスタイルの編集に追従する（md そのものと、消えた CSS と、まだ無いスタイルの置き場も見張る）。スタイルの `html {}`（契約書の明朝・字の大きさ）が画面の文書の枠に効いていなかった → `html`／`:root`／`body` で始まる指定を文書の枠に当てる（画面の帯と左の一覧は変えない）。見せる画面と別ウィンドウだけ（`@media screen`・PDF は変えない）で、本文 18px・表とコード 16px 以上（広いコードは 16px より縮めずに折り返す）、本文の幅は約 46em で中央、h2 は本文の 1.2 倍で上の余白を下より広く一定に、題の字間は詰める（契約書の 0.4em で「A I」が離れていた）、表の見出しは薄い紺の地に紺の太字で左揃え、2 行までの表は縞を消す。

## [0.6.34] - 2026-12-14

### Fixed

- 別の案件を書き換える・失敗しながら消す・落ちるの直し（0.6.29 の点検の残り）。案件フォルダへのリンク越しの `mdv style <md> <名前>`／`--unset` が、リンク先（別の案件）の `.mdv/state.json` を書き換えていた → `OUTSIDE_PROJECT` で何も書かない。`mdv.config.json` の `pdfOptions` と前文の `pdf-options:` に案件の境の検査が無く、別の案件の PDF の設定（ヘッダー・フッター）を拾えた → CSS と同じく案件かスタイルの置き場の中だけ（外は `STYLE_NOT_FOUND`）。`mdv style <md> --unset`／`<名前>` が失敗を返しながら `.mdv/state.json` を消す・書き換えていた → 先に答えを出し、失敗なら何も書かない（`mdv show/pdf --style` も同じ）。`undecided` の時の `mdv style` の JSON のキーを `candidates` から `styleCandidates`（`mdv show`・`mdv pdf` と同じ）にし、Marp のスライドは `undecided` にしない（`mdv pdf` が止めていた）。読めない `styles/` フォルダで例外が出てサーバーと見張りが止まっていた → `STYLES_UNREADABLE` を返す。サンドボックス（Codex の workspace-write）がポートの listen を止めた時の `mdv show` が「no free port」だった → `SERVER_START_DENIED` と「枠の外でサーバーを立てる」案内。`docs/agent.md` を、見せる前にスタイルを決める順・`effective` の見方・`undecided` の解き方・今の表示と終わり方・全部の失敗コードに直し、人向けの画面の説明を外す。

## [0.6.32] - 2026-12-14

### Fixed

- 見せる画面（`?view=present`）と別ウィンドウ＝相手が会議室のモニターで読む所を、A4 の PDF 向けのスタイル（提案書・契約書）のままにしない。画面だけ（`@media screen`・PDF は今のまま＝ページ割りは変わらない）で、表の字を 15px 以上・コードの字を 14px 以上にし、黒いコードブロックを薄いグレー地に濃い字にする。スタイルが付いている時は、画面の側の見出しの下線（PDF に無い）を消す。幅が足りない広いコードブロック（ロジックツリー）は、字を少し縮めて（12px まで）収まらなければ、元の大きさのまま折り返す（横送りにしない）。木は枝の記号を左の列に残し、折り返した字は枝の右にそろえる。別ウィンドウも同じ形にする。スタイルを替えた時は、替える前に画面の一番上に見えていた段落・見出しが、替えた後も同じ高さに来るように戻す（scrollTop の数でなく要素で）。
- 画面側のエラーコードの写し（`src/static/lib/errorCodes.js`）に `OUTPUT_INVALID`・`CATALOG_INVALID` を足し、サーバー側の `ERROR_STATUS`（#43）とそろえる。

## [0.6.31] - 2026-12-14

### Fixed

- 消える・混ざる・落ちるの直し（0.6.29 の点検で見つかった物）。`mdv pdf/convert -o` に入力の md や `.css`・`mdv.config.json` など PDF でないパスを渡すと、成功のまま元のファイルが PDF に置き換わっていた → `.pdf` 以外と入力と同じパスは `OUTPUT_INVALID` で何も書かない。`mdv style <フォルダ> --unset`（と名前の指定）が、壊れた `.mdv/state.json` で `STATE_INVALID`「何も書いていない」と返しながら `mdv.config.json` を消す・書き換えていた → 先に全部を読んで確かめてから書く。`.mdv/state.json` の `styles` が `{}` の形でない時に黙って捨てる・覚えたと返して保存しない → `STATE_INVALID` で止めて元を残す。`~/projects` のような共通の親フォルダから配信すると、画面だけが案件の外（親）の `mdv.config.json` と CSS を拾い、別の案件のスタイルが付いていた → 案件（`~/projects/<案件>`・git の root）の md は画面も `mdv pdf` と同じく案件の中で止める（案件でも git でもない普通のフォルダを親から配信した時は今までどおり親の設定を使う）。BOM 付きの md で前文が本文に出て、前文の `css:` が効かなかった。スタイルの置き場の `styles.json` の形が違う（`aliases` が配列でない等）とサーバーごと落ちていた → `CATALOG_INVALID` を返してサーバーは動き続ける。`docs/agent.md` のとおりに打って失敗していた所：`mdv styles` に出る既定の呼び名「標準」と `/` を含む呼び名で選べなかった、壊れた `state.json` で `mdv show` だけ `STYLE_NOT_FOUND` を返していた（`STATE_INVALID` にそろえる）、`HEADING_AMBIGUOUS` の候補（`A > 概要`）を `--heading` に渡すと `HEADING_NOT_FOUND`（`--popout` で受ける）、`--popout --block 2` が `block.index:1` を返していた。使い回したサーバーがスタイルを別の置き場から探している時は `mdv show --json` に `warning` を出す。`docs/agent.md` を実際の動きに合わせる（前文の `css:` は `--style` より勝つ・`mdv style <フォルダ>` は `~/projects` の案件の中だけ）。

## [0.6.29] - 2026-12-14

### Fixed

- 開いている画面（普通の画面・見せる画面 `?view=present`・別ウィンドウ）が、スタイルの変更にその場で追従しなかった（次に描き直すまで前の CSS のまま）。`mdv style`／`mdv show --style`／`--unset`（`.mdv/state.json`）、`mdv.config.json`、使っている CSS、スタイルの置き場（`MDV_STYLES_DIR`・`~/.mdv/styles`）を見張り、スタイルが本当に変わった md を開いている画面にだけ知らせて CSS だけ差し替える（文書は描き直さず、スクロール位置はそのまま）。あわせて `mdv convert` が `mdv.config.json` の `css` の名前・呼び名・`default`（`mdv style <フォルダ> report` が書く形）をパスと見て STYLE_NOT_FOUND になっていたのを直し、`mdv pdf` と同じく名前として解く。

## [0.6.28] - 2026-12-14

### Added

- `mdv style` と `mdv styles new`：スタイルは Claude Code が1行で決める（画面の Style 欄の代わり）。`mdv style <file.md>` で今効いているスタイルと理由（front-matter／remembered／mdv.config.json／default／undecided）を JSON 1行で返す。`mdv style <file.md> <名前|呼び名|CSS|default>` はそのファイルに覚える（`mdv show --style` と同じ処理）。前文の `css:` が勝つ時は `effective:false` で返す。`mdv style <フォルダ> <名前>` はそのフォルダの `mdv.config.json` の `css` に書く（ほかのキーは残す・~/projects の案件の中だけ）。`--unset` で外す。`mdv styles new <名前> --from <元>` は元の CSS と対の pdf-options を写して新しいスタイルを作る（同じ名前・呼び名があれば上書きせず止める）。壊れた `mdv.config.json`・`.mdv/state.json`・`styles.json` は上書きせずエラーの code で返す。

### Fixed

- 前文に `css:` が在る md に `mdv show --style X`／`mdv pdf --style X` を打つと、画面は前文のままなのに `styleReason:"option"` と返り、PDF は X で出ていた（画面と PDF が食い違う）。効き方の順を1つ（前文＞覚えた物＞mdv.config.json＞既定）にそろえ、show・pdf・style の3つが同じ処理で覚えて答える。前文が勝つ時は `effective:false`・`styleReason:"front-matter"` を返し、PDF も前文の CSS で出す。
- `.mdv` や `state.json` がリンクの時・読めない時は、空と見なして書き直さずエラー（STATE_INVALID）にする。
- `mdv pdf` と画面の PDF ボタン：md の前文の `document_title`（PDF の題名）と `page_media_type: print`（長い表の見出しの行をページごとに繰り返す）が 0.6.20 から PDF に届いていなかった（題名が一時ファイルの URL になり、表は2ページ目から見出しなし）→ この2つだけ届ける（#37）。
- `mdv pdf -h` の説明を今の順に直す（前文の `css:` が先・`--style` は `.mdv/state.json` に覚える）。

## [0.6.27] - 2026-12-14

### Removed

- 普通の画面：上の帯の Style ボタンと、その欄（CSS・PDF options のパス入力・Apply・Clear）をなくす。文書のスタイルを決めるのは Claude Code だけ（`mdv show/pdf --style`、md の前文 `css:`、`mdv.config.json` の `css`）。前にこの欄で入れたパスがブラウザに残っていても、もう画面にも PDF にも効かない。画面のスタイルと PDF ボタンは今までどおり文書のスタイルに従う。

### Changed

- `mdv.config.json` に `pdfOptions` だけ（`css` なし）を書いた時も、画面の PDF ボタンと `mdv pdf` がその PDF options を使う（今までは画面では Style 欄を通してだけ効いていた）。

## [0.6.26] - 2026-12-14

### Changed

- 普通の画面：上の帯の「別ウィンドウ」ボタンの字を「Pop out」にする（Edit・PDF・Style・Review と同じ英語にそろえる）。

## [0.6.25] - 2026-12-14

### Fixed

- 普通の画面：ウィンドウを細くすると上の帯の右（Review・検索・Connected）が切れていた（幅 800 で中身 847px＞帯 514px）→ 収まらないボタンは2行目に折り返す。

## [0.6.24] - 2026-12-14

### Changed

- 普通の画面：開いているファイルが1つの時に上の帯の真ん中へ出していたファイル名を出さない。名前はウィンドウの題（ブラウザのタブ）に出る。
- 普通の画面：コードブロックと見出しにマウスを乗せると出ていた「別ウィンドウで開く」ボタンをやめ、上の帯に「別ウィンドウ」ボタンを1つ置く。押すと、今のページを丸ごと見せる画面（中身だけ・ファイルの変更に追従）で別ウィンドウに開く。同じファイルは同じウィンドウを使い回す。`mdv show --popout`（節・コードブロックだけの別ウィンドウ）は CLI から使える。

## [0.6.23] - 2026-12-14

### Changed

- 見せる画面（`?view=present`）：上の帯（テーマの切り替え・PDF ボタン・ファイル名）も出さない。ファイル名はウィンドウの題に出る。見た目はスタイル、PDF は `mdv pdf` で決まる。
- 別ウィンドウ（`--popout`・`--block`）：上の帯（ファイル名・更新の時刻・追従の点・「幅に合わせる」）を出さない。中身だけを出す。幅に合わせるのは常に入（前に切った設定が残っていても効く）。

## [0.6.22] - 2026-12-14

### Fixed

- 別ウィンドウ（`--popout`・コードブロック）：「幅に合わせる」が入でも、ウィンドウを細くすると字が縮まずツリーの右が切れていた（幅 430 で中身 489px＞箱 402px）。highlight.js がコードを自分で横に動く箱にしていたため（0.6.20 で見せる画面について直した物と同じ）→ コードの箱をはみ出させて、縮める量を正しく測る。

## [0.6.21] - 2026-12-14

### Fixed — dogfood（0.6.20 を実の CLI と画面で通した）

- `mdv pdf`（と普通の画面の PDF ボタン）：ページより横に長いコードブロック（罫線のツリー）の右が PDF で切れていた（文字は PDF の中に在るが見えない）→ 見せる画面と同じく、字を縮めてページの幅に収める。収まるブロックの字はそのまま。
- 見せる画面：文書のスタイルの `<style>` に `data-path`（フォルダ名入りのパス）が付いていた（画面には出ないが DOM に残る）→ 付けない。

## [0.6.20] - 2026-12-14

### Fixed — 点検（Astra 2回目）と dogfood で見つかった物

- 見せる画面：B の文書を出す時、A の CSS を先に外してから B の CSS を取りに行く（B の CSS が遅い・読めない時も A の顧客名が残らない）。
- 見せる画面：遅れて届いた A の読み直しを、B を出した後の画面に描かない。ファイルを空にした時も空として描いてから shown を返す。
- 見せる画面：ファイル名のツールチップに相対パス（フォルダ名）を出さない。⌘E（原文の表示・編集）は効かない（Marp のノート・前文が出ない）。
- 見せる画面：highlight.js がコードを自分で横に動く箱にしていたため、幅の狭い窓で横長のツリーの右が切れていた（字を縮める処理が「入っている」と測っていた）→ コードの箱をはみ出させて、字を縮める。
- `mdv show` が見せる画面・別ウィンドウを開く時は、macOS では Chrome のアプリの窓（タブもアドレスバーも無い）。普段のブラウザのタブに出ると、ほかのタブとフォルダ名入りの URL が画面共有に映った。
- 別ウィンドウ：URL に中身を入れない（120 行の罫線のツリーで URL が 16KB を超え、431 で白い窓になっていた）。追従は「同じ中身」「1つだけの節」「同じ位置で頭の行が同じ」の確かな時だけ（似ているだけの別のブロックに替わらない）。`--block N` を打ち直した時は今の N 番目を出す。
- 前文：日本語の鍵（`顧客: A社`）も前文として外す。`---` で挟んだ見出し・箇条・行は、YAML の対応表として読めなければ本文として出す。PDF も同じ判定（md-to-pdf に渡す前に前文を外す）。
- スタイル：md の前文に `css:` があれば、覚えたスタイルより前文（同じパスに作り直した別の文書が前のスタイルを着ない）。`--style` の明示が一番強いのは同じ。
- スタイル：`.mdv/state.json` が壊れている時は上書きせず `STATE_INVALID` で止める。`--style <CSS のパス>` も案件の中・スタイルのフォルダの中の物だけ（外の物は失敗し、覚えない）。
- 普通の画面：案件のフォルダでも git でもない所で、開いたフォルダの `mdv.config.json` の CSS が下のフォルダの文書に効かなくなっていた → 開いたフォルダまで探す（0.6.18 までと同じ）。
- Marp の `--heading`：画面もそのスライドの中だけで探す（同じ字の HTML の `<h1>` が前のスライドに在っても、md の見出しのスライドへ）。
- `mdv show` は 0.6.19 より古いサーバーを使い回さない（新しいサーバーを起こす。古いサーバーは止めない）。

## [0.6.19] - 2026-12-14

### Changed — 見せる画面（`mdv show` が開く画面）を相手に見せる専用に

- 文書を真ん中に置き、横幅をウィンドウに合わせて広く使う（スタイルの最大幅より画面を優先・最大 1400px）。
- 横に長いコードブロック（罫線のツリー）は折り返さず、枠に合わせて字を縮めて全部見せる（10px より小さくなる時だけ横に動かせる）。
- 「Connected」などの接続の表示・サイドバーの開閉ボタンを出さない。
- ファイルの一覧は**読み込みもしない**（隠すだけだと開発者ツールで名前が見えた）。⌘B・⌘K の検索・別ファイルへのリンク・未読の印も閉じる。
  変更の確認モードの表示（削除した行の取り消し線）と Marp の発表者ノートも出さない（ノートは DOM にも作らない）。1度に1つの文書だけ（前のファイル名を残さない）。
- ブラウザに残った Style パネルの値は見せる画面では使わない（文書のスタイルを必ず当てる）。

### Changed — `--style` は md を書き換えない

- `mdv show/pdf --style X` で選んだスタイルは、案件フォルダの `.mdv/state.json`（ファイル→スタイル）に覚える。
  0.6.18 の「前文に `css:` を書く」は廃止（AI が Read した後に md が変わると次の Edit が失敗し、git の差分も汚れた）。人が前文に書いた `css:` は読むだけ。
- 決まり：`--style` で覚えた物 → 前文の `css:` → `mdv.config.json` → 既定。`--style` が `mdv.config.json` に勝つ（画面も同じ。設定の CSS を Style パネルに写すのをやめた）。
- 当てる CSS は、実体のパスが案件（またはサーバーのフォルダ）かスタイルのフォルダの中の物だけ（リンクや `../..` で外の CSS を読まない）。

### Added

- `mdv show --popout --block [n]`：コードブロック1つを別ウィンドウに（`--heading` があればその節の n 番目、無ければファイルの n 番目。番号なし＝1）。
  別ウィンドウは「幅に合わせる」が既定で入、文書のスタイルも当たる。上の帯にはファイル名だけ（フォルダ名を出さない）。
- `mdv show` の JSON に `shown: true|false`。スタイルが決まらない・見つからない時の JSON（show も pdf も）に、選べる一覧 `styles`（name・label・for）。
- `mdv pdf --json` は失敗の時も必ず `{ok:false, code, error}`（`NOT_FOUND`・`NOT_MARKDOWN`・`STYLE_NOT_FOUND`・`BAD_PDF_OPTIONS`・`PDF_FAILED`）。失敗した回は `fresh:false`。

### Fixed

- 名前と文字数が同じ別の CSS（A/report.css→B/report.css）に替えても前の CSS が残った → CSS の中身で比べる。
- `mdv show --open` が普通の画面（一覧・タブあり）を使い回した → 見せる画面だけに送る（無ければ見せる画面を開く）。
- 別ウィンドウのコードブロックが、同じ節のブロックの順が入れ替わると別のブロックに替わった → 中身の近さで追い、確かでなければ前の表示を残して知らせる。
- Marp で `--heading` が2枚目以降を指しても1枚目のまま shown → そのスライドへ移る。
- `mdv show` で出す時・別ウィンドウに返事する時は、ファイルを読み直してから shown（消して作り直したファイルも追従し、更新を配る）。
- スタイルが読めない時に画面に絶対パスが出た → 「Style not found」だけ（詳しくは CLI の JSON）。
- スタイル未選択で `styles/` がある時、普通の画面の PDF ボタンが `STYLE_UNDECIDED` で失敗した → 今までどおり印刷に回る。
- 頭が `---` の普通の本文（水平線で挟んだ表）が前文と見なされて消えた → YAML の鍵として読める時だけ前文（`src/rendering/frontMatter.js`）。
- `mdv pdf <.pdf> --style …` が入力の誤りより先にスタイルを覚えに行った → .md でなければ何も書かずに止まる。
- CI は GitHub の実行機のまま（public の repo のため会社の実行機は使わない、を ci.yml に明記）。

## [0.6.18] - 2026-12-14

### Added — 部分を別ウィンドウに取り出す（コードブロック・見出しの節）

- md の各コードブロック（mermaid は除く）の右上と、各見出しの横に、マウスを乗せると出るボタン。
  押すとそのブロック／その見出しから次の同じ深さの見出しまでの節を別ウィンドウ（`/static/popout.html`）で開き、
  **元のファイルが変わると追従**する（自分で WebSocket の `watch` を張るので、本体のウィンドウを閉じても続く）。
  同じ部分をもう一度開くと同じウィンドウが前に出る。「幅に合わせる」で横に長い罫線のツリーを縮めて全体を見られる。
- 部分は「何番目か」でなく**見出しの道筋**（と節の中のブロック）で探し直す（`src/static/lib/blockPopout.js`）。
  上に段落・前文・別のブロックを足しても同じ部分を出し続け、見失った時は別の部分を出さずに最後の表示を残して知らせる。

### Added — `mdv show`：AI が1コマンドで画面に出す（出たことを確かめてから返す）

- `mdv show <file> [--heading 見出し] [--style 名前] [--open | --popout] [--json]`。
  - `--open` が無ければ画面は変えず URL だけ返す（`status:"ready"`）。`--open` で最後に使ったウィンドウ1つに出し（全部は切り替えない）、
    `--popout` で見出しの節を別ウィンドウに出す（開いていれば同じウィンドウを使う）。**画面から「出した」の返事が来て初めて `status:"shown"`**、来なければ非ゼロ。
  - 見出しは完全一致 → 含むものが1つなら採用 → 複数なら `HEADING_AMBIGUOUS`＋候補、無ければ `HEADING_NOT_FOUND`（どちらも画面に触る前に）。
  - サーバーは案件のフォルダ（`~/projects/<番号>_*` → git の root → 親フォルダ）で起こすので、同じ案件の別のフォルダのファイルも同じサーバーで出る。
    返事のできない古いサーバー（`/api/info` の `features` に `show-reply` が無い）は使わない。
  - `--json` の時は、引数の誤りも含めて必ず JSON 1行だけを標準出力に出す。
- `mdv show` が開く画面は**見せる画面**（`?view=present`）：ファイルの一覧（畳んだ状態）・タブの帯・編集やアップロード等のボタンを出さず、
  文書とスタイルだけ。ほかのファイル名・フォルダ名が画面に出ない（画面共有で安全）。一覧はサイドバーのボタン1つで出せる。`mdv <フォルダ>` の画面は今までどおり。
- サーバー側：`POST /api/show`（Origin ガード付き・`requestId` で画面の返事を待つ）、WebSocket の `active`／`show_result`／取り出しウィンドウの `hello`（何を出せているか付き）。

### Added — スタイルは AI がコマンドで選ぶ：`mdv styles`・`--style` を覚える

- `mdv styles [--json]`：選べるスタイルの一覧（名前・呼び名・何の文書向けか・場所）。呼び名と説明はスタイルのフォルダの `styles.json`。
  `--style` は名前でも呼び名（「提案書」「契約書」「1枚」など）でも、CSS のパスでも、`default` でもよい。
- `mdv show --style X`／`mdv pdf --style X` は、そのファイルの前文に `css: X` を書いて覚える（画面には出さない）。
  画面・画面の PDF ボタン・次の `mdv pdf`（指定なし）が同じスタイルを使う。返す JSON に `style` と理由 `styleReason`（option／remembered／mdv.config.json／default）。
- 決まりは1つ（`src/styles/autoStyle.js`）：指定 → 覚えていた物（前文）→ `mdv.config.json` → 既定。案件の `styles/` の CSS は勝手に当てず、
  当てる物が決まらない時は `mdv pdf` が `STYLE_UNDECIDED`＋候補で止まる（黙って既定で出さない）。
- 画面も同じ決まりで CSS を当てる（`GET /api/doc-style`）。Style パネルで指定した時はそれが勝つ。前文は画面に出さない。

### Changed — 開いているファイルが1つの時はタブの帯を出さない

- 1枚だけのタブは切り替え先が無く、本文の上を圧迫するだけだった。2つ目を開くと出る。1つの時に閉じるのは Cmd+W。
  帯を出さない時は、ツールバーの空き（縦幅は増やさない）とウィンドウの題に今のファイル名を出す。
- 同じファイルを同時に2回開こうとした時（ページの `?path=` と `mdv show` が重なった時）に、タブが2つできていたのを直した。

### Added / Changed — `mdv convert` を AI エージェントが1コマンドで使える形に

- 入力を第1引数で渡せる（`mdv convert doc.md`）。`--css` は `--style` の別名。
- `--style <名前>` がプリセットフォルダ（`$MDV_STYLES_DIR` → `~/.mdv/styles`）の CSS を引き、
  組になる `pdf-options-<名前>.json` を自動で当てる（`--pdf-options` の明示が勝つ）。
- `--json`：標準出力に結果を1行の JSON で（`output`・使った `style`/`pdfOptions`・`bytes`・`pages`・`fresh`）。
  `fresh:false` で「前回の PDF が残っているだけ」を見分けられる。
- `--list-styles [--json]`：使えるプリセットの一覧。
- **知らないオプションはエラーに**（`--css` などが黙って無視され、CSS の当たらない PDF ができていた）。
  `--pdf-options` に JSON の文字列を渡した時のエラー文を「ファイルのパスを渡す」と言う形に。

### Security — 待受を 127.0.0.1 に限定（2026-10-24 に main へ入っていた未公開の修正）

- 読み取りの API（`/api/tree`・`/raw`）は Host を見ないため、同じ Wi-Fi の人が配信中のフォルダを一覧・取得できた。
  `server.listen(port, BIND_HOST)`（`src/config/constants.js`）で localhost だけに。

## [0.6.17] - 2026-07-13

### Fixed — Reviewモードの変更ハイライトが数回の編集で消えていた（重大）

同じファイルが**4回書き換わると、それまでの変更ハイライトが丸ごと消えていた**
（ツールバーが「次の変更 ?」／本文のハイライトが全消滅）。mdv の中核ユースケース
（AIエージェントが書き換えた成果物をレビューする）で最も踏みやすい壊れ方だった。

**原因**: `changeJournal` の版キャップ（`JOURNAL_MAX_VERSIONS_PER_FILE`、旧値4）を超えると
`versions.shift()` で**最も古い版から捨てていた**。ところがベースライン（クライアントが
最後に確認した版）こそが最も古い版であり、**守るべきものから先に捨てていた**。
`watcher` は保存のたびに `record()` するため、4回の書き換え（エディタの自動保存なら
数十秒の入力）でベースラインが押し出され、`/api/diff` が `unknown-baseline` を返していた。

**修正**:
- **pin**（`changeJournal.pin()`）を導入。`GET /api/diff?from=<hash>` が届いた版＝
  「クライアントが今ベースラインにしている版」として pin し、**版キャップ・グローバルLRUの
  両方の eviction から除外**する。pin は時間で弱まらず、別の版が pin されるまで保持される
  （recency/touch 方式では、mdv のエディタが編集中に `/api/diff` を止めるため保護が効かない）。
  pin が張られたまま予算超過する場合はメモリ予算を優先（pin をリークの穴にしない）
- `from === currentHash`（まだ変更がない状態）でも pin を張る。フロントの fast path も
  `from` を送るようになり、**Review ON で開いた直後に編集モードへ入っても**ベースラインが残る
- **pin は `markSeen()`（ベースライン採用の唯一の書き込み口）の中で張る**。初見・✓確認・
  差分ゼロの自動採用など**採用経路が複数あり、個別に pin を張るのは必ず忘れる**ため、
  関所を1つにして構造的に取りこぼしを防いだ。フォルダ一括確認だけは明示的に pin を降りる
  （数千ファイルぶんの `/api/diff` が飛ぶため。ただし編集中のアクティブファイルは pin する）
- pin は**パスにつき直近3件の window**（`JOURNAL_PIN_HISTORY_SIZE`）。単一スロットだと、
  新しい版を確認した直後に**飛行中の古いリクエスト**が届いて pin を巻き戻し、同じ症状が再発する
- 版キャップの犠牲者選択を「最古」から「**最新でも pin でもない版のうち、抜け殻（content=null）優先 →
  最も長く未使用のもの**」へ変更（単調増加カウンタで判定。`Date.now()` の ms 同値で
  pin 直後の版が自分自身の犠牲者に選ばれる罠を回避）
- `JOURNAL_MAX_VERSIONS_PER_FILE` 4 → 32

**再発防止**: E2E が全て「編集してから Review を ON」の順で書かれていたため、
実運用の順序（**Review ON のまま繰り返し編集される**）を検証するテストが1本も無く、
このバグがすり抜けていた。その順序の E2E と、版キャップを実際に超える回数を回す
統合テストを追加（版数はハードコードせず定数を import ＝ 将来キャップを変えても空振りしない）。

## [0.6.16] - 2026-07-10

### Added — MarpタブにReviewモード連動の変更スライドドット

- Review ON時、**表示中のスライドが変更行を含むとき**だけ、スライドカウンター横に
  小さな黄ドットを表示（PR #24）。変更行→スライドの対応は `/api/diff` が
  Marpデッキに限り返す `slideRanges`（サーバー側 `parseDeck()` 由来・
  ブラウザでMarpを再パースしない）と純粋関数 `lib/marpDiffMap.js` の交差判定。
  Review OFF・非Marpタブ・変更なしスライドではDOM要素ごと不在（痕跡ゼロ）

### Changed — 内部品質（動作変更なし）

- presenter.html の保存ルーティング（どの窓が保存するか・failover）を
  DOM非依存の純粋モジュール `lib/presenterSaveRouting.js` に抽出し、
  ユニットテストを新設（リポジトリで唯一テストが無かった箇所の解消・PR #23）
- npm audit の全9件（high 3: ws / tmp / express→qs）を解消し **0 vulnerabilities**。
  CIのAuditステップを厳格化（`continue-on-error` 除去・以後は弱点混入でビルド失敗・PR #22）
- エラー応答の `error` キーを恒久公開APIとして宣言（削除待ちの互換シム扱いを終了）
- マージ済みブランチ（ローカル6本・リモート8本）を削除

## [0.6.15] - 2026-07-09

### Fixed — サイドバー幅ドラッグの根本修正（オーナー指摘: 重い・持ちづらい・途中で止まる）

- **Pointer Events + `setPointerCapture` に全面移行**。旧実装は document 全域の
  mousemove/mouseup 頼みで、カーソルが iframe プレビュー（HTML/PDF）に入った瞬間
  イベントが iframe 側に渡りドラッグが黙って死んでいた（「途中で止まる」の正体）。
  capture 中は全ポインタイベントがハンドルに届くため、iframe 上でも
  ウィンドウ外でも追従が切れない。タブ切替等は `window.blur` で確実に終了
- **範囲外カーソルをクランプに変更**。旧実装は `clientX > 500` を「無視」していて、
  最大幅を超えて引いた瞬間に追従が完全停止していた。上限にピン留めして追従を
  維持し、戻した瞬間に即応する。閾値 50/500 は `modules/constants.js` に定数化し、
  保存済みの範囲外幅も読込時に正規化
- **当たり判定を6px→14pxに拡大**（「持ちづらい」対策）。見た目は6pxのまま、
  透明な ::after をコンテンツ側にのみ延ばす（ツリーのスクロールバーを侵食しない）。
  `touch-action: none` 付与でタッチドラッグにも対応
- **ドラッグ中はコンテンツペインの pointer-events を遮断**し、Marp ズームの
  ResizeObserver 再適用はドラッグ終了時の1回に集約（「重い」対策）。
  終了は `mdv:sidebar-resize-end` イベントで明示配線
- 複数ポインタ（マルチタッチ）が進行中のドラッグを乗っ取れないよう
  pointerId でフィルタ

## [0.6.14] - 2026-07-06

### Changed — 校閲ボタン群の再配置とガタつき解消（オーナー指摘3点）

- 「変更 N」「✓ 確認」を Edit/PDF の間から **Review ボタンの直右**に移動
- 「変更 N」→「**次の変更 N**」に改名（クリック＝次の変更へジャンプ、を名前で言う）
- Review ON 中は両ボタンを**常時表示**に変更し、対象がないタブでは
  グレーアウト（disabled）で示す方式に。タブ切替や差分の出現・解消で
  ボタンが出たり消えたりして後続の PDF/Style/検索がガタガタ動くのを解消
  （非表示になるのは Review OFF のときだけ）

## [0.6.13] - 2026-07-06

### Changed

- Review ボタンにアイコン（目・Heroicons outline）を追加（オーナー指摘）。
  ツールバーで唯一アイコンが無いボタンだったのを Edit/PDF/Style と統一

## [0.6.12] - 2026-07-06

### Changed — 「Review」ボタン1つに統一（Wordの校閲タブ方式・オーナー指示）

ツールバー（Edit/PDF/Styleの右）に常設の **Review** ボタンを追加し、
検収UI全体をこの1つで ON/OFF する方式に変更:

- **OFF（既定）**: 完全に素のビューア。未読●・件数・変更ボタン・
  ハイライト・取り消し線は一切出ない（裏では記録が続くので、
  ONにした瞬間にそれまでの変更が正確に表示される）
- **ON**: 全部出る。ハイライトは常時表示になり、0.6.10の
  表示切替サブトグルは廃止（スイッチは1つだけ）。
  「変更 N」クリックは次の変更へジャンプに変更

## [0.6.11] - 2026-07-06

### Fixed

- サイドバーの幅ドラッグが重く感じる問題（オーナー報告）を修正。
  原因は3つ: 幅に畳み用の0.2秒アニメーションが掛かったままカーソルを
  追いかけていた／マウス移動のたびに設定を同期保存していた／描画間隔を
  超える頻度で幅を書き換えていた。ドラッグ中はアニメーション停止・
  保存は離した時に1回・幅更新は毎フレーム1回に

## [0.6.10] - 2026-07-06

### Added — Word風マークアップモード完成（オーナー指示）

- **削除された行が、元あった場所に赤の取り消し線付きで表示される**
  （Wordの変更履歴と同じ見え方。ファイルには書き込まない・印刷に出ない・
  8行超は折りたたみ）
- 「変更 N」トグルは**全ファイル共通・ブラウザに記憶・既定OFF**。
  OFFでも件数ボタンは灯るので変更があったことはわかる
- ハイライト色は**黄一色**に統一（追加=緑を廃止）

### Fixed

- 空になったファイルが画面上で古い内容のまま表示され続ける問題
  （全文削除ケースの検証で発見）

## [0.6.9] - 2026-07-06

### Documentation

4視点監査（README・エージェント向けマップ・リリースメタデータ・
初見ユーザー再現テスト）で見つかった17件のズレをすべて修正。
キーボード表のOS別修飾キー注記、API表への /api/search・/api/diff 追加、
ARCHITECTURE の WSメッセージ仕様更新（removed種別・✓廃止反映）、
npm の description/keywords を検収ビュー軸に更新など。コード変更なし。

## [0.6.8] - 2026-07-06

### Changed — Word風に引き算（オーナー指摘によるリデザイン）

- タブ下の差分バー（3行目）を**廃止**。変更があるときだけツールバーに
  「変更 N」トグル（ハイライトON/OFF）と「✓ 確認」が現れる。
  変更がなければ画面に検収UIは一切出ない
- ツリーの緑✓（既読マーク）を**廃止**。残るのは未読の青●と
  フォルダの未読数のみ

## [0.6.7] - 2026-07-06

### Fixed

- macOS で Ctrl+K が検索に横取りされ、エディタ標準の「カーソル以降を
  削除」が使えなかった問題を修正。ショートカット修飾キーをOS別に分離
  （macOS=⌘のみ・Windows/Linux=Ctrl）。Ctrl+E/P/B 等の編集キーも解放

## [0.6.6] - 2026-07-06

### Improved

- 変更ハイライトが**箇条書きの行そのもの**に付くように（従来は直前の
  見出し等に付いていた）。議事録の決定事項・宿題が主戦場のため効果大
- README に「AIエージェント時代の検収ビュー」節を追加（0.6.1〜0.6.5 の
  検索・Excelプレビュー・変更ハイライト・未読バッジを整理）

## [0.6.5] - 2026-07-06

### Added — 未読●/✓バッジ（検収ビュー第2弾）

ファイルツリーに「まだ見ていない変更」が見えるようになった:

- 外部で変更/新規作成されたファイルの行に **青●**、確認済みに **緑✓**
- フォルダ行に配下の未読数バッジ、サイドバーヘッダに合計チップ
- チップクリック / ⌥⇧↓ で「次の未読へ」ジャンプ
- フォルダ右クリック →「フォルダ内を確認済みにする」で一括確認
- 完全イベント駆動（`files_changed` WS ブロードキャスト・200ms合流）。
  ツリーのハッシュ走査はしない。基準は 0.6.4 の確認基準と同一（SSOT）

### Internal

GPT-5.5 クロスレビュー8周（10指摘修正: 削除ゴースト・再作成レース・
イベント順序逆転・シーケンス表リーク・ショートカット衝突ほか）。

## [0.6.4] - 2026-07-05

### Added — 変更ハイライト（AIエージェント時代の検収ビュー第1弾）

開いているファイルが「前回確認した時点」から変わると、タブ下に
「前回確認 HH:MM から N箇所変更されました」バーが出て、追加行は緑・
変更行は黄・削除位置はマーカーでハイライトされる（Markdown）。
⌥↑↓ で変更箇所ジャンプ、トグルでON/OFF、「最新を確認済みにする」で
基準を更新。基準はブラウザに保存され、プロジェクト（配信ルート）毎に分離。
Marp/コード/テキストはバーのみ（v1）。印刷・フルスクリーンには混入しない。

### Removed — プレビュー下のダウンロードボタン

Officeプレビュー・再生不可動画カードのダウンロードボタンを撤去
（サイドバー右クリック → ダウンロード に一本化。岡本判断）。

### Internal

GET /api/file が全テキストで内容ハッシュ(etag)を返すように。
GPT-5.5 クロスレビュー17周（22指摘修正: 状態×非同期×再描画経路の
組合せ — タブ切替・WS再接続・サーバー再起動・編集モード・presenter窓）。

## [0.6.3] - 2026-07-05

### Internal — 変更検知バックエンド（0.6.4 の差分ハイライトの土台）

- `src/utils/lineDiff.js`: 依存ゼロの行差分（Myers）。メモリ予算付きで
  巨大・全面変更ペアは安全に打ち切り
- `src/services/changeJournal.js`: パス毎のスナップショット台帳
  （内容ハッシュキー、50MB LRU・1MB/版・4版/ファイル）
- `GET /api/diff?path=&from=<hash>`: 追加/変更/削除位置のハンク応答。
  ベースライン不明・大きすぎ等は 200 のデータとして返す
- WS `file_update` が全テキストファイルで内容ハッシュ(etag)を持つように

ユーザー可視の変更はなし（フロントは 0.6.4 で載る）。

## [0.6.2] - 2026-07-05

### Changed — Excel プレビューが「読める表」になった

実案件ファイルでの検品と GPT-5.5 クロスレビュー14周（指摘19件修正・1件は
意図的仕様として文書化）による全面改善:

- **日付・時刻**: シリアル値(46208)→ 2026/7/5。時刻/経過時間書式([h]:mm等)・
  和暦系ビルトイン・1904年系・うるう年互換(1900/2/29)・深夜0時の繰り上がり対応
- **数式セル**: 計算結果キャッシュが無い場合(openpyxl生成等)は =数式 を
  グレー表示（値の列が丸ごと消えていた）。キャッシュ値には書式適用
- **%・桁区切り**: 0.62→62%、1485000→1,485,000（小数精度は保持）
- **セル折返し**: 長文セルが表を画面外へ押し広げ他の列が見えなくなる問題を修正
- **空行・幽霊列**: 末尾空行の抑制、トリム後の列数再計算、空白テールの誤った
  「行数が多いため…」通知を解消
- 名前空間プレフィックス付き OOXML (<x:c>等) への耐性

## [0.6.1] - 2026-07-05

### Added — フォルダ横断の全文検索（⌘K / Ctrl+K）

ツリーに表示される markdown/コード/テキストをリテラル検索（smart-case）。
ファイル別グルーピング・ヒットの <mark> 強調・↑↓/Enter/Esc 操作、Enter で
該当ファイルを開いて該当ブロックへスクロール+フラッシュ表示する。
`GET /api/search`（1ファイル1MB・結果500件・走査5,000ファイル上限）。

### Internal — レンダリング HTML にソース行マッピング

markdown-it の token.map からブロック要素へ `data-source-line`（1始まり・
frontmatter/mermaid 変換分を逆補正済み）を付与。検索ジャンプと 0.6.x 後半の
変更ハイライトの共通基盤。

## [0.6.0] - 2026-07-05

### Added — Office 雰囲気プレビュー（.xlsx / .pptx / .docx）

20MB 以下の `.xlsx`（先頭シートの表 + シート名一覧）/ `.pptx`（スライドごとの
テキストアウトライン）/ `.docx`（段落の羅列）を、レイアウト再現なしの
「雰囲気プレビュー」としてブラウザ内で確認できるようになった（fflate による
zip+XML 軽量パース、`src/rendering/office.js`）。破損・パスワード付き・20MB 超・
旧形式（`.doc`/`.xls`/`.ppt`）は従来通りダウンロードカードにフォールバック。

### Added — 再生できない動画のフォールバック表示

MPEG-4 Part 2 / HEVC などブラウザが再生できないコーデックの動画を開いたとき、
真っ黒なプレイヤーの代わりに案内とダウンロードボタンを表示するようになった。

### Security — 全ファイル変更系 API に CSRF (Origin/Host) ガード

これまで Origin/Host 検証が実装されていたのは marpNote（スピーカーノート
自動保存）エンドポイントのみで、ファイル保存/削除/`mkdir`/`move`/
アップロード/サーバー停止は無防備だった（悪意ある外部ページからの form
POST で操作できてしまう構成）。`src/api/middleware/originGuard.js` に
Origin/Host 検証ロジックを一本化し、これらすべての変更系 API と
`POST /api/pdf/export`（任意ファイルを PDF 変換ツールに渡す POST）に適用した。

### Changed — メインのファイル保存経路がアトミック + ロック方式に

`POST /api/file` が素の `fs.writeFile` 呼び出しから、`atomicWrite`
（一時ファイル + rename、別ファイルシステムをまたぐ場合のフォールバック、
パーミッション保持）と `withLock`（パスごとの Promise チェーン mutex）を
経由する方式に変わった。書き込み中のクラッシュや同時書き込みでファイルが
壊れる・混ざるリスクを解消。

### Fixed — ファイルツリー表示とファイル監視の無視リストが乖離していた

ファイルツリー (`node_modules`/`__pycache__`/`.git` の3件のみ無視) と
ファイル監視 (`dist/`・`venv/` など19件を無視) が別々の無視リストを
持っており、ツリーには表示されるのに外部からの変更が監視されず反映されない
ディレクトリが存在した。`src/utils/ignorePatterns.js` に無視リストを
一本化し、この乖離を解消。

### Added — `mdv.config.json`（プロジェクトごとの設定ファイル）

サーブ対象ディレクトリ（`mdv convert` の場合はカレントディレクトリ）に
`mdv.config.json` を置くと、`port`/`depth`/`open`/`css`/`pdfOptions` を
毎回 CLI 引数で指定しなくてもプロジェクトごとに固定できる。優先順位は
**CLI 引数 > `mdv.config.json` > 組み込みデフォルト**。`css`/`pdfOptions`
はビューワの Style パネルにも自動で初期値として入る（パネルでの手動設定
= ブラウザ記憶が常に優先）。

### Changed — エラーレスポンスの形を統一

各ルートで個別に書かれていた `res.status().json({...})` を廃止し、
`src/utils/errors.js` の `sendError`/`mkError` 経由に統一。レスポンスは
すべて `{ ok: false, code, error }` の形になり、内部の fs パス等が
エラーメッセージに漏れることもなくなった。

### Changed — multer を 2.x に更新

既知の脆弱性が修正された `multer` 2.x に更新。

### Internal（開発者向け・API 互換性への影響なし）

- フロントエンドの単一 IIFE（旧 `app.js`、約4,000行）をネイティブ ES
  Modules に分解（`src/static/modules/` 約25ファイル + `src/static/lib/`）。
  ビルドステップは導入していない（zero-build を維持）。
- CLI (`bin/mdv.js`) を `src/cli/` 配下のテスト可能なモジュール群
  （`registry`/`config`/`convert`/`resolveTarget`/`serverRegistry`/`errors`）
  に分解。`bin/mdv.js` はサブコマンドへの dispatch と `process.exit()` のみ
  を担う薄いエントリーポイントに。
- Playwright による E2E スモークスイート（`npm run test:e2e`）と GitHub
  Actions CI を追加。`npm test` / `npm run test:e2e` / `npm run lint` が
  すべて PASS/クリーンであることが以降のマージ条件。

## [0.5.22] - 2026-06-02

### Fixed — 大量のファイル/フォルダがあるディレクトリで開くとタブが固まる

ファイル数の多いディレクトリ（例: Downloads、サブフォルダが多いルート）で
mdv を開く、あるいは開いている間に一括 FS 操作（git checkout / npm install /
一括保存）が走ると、ブラウザタブが固まることがあった。原因はすべてブラウザ側の
左ファイルツリーの再描画（サーバー側は無罪）。2 系統あった:

- **イベント storm**: FS イベントごとに `tree_update` を連発し、クライアントが
  そのたびにツリーを全再構築していた。
- **一括描画**: 1 ディレクトリの大量エントリ、および初回ロードの先読み
  （lookahead）で大量の DOM ノードを一度に生成していた。

修正:

- **storm 抑制**: クライアントの `tree_update` を 1 回の refresh に集約
  （in-flight + dirty で直列化、古いレスポンスの上書き競合も解消）。watcher の
  broadcast を 150ms デバウンス。`POST /api/file` はファイル新規作成時のみ
  `tree_update` を送る（既存ファイル保存ではツリーを更新しない）。
- **ディレクトリ上限 + 遅延ページング**: 1 ディレクトリあたり 500 件で打ち切り、
  「もっと読み込む」で残りを `GET /api/tree/page` から取得。
- **先読み廃止**: `/api/tree` は最上位のみを返し、各フォルダは展開時に遅延
  ロード。どの形のフォルダでも初回オープンの DOM ノード数を最大 1 段（~500 行）
  に固定（サブフォルダ多数ルートで実測 60,206 → 166 ノード）。
- **差分描画**: ツリーを innerHTML で全破棄せず、パス + 種別キーで差分 reconcile。
  外部変更時もスクロール位置・展開状態・選択を維持。ロード済み（折りたたみ含む）
  および load-more 済みのディレクトリは、表示中の範囲を再取得して反映。
- **deep-link reveal**: cap を超える位置のエントリへ URL/リンクで遷移した際も、
  親をページングして当該ノードを reveal + ハイライト。

302 テスト全 PASS。Codex (GPT-5.5) 異種モデルクロスレビュー済み。

## [0.5.21] - 2026-05-22

### Fixed — Marp スライドが横長ペインで上下に見切れる

ウィンドウ表示（split モード）で、スライドペインがスライドのアスペクト比
（16:9）より横長になると、スライド（特に全面画像）の上下が見切れていた。

- 原因: スライドペイン内の `.marpit` に確定した高さがなく、active SVG の
  `max-height: 100%` が無効化されていた。SVG が「幅 100%」だけで決まるため、
  ペインが 16:9 より横長だと縦にあふれて上下がクリップされていた
  （フルスクリーン表示は `.marpit` が `height: 100vh` を持つため影響なし）。
- 修正: `.marpit` に `height: 100%` を与え、active SVG を
  `width/height: auto` + `max-width/height: 100%` の真の "contain" に変更。
  ペインが横長・縦長どちらでもスライド全体が必ず収まる。

### Added — トラックパッドのピンチズーム / パン

Marp スライド表示で、トラックパッドのピンチ操作（macOS では ctrl+wheel、
マウスの ctrl+スクロールも同様）でスライドを拡大・縮小できるように。

- 二本指スクロールでパン（ペインのネイティブ overflow スクロール）。ピンチと
  パンは分離（ctrl 付き wheel のみズーム）。
- カーソル位置を中心にズーム。ズーム範囲は fit（等倍）〜6倍。
- ダブルクリック / `0` キーで全体表示（fit）に復帰。`=` / `-` キーでも増減。
- スライド送り・フルスクリーン切替・ペインのリサイズで自動的に fit に追従。
- ズーム計算（contain fit / クランプ / wheel→zoom）は DOM 非依存の
  `src/static/lib/marpZoom.js` に分離し、単体テスト（`tests/test-marp-zoom.js`、
  12 件）を追加。

## [0.5.20] - 2026-05-18

### Fixed — Presenter View のノート編集が毎回 STALE エラー

Presenter View で speaker note を編集すると、毎回一瞬
`保存失敗: STALE — file changed externally; please reload`（赤）が出る
バグを修正。同じ deck を mdv のタブ/ウィンドウで 2 つ以上開いていると
必ず発生していた。

- 原因: Presenter View はノート保存を自前で行わず、`BroadcastChannel` の
  `edit-note` メッセージで **メインウィンドウに保存を委譲** する。この
  メッセージは同一ブラウザの **全メインウィンドウ** に届くため、deck を
  複数ウィンドウで開いていると **全員が同じ `If-Match` で PUT** し、サーバの
  楽観ロックで 1 つだけ成功、残りが 412 STALE になっていた。負けた側が
  `note-saved {ok:false, STALE}` を Presenter にブロードキャストし、赤い
  エラー表示になっていた（保存自体は 1 つ成功するため「一瞬だけ」見える）
- 各メインウィンドウに一意な `windowId` を付与。`slides` メッセージに
  `sourceWindowId` を載せ、Presenter は最初に deck を返したウィンドウを
  saver として固定、`edit-note` に `targetWindowId` を載せて **その 1
  ウィンドウだけが保存** するようルーティング
- saver ウィンドウが閉じた/凍結した場合は保存タイムアウト（6 秒）で
  検知し、`find-saver` 問い合わせで deck を持つ別ウィンドウ（非アクティブ
  な背景タブ含む）を探して再ピン・再送するフェイルオーバーを実装
- 各 `edit-note` に一意な `requestId` を付与し `note-saved` で echo。
  古い保存の ack が新しい保存のフェイルオーバー監視を誤って解除する問題を
  防止
- `saveNote` が「対象 Marp タブなし」のとき `note-saved` をブロードキャスト
  せず return していたため Presenter が `保存中…` のまま固まり得た問題も
  併せて修正（`code:'NO_DECK'` を返してフェイルオーバーを誘発）

### Verified

- 既存 278 + 新規 3（`tests/test-presenter-channel.js`: `newWindowId` の
  一意性 / フォールバック / モジュール API）
- Playwright dogfood: メインウィンドウ 2 枚 + Presenter で speaker note を
  編集 → STALE が出ないこと、メインウィンドウ 1 枚で回帰がないことを実機確認

## [0.5.19] - 2026-05-16

### Fixed — Marp `![bg]` background images

Marp の `![bg](画像)` 背景画像構文を含むスライドが mdv で真っ白になっていた
バグを修正。NotebookLM 製の図解 13 枚を `![bg]` で全面配置したプレゼンが mdv
で全スライド空白になり発覚（157_イディアコーポレーション案件）。

- 原因: marp-core は `![bg]` を `<img>` ではなく
  `<figure style="background-image:url(&quot;パス&quot;)">` として出力する。
  `rewriteMediaPaths` は `<img>/<video>/<audio>/<source>` の `src` 属性しか
  `/raw/` に書き換えず、CSS の `background-image:url(...)` を素通ししていた。
  結果、相対パスが SPA の現在 URL 基準で誤解決され 404 → CSS 背景画像のため
  コンソールエラーも出ず真っ白になっていた
- `rewriteMediaPaths` に `background-image:url(...)` 書き換えルールを追加。
  marp-core が HTML エンコードするクォート（`&quot;`）に対応
- quoted URL は **対応する閉じクォートまで** を URL として読む。最初の `)` で
  切らないため、`cover (1).png` のような括弧入りファイル名
  （Marp 出力 `url(&quot;cover%20(1).png&quot;)`）も壊れない
- 絶対 URL・data URI・空 URL は書き換えない
- 既知の制約: 1 つの `background-image:` 宣言に複数 `url()` がある場合は先頭
  のみ書き換わる。`![bg]` は 1 枚ごとに別 `<figure>` になるため影響なし。
  カンマ区切りの `backgroundImage:` ディレクティブのみのエッジケース

### Verified

- 278 テスト 全 PASS（既存 272 + 新規 6: `![bg]` 相対/サブディレクトリ/括弧/
  エンコード空白/空/絶対 URL）
- Playwright dogfood（`docs/dogfood_20260516/`）: 全面 bg / bg fit / split bg /
  インライン画像 / 絶対 URL bg / サブディレクトリ解決の 6 ケースを実機目視、
  コンソールエラー 0
- Codex review 3 round（codex-loop）で収束。round 1 [P2] 括弧切れ修正、
  round 2 [P3] 空 URL ガード、round 3 [P3] 複数 url 制約を文書化

## [0.5.18] - 2026-05-12

### Fixed — Offline operation

ビューワがネットワーク接続なしでも完全に動くようになった。これまで
`index.html` が 5 つの CDN (highlight.js / Mermaid / html2pdf.js / Tailwind /
hljs テーマ CSS) を直接読み込んでいたため、Wi-Fi 切断時はシンタックスハイ
ライト・図表・PDF 出力・全 UI スタイルが死ぬ状態だった。

- `src/static/vendor/` に各ライブラリのオフライン版を同梱
- `scripts/sync-vendor.js` でメンテナが version bump 時に node_modules /
  Tailwind Play CDN から再生成 (`node scripts/sync-vendor.js`)
- Tailwind は v3.4.17 で pin (v4 系は `tailwind.config` 構文が変わるため)
- `index.html` と `app.js` (`HLJS_THEMES`) の CDN URL を `/static/vendor/...`
  に置換
- 各ライブラリのライセンス本文を `vendor/licenses/` に同梱、
  html2pdf bundle が名指しする `html2pdf.bundle.min.js.LICENSE.txt` も sidecar 配置
- `@highlightjs/cdn-assets` / `mermaid` / `html2pdf.js` は **devDependencies**
  (vendor 元、runtime では使わないので global install 時にダウンロードされない)
- `tests/test-offline-assets.js` で「served HTML/JS に外部 CDN URL がない」
  「必須 vendor ファイル / license 一式が揃う」「vendor-only パッケージが
  dependencies に逆流していない」を 14 件の assert で常時保証

### Verified

- 272 テスト 全 PASS (既存 258 + 新規 14)
- Playwright dogfood (`docs/dogfood-offline-2026-05-11/`): 非 localhost への
  リクエスト 0 件、code highlight / mermaid / Tailwind / edit autosave /
  theme 切替 / Marp split layout / inline notes すべて回帰なし
- Codex review 2 round で「No actionable regressions」収束

## [0.5.17] - 2026-05-10

### Added — Edit-mode Autosave

Markdown エディタを **入力 → 1500ms debounce で自動保存** に。これまで Cmd+S を
押し忘れると未保存で View に戻すと内容が消える挙動だった。

- `input` で 1500ms debounce → `EditorManager.save()` が `/api/file` に POST
- toolbar status の遷移: `Modified → Saving... → Saved! → (2s 後) Ready`
- **Cmd+S** は引き続き使えて、押すと pending な debounce を即 flush
- View 切替 / タブ切替 / 別ファイル open 時に **flush + await** で未保存破棄事故を防止
- save 中の連続 input は serialize（chain）。古い save が後着して新しい save を
  上書きしないよう、各 save 自身の Promise を chain tail にして flush は末尾まで drain
- save 失敗時は `hide()` / `switch()` / `open()` がすべて navigation を中止して
  Edit mode を維持。toolbar に `Error: ...` を表示してリトライ余地を残す
- discard-on-close ダイアログ: AbortController で in-flight POST も abort。
  ただしサーバーが既に request 受信済みの race window は残るため、ダイアログ
  メッセージで「自動保存処理中の場合、その時点までの内容がファイルに残る可能性が
  あります」と明示

### Changed

- `MDVApi.saveFile(path, content, signal?)` に AbortSignal 引数追加（既存
  caller は signal 省略で動作継続）
- `TabManager.switch()` を `async` 化（path で target を pin → flush await →
  index 再 lookup で navigation race 回避）
- save 成功時に `MDVApi.fetchFile(path)` を chain 内で await して
  `tab.{content,css,notes,notesMultiplicity,etag,isMarp}` を更新（古い fetch
  が新しい fetch の後に到着して content を上書きする race を排除）

### Fixed (codex review round 1〜14 で潰した issues)

- 保存中に typing 続いた場合の dirty フラグ誤クリア（live editor とのテキスト一致
  を確認してから "Saved!" 表示）
- 連続 autosave で古い ETag の POST が新しい save の後に到着して overwrite
- BroadcastChannel 経由じゃない、HTTP 経路独自の serialize chain
- 編集中のタブを close したときに edit mode flag が残る regression
- discard-on-close で saveTimer / inFlight 両方 abort + lastAutosaveError も clear
- open() で fetch 中の typing をブロック（textarea.readOnly）+ error 時に restore
- debounce-fired save が silent fail したまま flushAutosave が成功扱いする問題
  （`lastAutosaveError` を保持し、navigation 時に再 throw）

## [0.5.16] - 2026-05-09

### Added — Inline Speaker Notes (PowerPoint-style)

メインプレビューに **PowerPoint 風の上下分割レイアウト** を追加。

- 上 = スライドステージ、下 = スピーカーノート編集領域、間に**ドラッグ可能な
  仕切り**。ノート領域を広げるとスライドが連動して縮む（CSS Grid: `1fr` /
  ハンドル / `--marp-notes-row`）。
- 仕切りは:
  - ドラッグでリサイズ → `localStorage` (`mdv-notes-row-px`) に永続化
  - ダブルクリックでデフォルト 240px にリセット（短いビューポートでは clamp）
  - ビューポートに対して `SLIDE_ROW_MIN_PX` を超えないよう attach 時 / drag 中に clamp
  - 0px (完全閉じ) も有効値として保存され、リロードしても復元
- ノート編集は `contenteditable`、**800ms debounce で自動保存**。Presenter View
  と同じ `/api/marp/decks/:path/slides/:N/note` API、ETag 楽観的ロック、STALE
  時はバックアップを `localStorage` に退避。
- 多コメントスライド (`notesMultiplicity > 1`) と etag 不在のデッキは編集不可化、
  banner で警告。
- スライドナビ (← / → / Space / N / F / P) はノート編集中に **無効化** (keydown
  stopPropagation)。
- スライド切替 → アクティブな panel のみ表示 (JS 駆動の `.active` クラス)。

### Changed — saveQueue contract

- `enqueue()` が **`Promise<{ok, etag, reason, code}>`** を返すように変更
  (既存 caller は戻り値を無視して動作継続)。
- `enqueue()` / `saveFn` に **`origin`** 引数 (`'presenter'` / `'inline'` / undef)
  を追加。coalesce / rebase / `lastSavedEtag` を **per-origin** で管理し、
  Presenter ↔ Inline の同時編集で互いの ETag を踏まないようにした。
- COALESCED / DROPPED の場合、superseded な enqueue() は対応する sentinel で
  resolve する (caller が `await` で永遠に止まらない)。

### Changed — Marp viewer

- `position: fixed` の `.marp-nav` を半透明 backdrop で右下に floating（広い
  notes panel と被ってもスライド/ノートが透けて見える）。
- `body.marp-fullscreen` 時はノート領域・ハンドルを 0 行にして全画面プレゼン。
- 印刷 (`@media print`): split・ハンドル・ノート領域を hide、`.marpit` を
  `display: block` に戻して 1 ページ 1 スライドに復帰（multi-slide PDF が 1 枚に
  collapse する regression を fix）。

### Fixed (codex review round 1〜10 で潰した issues)

- file_update が編集中に来た場合の deferred render（focus blur 後に再描画）
- tab 切替中の status 誤配信 / 誤った deck の STALE backup 上書き
- drag 中に detach されたとき body cursor / userSelect の残留
- BroadcastChannel 不在環境での `queue 未初期化` regression（saveQueue を channel
  から独立させた）
- Presenter editing 中に inline 由来の `note-saved` で status / backup が汚染
- 古い save が完了した時点で `保存済み` と表示する誤報（live editor とのテキスト
  一致 + pending timer 不在を確認）

### Tests

- 251 → **257 件 (+6)**:
  - saveQueue の Promise 返却 / COALESCED / DROPPED / origin forwarding /
    per-origin coalesce 5 件
  - 既存 saveQueue regression の vm sandbox 互換 fix 1 件

## [0.5.15] - 2026-05-09

### Refactored

- **PDF 生成ロジックを `src/services/pdf.js` に集約**:
  - サーバー HTTP route (`src/api/pdf.js`) と CLI (`bin/mdv.js convert`) の
    両方が **同じ実装** を共有
  - bug fix・security check (realpath/symlink)・hoist 対応・stdin pipe ハング
    対応・workspace 汚染回避 (temp copy) が 1 箇所に集約。今後どちらの経路
    でも同じ品質を保つ
- **CLI から `npx` を完全排除**:
  - 旧: `execFileSync('npx', ['md-to-pdf', ...])` / `npx @marp-team/marp-cli`
  - 新: `services/pdf.js` の `exportMarpPdf` / `exportMarkdownPdf` を直接呼ぶ
  - 効果: registry 不通でも動く、バージョン揺れ防止、サーバー側と整合

### Changed (breaking-ish)

- **`md-to-pdf` を `optionalDependencies` に降格** (旧 `dependencies`):
  - デフォルト `npm install mdv-live` で puppeteer/chromium DL がほぼ消滅
    し、install 大幅軽量化 (Marp 使わない人は完全 skip)
  - `@marp-team/marp-cli` も同じく optional (従来通り)
  - PDF 機能 (Plain Markdown / Marp 両方) を使う場合は `--include=optional`
    か通常 `npm install` (default で optional も入る)。CI で `--omit=optional`
    してると `PDF_TOOL_UNAVAILABLE` になり 503 / exit 1 + 案内
  - **既存ユーザー影響**: `npm install --omit=optional` していた人は要再 install

### Tests

- 247 → **249 件 (+2)**:
  - `src/services/pdf.js` の import が throw しない
  - `bin/mdv.js` が `npx` を呼んでいない (regression guard)

### Chore

- `tests/fixtures/html-preview/` `tests/fixtures/marp-notes/` を `.gitignore`
  に追加 (test-html-preview.js が runtime に書き出す artifact)
- `CODEX.md` を git 管理に追加 (codex review の Project ルール)

### Docs

- README に **依存パッケージは optional 扱い** であることと install 方法を明記

## [0.5.14] - 2026-05-09

### Changed — Style PDF dispatch をリファイン

`PdfStyleManager` の dispatch 判定を **「PDF options JSON の有無」** に変更
(これまでは「CSS or JSON のいずれか」で server PDF 経路に切り替わっていた)。

| CSS | PDF options | PDF ボタン押下で |
|---|---|---|
| 空 | 空 | 印刷ダイアログ |
| 入れる | 空 | **印刷ダイアログ** (preview CSS が styled DOM で print engine に渡る) |
| 入れる/空 | 入れる | サーバー md-to-pdf で styled PDF 自動 DL |

JSON は margin/format/printBackground 等の細かい制御用。CSS だけ当てて
PDF にしたい普通のケースは印刷ダイアログで十分なので、md-to-pdf 経路に
無闇に流さない。`shouldUseServerPdf()` メソッドに rename。

### UX improvements

- **Style パネルの placeholder/tooltip** を rootDir 相対パス前提のヒント
  に変更 (`report.css (rootDir からの相対パス)` 等)。Claude Code 等で
  ファイル生成して入力する人が迷わないように
- **失敗時のステータスメッセージ詳細化**: 旧「Style failed」→ 新
  「Style failed: CSS not found: <path>」のように原因を出す。表示時間
  も 2.5s → 4.5s に延長 (読み切る時間)
- **PDF export 失敗時** もサーバーから返されたエラーメッセージを
  ステータスバーに表示

### Docs

- README の `Web UI` 節を全面改訂: dispatch テーブル + Claude Code 連携手順

## [0.5.13] - 2026-05-09

### Restored

- **PDF Style customization (Watanabe @watanko `933147f` の機能)**:
  0.5.10 で僕が誤って "orphan" と判断し削除してしまった機能を復元。
  README にも記載されている公開機能を黙って消したのは判断ミス。

  - Web UI: `Style` ボタン + パネル (CSS path / PDF options JSON 入力)
  - サーバー: `/api/pdf/export` の Markdown 経路 (md-to-pdf 経由) を復活
  - `md-to-pdf` を `dependencies` に再追加

### Added — A2 dispatch

  Markdown PDF ボタンの動きを **Style 設定の有無** で切り替える:
  - **Style 未設定** (デフォルト) → 印刷ダイアログ (`window.print()`) ← 0.5.10 の岡本意図
  - **Style 設定済** (CSS or PDF options 入力 + Apply) → サーバー md-to-pdf
    で styled PDF DL ← 渡邉さん設計

  実装: `PdfStyleManager.hasStyle()` を新設し、`PrintManager.print()` の
  Markdown 分岐で分岐。Marp は引き続きサーバー一択。

### Fixed

- `src/api/pdf.js` の md-to-pdf bin 解決を hoist 安全 + lazy 化:
  `node_modules/.bin/md-to-pdf` 直叩きをやめ、`require.resolve('md-to-pdf/package.json')`
  で解決。Marp 側と同じ `resolvePkgBin()` ヘルパに統一。
  欠如時は `code: 'PDF_TOOL_UNAVAILABLE'` で 503 (Marp と同じパス)

### Tests

- 244 件全 PASS (plain markdown PDF テスト復活、415 テスト削除)

## [0.5.12] - 2026-05-09

### Fixed

- **Server fails to boot when `@marp-team/marp-cli` is missing** (codex P1):
  - 0.5.11 で `require.resolve('@marp-team/marp-cli/package.json')` を
    `src/api/pdf.js` の **module top-level** で実行していたため、optionalDependency
    が欠ける環境 (`npm install --omit=optional`、platform 起因の install 失敗等)
    で `import` 時に throw → サーバー全体が起動不能
  - 解決を `runMarp()` 呼出時の lazy 実行に変更 (`resolveMarpEntry()`)
  - 解決失敗時は `code: 'MARP_CLI_UNAVAILABLE'` を投げ、route handler 側で
    503 (+ 案内メッセージ) に変換。markdown / 415 経路は marp 不在でも動く

### Tests

- 243 → **244 件 (+1)**: `src/api/pdf.js` の import が throw しない regression test

## [0.5.11] - 2026-05-09

### Fixed

- **Marp PDF export ENOENT in fresh install** (実は 0.5.5 から潜在):
  - `src/api/pdf.js` が marp 実行ファイルを
    `node_modules/mdv-live/node_modules/.bin/marp` で解決していたが、npm
    hoisting により実体は top-level の `node_modules/.bin/marp` にある
  - dev 環境 (mdv-live リポ内) では nested の方が存在するため気づかず、
    `npm install mdv-live` した fresh install では ENOENT
  - `require.resolve('@marp-team/marp-cli/package.json')` から bin スクリプト
    を解決し `node` で実行する方式に変更 (hoist/nest 両対応)

### Tests

- 242 → **243 件 (+1)**: marp-cli bin entry の実在チェック regression test

## [0.5.10] - 2026-05-09

### Fixed (UX revert)

- **Markdown PDF ボタンを OS 印刷ダイアログに戻す** (本来の UX 復元):
  - 0.5.9 (実体は 2026-01-31 `e5526f9` から) で plain Markdown も server-side
    md-to-pdf 経由の PDF DL に切り替わっていたが、本来の UX は `Cmd+P` 相当の
    OS 印刷ダイアログ (`window.print()`) で「PDF として保存」を選ぶフロー
  - `src/static/app.js`: `print()` の markdown 分岐を削除 (`else` 分岐の
    `browserPrint()` に落ちる)
  - Marp / HTML preview の挙動は変更なし (server-side marp-cli を維持)

### Fixed (codex review)

- `/api/pdf/export` の `fs.readFile` を `try/catch` 外で実行していた問題を修正
  (directory 指定や読み取り不可ファイルで Express デフォルトエラーに落ちて
  controlled JSON が返らなかった)。stat による file 判定を追加

### Removed

- `PdfStyleManager` UI モジュール (markdown が server PDF を使わなくなったため
  orphan)、`pdfStyleToggle` / `pdfStylePanel` HTML、関連 CSS、`normalizeUserPath`
  helper、`pdf-style-preview` クラス
- `md-to-pdf` runtime dependency。web UI で使わなくなったため削除。
  `bin/mdv.js convert` は元々 `npx md-to-pdf` 経由で 0.5.9 以前と同じ挙動
- `/api/pdf/export` の markdown 分岐 (Marp 専用エンドポイントに整理)。
  非 Marp ファイルは 415 で拒否

### Tests

- 241 → **242 件 (+1)**、全 PASS
- 追加: directory path → 404 controlled JSON (codex round 3 regression)
- 変更: plain markdown PDF テスト → 415 テストに置換

## [0.5.9] - 2026-05-09

### Fixed

- **PDF export hang for plain Markdown** (regression since 2026-01-31 `e5526f9`):
  - 原因 1: `md-to-pdf` が `package.json` に未宣言だったため `npx md-to-pdf` 経路に
    依存。npx キャッシュ / TTY / レジストリ状況により挙動が不安定
  - 原因 2: `child_process.execFile` は `stdio` オプションを受け付けない (Node 仕様)。
    `md-to-pdf` 内部の `get-stdin` が EOF を待ち続け 180s SIGTERM していた
  - 直し方: `md-to-pdf` を `dependencies` に追加 / `npx` 経由をやめて
    `node_modules/.bin/md-to-pdf` を直接 spawn / `stdio: ['ignore', ...]` で stdin 即 EOF
  - Marp 経路 (`marp-cli`) も同じ helper (`runPdfTool`) に統一して防御

### Added

- `tests/test-pdf-export.js`: PDF export 経路の自動テスト 5 件 (400 / 403 / 404 / plain
  PDF / Marp PDF)。リグレッション再発防止

### Tests

- 236 → **241 件 (+5)**、全 PASS

## [0.5.8] - 2026-05-08

### Fixed

- **Symlink TOCTOU on note auto-save** (codex-loop で 4 round 連鎖修正):
  - 旧コードの TOCTOU guard が `earlyDeck.realPath` (lock 取得前) と比較
    していた → 進入後 swap、戻し、書き込みで別ファイル読み出しが original
    path に書ける race を塞ぐため `deck.realPath` (in-lock) と比較に修正
  - in-lock で realpath が変わったら mutex 範囲外の書込みになる →
    detection を入れて再 lock 取得
  - 再 lock 取得を server-side 自動 retry で実装 (client は STALE 以外を
    terminal 扱いするため)
  - retarget retry の入れ子 lock が opposite retarget で deadlock し得る
    → trampoline で **outer lock 解放後に新 realpath を取得**

### Added

- TOCTOU 正常系の API regression test
- SaveQueue coalesce/serialize/dropPath/例外耐性 5 件
- Sec-Fetch-Site=same-origin の B 受理パス + cross-site 拒否

### Architecture (refactor)

- `src/api/marpNote.js` orchestration を 38 行に。実装は `src/api/marpNote/`
  配下の `guards.js` / `readDeck.js` / `handleGet.js` / `handlePut.js` に分割
- `src/static/lib/saveQueue.js` (per-deck queue + per-slide coalesce、純 JS)
- `src/static/lib/tabRegistry.js` (tab close hook → メモリリーク解消)
- `src/static/lib/apiClient.js` を deck/file/tree/info/pdf 用に拡張、
  app.js の fetch 直叩きを 13 → 2 (WebSocket / /raw/ のみ残存)
- `src/concurrency/pathLock.js`: promise-chain ベースの正しい mutex
  (旧 naive Map 実装の thundering-herd race を排除)
- `src/utils/errors.js`: mkError + ERROR_STATUS テーブル + sendError SSOT
- `src/utils/etag.js`: ETag 計算 SSOT
- placeholder を CSS pseudo-element 化 (`:empty::before`) で
  contenteditable に placeholder text が混入する罠を構造的に解消
- STALE 通知時に編集テキストを localStorage に自動退避

### Tests

- 222 → **236 件 (+14)**、全 PASS

## [0.5.7] - 2026-05-08

### Added

- **Presenter View** (Marp スピーカーノート別ウィンドウ表示・編集)
  - P キー (Cmd/Ctrl 修飾なし) または Marp ナビボタンで起動
  - Current / Next スライド + Speaker Notes + 経過タイマーを並列表示
  - パネルサイズはドラッグハンドルで変更可能 (localStorage 永続化)
  - BroadcastChannel `mdv-marp-presenter` でメイン⇄presenter 双方向同期
- **スピーカーノートの自動保存**: presenter ノートパネルをクリック→編集→
  800ms デバウンスでサーバへ PUT。ソース markdown の HTML コメントを書き換え
- **`/api/marp/decks/:path` エンドポイント** (GET/PUT/OPTIONS)
  - **ETag 楽観ロック** (`sha256:`) で外部編集との衝突検出
  - **per-path 非同期 mutex** で同時 PUT を直列化
  - **Multi-note Guard**: 1 slide に複数ノートがある場合は read-only
  - **CSRF**: Origin + Sec-Fetch-Site + Content-Type 厳密検証
  - **PNA preflight 拒否** (localhost 同一オリジン要求)
  - **128KB body limit + 専用 413 ハンドラ** で情報漏洩防止

### Architecture

- Marp スライド範囲・ノート位置の特定を **Marpit token** に委譲する
  `marpitAdapter` を新設。regex 再実装の脆弱性を構造的に解消
- `validatePathReal` + `O_NOFOLLOW` + realpath 二重解決で symlink swap
  best-effort 防御
- `atomicWrite` で `O_EXCL` temp + chmod EPERM 限定 + EXDEV 二段 rename +
  uid+mtime sweep
- BOM/CRLF/CR/UTF-8 surrogate pair 安全な行↔バイト変換ヘルパに集約
- 共通 error コード/HTTP status マッピングを `utils/errors.js` に SSOT 化
- promise-chain ベースの正しい mutex (`concurrency/pathLock.js`) で
  thundering-herd race を排除
- HTTP client / BroadcastChannel 名 / message schema を専用ライブラリに分離
- セキュリティ脆弱性 5 件 (basic-ftp / ip-address / postcss) を `npm audit fix`

### Tests

- 既存 119 → **228 件 (+109)** すべて PASS
- 性能: 500 slides / 155 KiB ファイルで parseDeck+rewrite 86ms

## [0.5.6] - 2026-04-27

### Added

- Markdown PDF変換用の `mdv convert` サブコマンドを追加
- `-s <css-file>` によるPDF変換用CSS指定を追加
- `--pdf-options <json-file>` によるPuppeteer PDF options指定を追加
- Web UIのStyleパネルを追加
  - CSSファイルパスを指定可能
  - PDF options JSONファイルパスを指定可能
  - 指定CSSをMarkdownプレビューに反映
  - `Clear` でスタイル指定を解除可能
- 通常MarkdownのWeb UI PDF exportを `md-to-pdf` に対応
- PDFスタイル指定のサンプルを追加
  - `src/styles/report.example.css`
  - `src/styles/report.pdf-options.example.json`

### Changed

- PDF出力設定をCSSとPDF options JSONに分離
- Marp PDF出力は従来どおりMarp CLIを使用し、通常Markdown PDF出力のみ `md-to-pdf` を使用

## [0.5.5] - 2026-04-05

### Fixed

- タスクリストのインライン要素（太字・リンク・コード）が二重表示されるバグを修正
  - markdown-it-task-lists の labelAfter オプション誤用が原因
- Mermaidプレースホルダがユーザーコンテンツと衝突する問題を修正（nonce付与）
- 空frontmatter（`---\n\n---`）で空のyamlコードブロックが生成される問題を修正

### Removed

- 未使用の `src/rendering/slides.js` を削除（marp.jsに統合済み）

### Added

- WebSocketテスト7件（接続追跡・watch・broadcast・通知・cleanup・不正入力耐性）
- レンダリングテスト10件（strikethrough・CJK emphasis・linkify・breaks・mermaid edge cases）
- テスト総数: 92 → 109

## [0.5.4] - 2026-04-04

### Fixed

- 4件の依存関係脆弱性を修正

## [0.5.3] - 2026-03-29

### Fixed

- Security: exec/execSync → execFile/process.kill でコマンドインジェクション防止（PDF生成・サーバーkill）
- Security: PIDバリデーション厳密化（数字のみ許可、部分一致を拒否）
- Range Requestのバリデーション追加（不正ヘッダで416、end超過はRFC準拠でclamp）
- ファイル監視の再描画でrelativeDirを渡すように修正（サブフォルダ内Markdownの画像パス解決）
- バージョン表示をpackage.jsonから動的取得に統一（CLI・サーバー・テスト全箇所）

## [0.5.2] - 2026-03-27

### Fixed

- CJK + Unicode句読点で太字・斜体が壊れる問題を修正

## [0.5.1] - 2026-03-20

### Fixed

- Edit mode + PDF export bug: exporting PDF while in edit mode produced raw markdown text instead of rendered slides
  - Now auto-exits edit mode before PDF generation
  - Uses `tab.isMarp` fallback for Marp detection when DOM is not yet rendered

## [0.4.3] - 2026-02-15

### Fixed

- macOS app: Japanese filenames garbled when opening via Finder double-click
  - `osascript open location` corrupted UTF-8 characters in URL
  - Now URL-encodes filename with `python3 urllib.parse.quote()` and uses `open` command

## [0.3.3] - 2026-01-31

### Fixed

- Print preview missing padding on markdown content

## [0.3.2] - 2026-01-31

### Changed

- Refactored codebase with extracted helper functions and constants
- Simplified CSS with consolidated variables (--success, --warning, --danger)
- Reduced styles.css by 84 lines, app.js by 45 lines
- Added ARIA attributes for improved accessibility
- Standardized test helpers and imports

### Fixed

- File tree not updating on file structure changes (add/delete/rename)

## [0.3.1] - 2026-01-31

### Changed

- Minor code cleanup and organization

## [0.3.0] - 2026-01-31

### Added

- Initial Node.js version (rewrite from Python mdv-live)
- Express server with WebSocket for live reload
- markdown-it for standard Markdown rendering
- @marp-team/marp-core for Marp slide rendering
- File tree navigation with lazy loading
- Edit mode with textarea editor
- Dark/Light theme support
- Syntax highlighting with highlight.js
- Mermaid diagram support
- PDF output via browser print
- File operations (create, delete, rename, move, upload)
- Keyboard shortcuts for common actions
- Task list (checkbox) support with markdown-it-task-lists
- Range Request support for video/audio streaming
- WebSocket tree_update broadcast for multi-client sync
- Comprehensive security tests (76 tests)

### Security

- Path traversal prevention (absolute path, `..`, null byte)
- Filename sanitization for uploads
- Unified validatePath() for all API endpoints

### Marp Features

- Full compatibility with marp-core
- Official themes: default, gaia, uncover
- All directives: paginate, header, footer, backgroundColor, etc.
- Background images and split backgrounds
- KaTeX math support
- Slide navigation with arrow keys

### CLI Features

- Port auto-increment when port is in use
- Server list (`mdv -l`)
- Server kill (`mdv -k PID` or `mdv -k -a`)
- PDF conversion (`mdv --pdf file.md`)
- No-browser mode (`mdv --no-browser`)
