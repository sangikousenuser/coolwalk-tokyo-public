# CoolWalk Tokyo

**最短より、最涼ルート。** 建物の影・街路樹・地下通路を、歩く日時の太陽位置に合わせて評価し、「その時間にいちばん涼しく歩ける道」を提案する徒歩ナビです。

都知事杯オープンデータ・ハッカソン2026 に向けて個人で開発しました。

- **デモ:** <https://coolwalk-tokyo-api.tokyo-odh-095.workers.dev>
  （例: 出発地「御茶ノ水駅」、目的地「東京ドーム」で検索）
- **発表資料:** [2分ピッチ PDF](./output/pdf/CoolWalk_Tokyo_2min_pitch_2026.pdf)

![最短ルートとCoolWalkルートの比較画面](./output/submission/screenshots/01_route_comparison_1600x900.png)

> 御茶ノ水駅 → 東京ドーム（8/23 17:00）。3分多く歩く代わりに、最大連続日なたを 702m → 372m に減らせるルートを提示しています。

## なぜ作ったか

全国の熱中症による救急搬送は、2021年の約4.8万人から2024年の約9.8万人へ、3年で約2倍に増えています。一方で、一般的な経路検索は距離と時間が中心で、時刻によって動く建物の影や、街路樹・地下通路を「選ぶ理由」にできません。

自分自身、真夏は暑さで外に出る気が起きず、日傘を差しても照り返しがつらいと感じていました。「少し遠くても涼しい道」を、数字で比べて選べるようにしたいと考えたのが出発点です。

## 主な機能

| 機能 | 内容 |
|---|---|
| ルート比較 | Google の最短ルートと CoolWalk ルートを、所要時間・距離・推定日陰率・最大連続日なた・Cool Score で並べて比較 |
| 時刻による再評価 | 10:00〜18:00 のスライダーで時刻を動かすと、建物の影とルート評価がその場で再計算される |
| 地図への重ね合わせ | 建物の影、街路樹、地下・屋内区間、長い日なた区間を色分けして表示 |
| GPS ナビ | 現在地への追従、曲がり角の案内、「約120m先に日陰」などの先読み、ルートを外れたときの自動再検索 |
| 周辺の涼みスポット | 給水スポット・公園・クールスポット・ミストを表示（参考情報のみ。スコアには使わない） |
| PWA | ホーム画面に追加してアプリのように使える |

<table>
  <tr>
    <td width="68%"><img src="./output/submission/screenshots/02_shadow_time_analysis_1600x900.png" alt="14時の建物影とルート上の日陰判定"></td>
    <td width="32%"><img src="./docs/qa/navigation-mobile.jpg" alt="スマートフォンのナビ画面"></td>
  </tr>
  <tr>
    <td>時刻を 14:00 に変えると影が短くなり、この時間は最短ルートがそのまま最適と判定される</td>
    <td>スマートフォンのナビ画面</td>
  </tr>
</table>

## 仕組み

```mermaid
flowchart TD
  A["① 出発地・目的地を入力（Google Places）"] --> B["② 歩行ルート候補を取得（Google Routes：最短・代替・左右コリドー）"]
  B --> C["③ 周辺の建物・樹木・地下/屋内を取得（OSM / Overpass）"]
  C --> D["④ 日時から太陽位置を計算し、建物ごとの影を作る（SunCalc）"]
  D --> E["⑤ ルートを 5m ごとに 日陰・樹木・日なた に分類"]
  E --> F["⑥ Cool Score で比較し、最短 +20% 以内から最も涼しいルートを選ぶ"]
  F --> G["⑦ 地図に表示し、GPS でナビ"]
```

### 影の計算

影の長さは `建物の高さ ÷ tan(太陽高度)`（上限 250m）で求め、太陽と反対の方向へ建物の形を投影して影ポリゴンを作ります。たとえば高さ 30m の建物は、太陽高度 30° のとき約 52m の影を落とします。ルート上に 5m 間隔で置いた点が影ポリゴンに入れば日陰、地下・屋内・屋根付き通路も日陰として扱います。

### Cool Score

日陰率・街路樹率・日なたの途切れやすさを加点し、長く続く日なたを減点して 0〜100 に収めます。

```
Cool Score = 15 + 65×日陰率 + 15×街路樹率 + 20×連続性 − 減点
```

日なたが 20m を超えて続くと段階的に減点が大きくなり、日陰に入ると連続距離がリセットされます。候補は「最短距離の +20% 以内」に限り、その中で最高点のルートを選びます。最短ルートのほうが涼しければ、そのまま最短ルートを採用します。

## 工夫した点

- **候補が同じ道ばかりにならないようにした**
  Google の代替ルートだけでは似た経路しか出ないことが多かったため、出発地と目的地を結ぶ線の左右に経由点を置いた「コリドー候補」を追加し、形の異なる候補を比較できるようにしました。
- **建物を突き抜けるルートを除外した**
  5m ごとの点が建物の内部に入る区間を検出し、建物を貫通する候補を除外しています。地下・屋内通路は除外せず、日陰として使えるようにしています。
- **外部 API が一部落ちても止まらないようにした**
  建物・樹木・屋根付き通路をカテゴリごとに分けて並列に取得し、一部が失敗しても取れたデータで評価を続けます。すべて失敗した場合は太陽位置のみの控えめな推定に切り替えます。
- **利用規約を確認し、それに合わせて設計を変えた**
  公開の OSM ルーティングサーバー（Valhalla / OSRM / Nominatim）の利用条件を確認し、公開デモでは経路取得を Google Routes に一本化しました。Google 由来の検索結果は永続キャッシュせず、ページ内のメモリにだけ保持しています。OSM の帰属表示、利用規約、プライバシーポリシーも用意しました。確認内容は [API・データ利用規約確認](./output/submission/API・データ利用規約確認.md) にまとめています。
