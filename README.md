# CoolWalk Tokyo プロトタイプ

「最短ではなく、その時間に一番涼しく歩きやすい道」を提案する、CoolWalk Tokyo 要件定義書 v0.2 の縦切り実装です。住所・駅名・施設名・現在地を使い、任意の出発地から目的地までの歩行ルートを検索できます。

## 実装範囲

- Nuxt 4 / Vue 3 / TypeScript / Google Maps JavaScript API
- Google Places Autocompleteによる駅・建物・施設候補
- Google Routes Library（未有効時はMaps JavaScript APIのGoogle歩行経路）による最短ルートと代替・左右コリドー候補のCoolWalk比較
- Overpassから建物・樹木・地下／屋内を分割取得し、部分障害時も継続する日時別の影・日陰率推定
- 5mサンプルのCool Point、Sun Streak Penalty、Cooling Reset、0〜100正規化
- 最短 / CoolWalk 比較、時刻スライダーによる影・ルート更新
- 同一ページ内だけで検索結果を再利用するセッションメモリ（最大8件、旧版の永続キャッシュも画面から削除）
- Google道路地図上への最短／CoolWalkルート、影、街路樹、地下・屋内区間の重ね合わせ
- Browser Geolocation API、GPS精度フィルター、マップマッチング、残距離・時間
- 方向差による曲がり角分類、連続逸脱検知、現在時刻での再ルート、20m到着判定
- Hono / Cloudflare Workers API、Zod応答検証、タイムアウト、キャッシュ、R2読み出し口
- CityGMLをメッシュGeoJSONへ変換するPLATEAU Python前処理
- `newicon.png`を使用したPWA manifest / favicon / service worker

## データ接続の境界

任意地点の候補、地点解決、歩行ルートはGoogle Maps Platformに接続済みです。最短はGoogleの基準ルートをそのまま表示し、CoolWalkは形状が異なるGoogle候補のうち最短距離+20%以内を日陰評価します。建物・樹木・地下／屋内の環境データだけを公開Overpassから取得するため、審査用の低トラフィックデモに限定します。

本番公開では各サービスをセルフホストするか、SLA付きプロバイダーへ変更してください。PLATEAUの前処理機能とR2読み出し口はありますが、任意地点検索時の建物は現状OSMを使用し、PLATEAU全量には接続していません。詳細は[実装状況](./docs/IMPLEMENTATION_STATUS.md)と[データソース](./DATA_SOURCES.md)を参照してください。

## 起動

```bash
npm install
npm run worker:dev
```

別のターミナルで:

```bash
npm run dev
```

フロントエンドは通常 `http://localhost:3000`、Workers APIは `http://127.0.0.1:8787` で起動します。位置情報はlocalhostまたはHTTPSでのみ利用できます。APIの接続先は環境変数で変更できます。

```bash
NUXT_PUBLIC_COOLWALK_API_BASE=https://api.example.com npm run build
```

Workers側のプロバイダーは `worker/wrangler.jsonc` の次の変数で変更できます。

| 変数 | 用途 |
|---|---|
| `OVERPASS_BASE_URL` | 経路周辺の建物・樹木 |

Google Mapsはブラウザ用APIキーをソースへ保存せず、Worker Secretから配信します。Maps JavaScript API、Places API (New)を有効化し、推奨のRoutes Libraryを使う場合はRoutes APIも有効化してください。キーはAPI制限とHTTPリファラー制限で本番ドメインに限定します。

```bash
npx wrangler secret put GOOGLE_MAPS_BROWSER_KEY --config worker/wrangler.jsonc
```

Cloudベースの地図IDを使用する場合だけ、任意で `GOOGLE_MAPS_MAP_ID` もWorker Secretとして設定できます。

## Cloudflare Workers

画面とAPIは同じCloudflare Workerへデプロイ済みです。ルートURLではNuxtの静的画面を配信し、`/api/*` と `/health` はWorker APIとして処理します。

- URL: <https://coolwalk-tokyo-api.tokyo-odh-095.workers.dev>
- R2: `coolwalk-gis-data`（APAC、Binding `GIS_BUCKET`）

再デプロイ（Cloudflare アカウントIDは `CLOUDFLARE_ACCOUNT_ID` 環境変数で指定）:

```bash
npm run worker:dry-run
npm run worker:deploy
```

ローカルのフロントエンドからデプロイ済みAPIを利用する場合:

```bash
NUXT_PUBLIC_COOLWALK_API_BASE=https://coolwalk-tokyo-api.tokyo-odh-095.workers.dev npm run dev
```

## API

- `POST /api/plan`: Google歩行ルート候補の日陰評価を実行
- `/api/geocode`、`/api/routes/*`、`/api/navigation/reroute`: 旧OSMルーティングAPIのためHTTP 410
- `GET /api/maps/config`: リファラー制限済みGoogle Mapsブラウザ設定
- `GET /api/data/mesh/:meshCode`: 前処理済みPLATEAUメッシュをR2から取得
- `GET /health`: ヘルスチェック

## テスト

```bash
npm test
.venv/bin/python -m unittest scripts.tests.test_preprocess_plateau -v
npm run typecheck
npx tsc --noEmit -p worker/tsconfig.json
npm run build
npm run worker:dry-run
```

GIS前処理用の環境を初回だけ作る場合:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-gis.txt
```

## PLATEAU前処理

```bash
.venv/bin/python scripts/preprocess_plateau.py \
  /path/to/13104_shinjuku-ku_pref_2025_citygml_1_op/udx/bldg \
  --output ./data/plateau/buildings
```

各建物について `measuredHeight` を優先し、欠損時はLOD1 Z範囲、最後に明示的な `estimated-default-10m` を使用します。座標系は `srsName` を読み、属性名やEPSGをデータセット名だけから決め打ちしません。

## 構成

```text
app.vue / components/     Nuxt UI、Google Maps、Places候補、GPSナビ
utils/route-cache.ts      同一ページ内のセッションキャッシュ
shared/live-routing.ts    実ルートの日陰評価、区間・案内生成
shared/                   評価、経路、地理、デモ用アルゴリズムfixture
worker/src/providers.ts   Overpass環境データ接続（旧プロバイダー参照実装を含む）
worker/src/index.ts       Hono API
scripts/                  PLATEAU Python前処理
tests/                    アルゴリズム・APIテスト
```

自動テストとブラウザ試験は[実装テスト報告](./docs/TEST_REPORT.md)にまとめています。
