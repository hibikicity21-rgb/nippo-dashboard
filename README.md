# 日報ダッシュボード

e-pos 管理画面（各店月間集計）から日別の **売上（税込）・客数・組数・客単価** を毎朝自動取得し、
パスワード付きの Web ページで表示します。GitHub 上で動くため、PC を閉じていても更新されます。

## しくみ

- `scripts/update.mjs` … e-pos にログインして日別データを取得（毎日 7:00 JST、GitHub Actions）
  - 初回は過去24か月分、以降は直近45日分を取り直して上書き（後からの訂正も反映）
- 取得データは `DASHBOARD_PASSWORD` で暗号化（AES-256-GCM）して `docs/data.enc.json` に保存
- `docs/` を GitHub Pages で公開。ページを開くとパスワード入力 → ブラウザ内で復号して表示
  （ページの URL を知られても、パスワードがなければ数字は読めません）

## 初回セットアップ

1. GitHub で新しいリポジトリを作成（Public。データは暗号化済みなので数字は公開されません）
2. このフォルダをそのリポジトリに push
3. リポジトリの **Settings → Secrets and variables → Actions → New repository secret** で次の3つを登録
   | 名前 | 内容 |
   |---|---|
   | `EPOS_ID` | e-pos 管理画面のログイン ID |
   | `EPOS_PASSWORD` | e-pos 管理画面のパスワード |
   | `DASHBOARD_PASSWORD` | ダッシュボードを見るためのパスワード（12文字以上推奨・e-pos とは別のもの） |
   - スタッフ権限でログインする場合は **Variables** に `EPOS_PERMISSION` = `2` を追加
4. **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にする
5. **Actions → 日報データ更新 → Run workflow** で初回実行
6. 完了後、`https://<ユーザー名>.github.io/<リポジトリ名>/` を開いてパスワードを入力

スマホのホーム画面に追加しておくと便利です。

## よくある操作

- **今すぐ更新したい** … Actions → 日報データ更新 → Run workflow
- **ダッシュボードのパスワードを変えたい** … `DASHBOARD_PASSWORD` を変更し、`docs/data.enc.json` を削除して Run workflow（全期間を取り直します）
- **e-pos のパスワードを変えた** … `EPOS_PASSWORD` を更新するだけ
- **取得に失敗した** … GitHub からメールが届きます。Actions のログにエラー理由が出ます

## ファイル

- `scripts/epos.mjs` … e-pos ログインと集計画面の読み取り
- `scripts/crypto.mjs` … 暗号化
- `scripts/update.mjs` … 取得・保存の本体
- `docs/` … ダッシュボード（index.html / app.js / style.css）
- `.github/workflows/update.yml` … 毎日の自動実行と公開