- **テストを書いて計算を検証した**
  影の計算、スコア、ルート選択、GPS の逸脱判定、API の入出力検証などを Vitest で 33 ケース、PLATEAU 前処理を Python で 2 ケーステストしています。

## 技術スタック

| 領域 | 使用技術 |
|---|---|
| フロントエンド | Nuxt 4 / Vue 3 / TypeScript / PWA (`@vite-pwa/nuxt`) |
| 地図・経路 | Google Maps JavaScript API / Places API (New) / Routes API |
| 影・スコア計算 | SunCalc、自作の幾何計算（`shared/`） |
| API | Hono / Zod（入出力検証）/ Cloudflare Workers |
| 配信・ストレージ | Cloudflare Workers Static Assets / R2 |
| データ | OpenStreetMap（Overpass API）、東京都オープンデータ、PLATEAU（前処理のみ） |
| GIS 前処理 | Python（CityGML → メッシュ単位の GeoJSON） |
| テスト | Vitest / Python unittest |

## 開発体制

企画、要件定義、アルゴリズム設計、フロントエンドと API の実装、テスト、デプロイ、発表資料の作成まで、すべて個人で担当しました。

実装には生成AI（OpenAI Codex）を活用しました。要件の分解、実装案の比較、コードとテストの作成、ブラウザでの動作確認に使っています。出力はそのまま採用せず、実際のルートで日陰率や影の表示を確かめ、利用規約やデータの出典も公式情報で照合したうえで取り込みました。

## 現在の課題と今後

- 時間帯や場所によっては最短ルートと同じ結果になり、必ず涼しい道が見つかるわけではありません。
- 影は建物の高さからの近似です。OSM の高さ情報が欠けている建物は既定値で計算しており、樹冠の透け具合や地形も考慮していません。
- 建物・樹木データは公開の Overpass API から取得しているため、低トラフィックのデモ用途に限っています。
- 今後は、実測による影推定の補正、PLATEAU の 3D 建物データの本格的な利用、SLA のあるデータ基盤への移行に取り組みたいと考えています。

## ローカルで動かす

Node.js と、Maps JavaScript API・Places API (New)・Routes API を有効にした Google Maps のブラウザ用 API キーが必要です。

```bash
npm install
echo 'GOOGLE_MAPS_BROWSER_KEY=<your-key>' > worker/.dev.vars
npm run worker:dev   # API: http://127.0.0.1:8787
```

別のターミナルで:

```bash
npm run dev          # 画面: http://localhost:3000
```

位置情報は localhost か HTTPS でのみ使えます。

<details>
<summary>テスト・デプロイ・PLATEAU 前処理</summary>

### テスト

```bash
npm test
npm run typecheck
npm run check        # 型チェック + テスト + ビルド + デプロイのドライラン
```

PLATEAU 前処理のテスト:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-gis.txt
.venv/bin/python -m unittest scripts.tests.test_preprocess_plateau -v
```

### デプロイ（Cloudflare Workers）

画面と API は同じ Worker から配信します。ルート URL では Nuxt の静的画面を、`/api/*` と `/health` では API を返します。

```bash
npx wrangler secret put GOOGLE_MAPS_BROWSER_KEY --config worker/wrangler.jsonc
CLOUDFLARE_ACCOUNT_ID=<your-account-id> npm run worker:deploy
```

API キーは Google Cloud Console で、使う API と HTTP リファラーを本番ドメインに限定してください。Cloud ベースの地図 ID を使う場合は、`GOOGLE_MAPS_MAP_ID` も Worker Secret に設定します。

### API

| エンドポイント | 内容 |
|---|---|
| `POST /api/plan` | ルート候補の日陰評価 |
| `GET /api/maps/config` | Google Maps のブラウザ用設定 |
| `GET /api/data/mesh/:meshCode` | 前処理済み PLATEAU メッシュを R2 から取得 |
| `GET /health` | ヘルスチェック |

旧 OSM ルーティング API（`/api/geocode`、`/api/routes/*`、`/api/navigation/reroute`）は、利用条件に合わせて HTTP 410 を返します。

### PLATEAU 前処理

```bash
.venv/bin/python scripts/preprocess_plateau.py \
  /path/to/13104_shinjuku-ku_pref_2025_citygml_1_op/udx/bldg \
  --output ./data/plateau/buildings
```

建物の高さは `measuredHeight` を優先し、欠けている場合は LOD1 の Z 範囲、それもなければ既定値 10m を使います。

</details>

## ディレクトリ構成

```text
app.vue / components/     画面（地図、地点の入力補完、ルートカード、GPS ナビ）
composables/              Google Maps / Routes の読み込みと候補生成
shared/coolwalk-engine.ts Cool Score と日なたペナルティ
shared/geo.ts             太陽位置・影ポリゴン・点の内外判定
shared/live-routing.ts    実ルートの日陰評価と案内文の生成
shared/navigation.ts      GPS の追従・逸脱判定・到着判定
worker/src/               Hono API と Overpass 接続
scripts/                  PLATEAU 前処理（Python）
tests/                    Vitest テスト
```

## データの出典

- 地図・経路: Google Maps Platform
- 建物・樹木・地下/屋内・公園など: © OpenStreetMap contributors（[ODbL](https://www.openstreetmap.org/copyright)）
- 給水スポット: 東京都水道局「Tokyowater Drinking Station一覧」（CC BY）
- クールスポット: 東京都熱中症対策ポータル

日陰率や涼しさは推定値です。熱中症対策として、休憩や水分補給をあわせて行ってください。

詳しくは [データソース](./DATA_SOURCES.md)、[実装テスト報告](./docs/TEST_REPORT.md) を参照してください。
