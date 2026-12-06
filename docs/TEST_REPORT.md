# CoolWalk Tokyo 実装テスト報告

実施日: 2026-08-15（Asia/Tokyo）

## 結果

要件定義書 v0.2 の縦切りプロトタイプに、任意地点のジオコーディング、実歩行ルート候補、OSM建物・樹木・地下／屋内通路を使った日時別日陰評価を接続した。2026-08-15の追加検証ではGoogle Maps本番表示、Google Placesの駅・建物候補、検索結果キャッシュ、建物影の可視化、Valhalla障害時のOSRMフォールバック、建物貫通排除、案内表示を確認した。

## 自動テスト

| 対象 | コマンド | 結果 |
|---|---|---|
| TypeScript / Nuxt | `npm run typecheck` | 成功 |
| 評価・経路・地理・API | `npm test` | 7 files / 32 tests 成功 |
| PLATEAU CityGML前処理 | `.venv/bin/python -m unittest scripts.tests.test_preprocess_plateau -v` | 2 tests 成功 |
| Workers型検査 | `npx tsc --noEmit -p worker/tsconfig.json` | 成功 |
| 本番ビルド / PWA | `npm run build` | 成功。Service Worker生成を確認 |
| Workersパッケージ | `npm run worker:dry-run` | 成功 |

`npm run check` で型検査、32件のテスト、Nuxt本番ビルド、Worker dry-runを一括実行し成功した。Google Mapsは公式ローダーから実行時に読み込むため、地図SDKはNuxtのクライアントチャンクへ同梱しない。

## ランダム駅ペア実データ試験

東京の候補リストから3組を無作為抽出し、2026-08-14 15:30、最大迂回率20%でローカルWorkerへ `/api/plan` を実行した。

| 出発→目的地 | 通常 | CoolWalk | 結果 |
|---|---:|---:|---|
| 秋葉原駅→上野駅 | 2,277m / Cool 34 | 2,277m / Cool 34 | 通常ルート自体が最良のため一致 |
| 御茶ノ水駅→東京ドーム | 1,465m / Cool 26 | 1,739m / Cool 28 | 別経路を選択、建物貫通0m |
| 飯田橋駅→神楽坂駅 | 1,405m / Cool 33 | 1,495m / Cool 73 | 別経路を選択、建物貫通0m |

3組すべてで環境モードは `osm-buildings-trees-and-shelter`、案内手順は8〜20件生成された。曖昧な「池袋駅」は東京・豊島区へ解決されることも別途確認した。

## CoolWalk候補復旧後の本番試験

2026-08-15 15:30、最大迂回率20%で東京の12地点をシャッフルし、次の4組を無作為抽出してデプロイ済みWorkerへ実行した。

| 出発→目的地 | HTTP | 環境 | 結果 |
|---|---:|---|---|
| 池袋駅→上野駅 | 200 | `sun-only-estimate` | 公開Overpass障害のため通常経路を採用 |
| 日本武道館→皇居東御苑 | 200 | `osm-buildings-trees-and-shelter` | 通常経路自体が最良のため一致 |
| 浅草寺→渋谷駅 | 200 | `sun-only-estimate` | 公開Overpass障害のため通常経路を採用 |
| 代々木公園→東京ドーム | 200 | `sun-only-estimate` | 公開Overpass障害のため通常経路を採用 |

候補復旧の陽性確認として東京駅→秋葉原駅も実行し、通常2,437m・Cool 28に対し、OSRM右コリドーのCoolWalk 2,625m・Cool 36を選択した。距離増加は約7.7%で制約内、Cool Scoreは8ポイント改善した。Valhallaの2プロファイルが同一経路だけを返した場合に、重複除去後の候補数を判定してOSRMの直接・左右コリドーへ3リクエストする回帰テストも追加した。

## 環境取得・アイコン・キャッシュ削除の再検証

従来の建物・樹木・地下／屋内をまとめたOverpass問い合わせが2エンドポイントで各22秒タイムアウトし、全区間を日なた扱いにしていたことをWorkerログで確認した。3カテゴリへ分割し、GET結果を1時間キャッシュ、カテゴリ単位の部分成功を使うよう修正した。

- 本番APIの東京駅→秋葉原駅で、通常2,437m・Cool 27・日陰率32%・最大連続日なた757mに対し、CoolWalk 2,625m・Cool 36・日陰率41%・最大連続日なた458mの別経路を確認。
- 本番画面のPlaces候補から同区間を検索し、通常2.30km・Cool 14・日陰率20%・連続日なた1,331mに対し、CoolWalk 2.69km・Cool 20・日陰率26%・連続日なた987mを確認。
- 初回API応答7.72秒、同一環境問い合わせの再実行1.30秒を確認。
- 2048pxの`newicon.png`から192px、512px、Apple Touch Iconを生成し、本番ヘッダー画像のnatural size 192×192とPWA manifestを確認。
- キャッシュ削除操作で既存3件を削除後、検索で1件を保存し、再度の操作で1件削除の通知を確認。
- 本番画面のコンソール警告・エラー0件を確認。

## Cloudflare Workersデプロイ

- Worker: `coolwalk-tokyo-api`
- URL: <https://coolwalk-tokyo-api.tokyo-odh-095.workers.dev>
- デプロイ時Worker Startup Time: 18ms
- Worker Version: `205c8e85-97f0-4c95-8d20-06804f4f9c3e`
- R2: `coolwalk-gis-data`（APAC、Standard、Binding `GIS_BUCKET`）
- `/health`: `status: ok`、`datasetVersion: osm-live-2026-08` を確認
- `/api/plan`: 御茶ノ水駅→東京ドームで通常1,365m・Cool 3に対し、CoolWalk 1,412m・Cool 16の別経路、建物貫通0m、案内16件を確認
- Valhallaが30秒で応答しない状態を再現し、8秒後に歩行者向けOSRMへ切り替えて200を返すことを確認
- Overpassのカテゴリ部分障害時は取得済みカテゴリで評価を継続し、全失敗時は `sun-only-estimate` へフォールバックすることを確認
- Workers Static Assetsで `.output/public` を同梱し、ルート `/` でNuxt画面、`/api/*` と `/health` でWorker APIを配信
- Google Maps版を本番URLで操作し、任意地点検索、S/Gオーバーレイ、Google著作権表示、エラーオーバーレイ0件、コンソール警告・エラー0件を確認
- 初期表示から自動検索を除去し、「検索すると地図を表示します」の待機状態になることを確認
- 同一地点・日時の2回目の検索はCache Storageから約0.39秒で復元し、キャッシュ表示メッセージを確認

## 追加した自動テスト

- Valhalla polyline6の復号と実ルートGeoJSON生成
- 建物影・樹木近接を含む5mサンプル評価と区間分類
- 複数候補から最短距離+20%以内でCoolWalkを選ぶ処理
- 任意地点 `/api/geocode` と `/api/plan` のプロバイダmock統合
- 外部API応答の座標・候補・環境データ検証
- Valhalla障害時にOSRM候補と案内へ切り替わる統合テスト
- Valhallaの重複候補を1本として扱い、OSRMの左右コリドー候補を補充する回帰テスト
- 別経路が涼しくない場合は表示差を作るためだけに強制選択しない回帰テスト

## 実ブラウザ試験

本番Cloudflare Workers URLをCodex in-app Browserで操作した。

- 「御茶ノ水駅」から「東京ドーム」を検索し、通常1.36km・Cool 3に対してCoolWalk 1.41km・Cool 16を表示。
- Places候補で「御茶ノ水駅」5件（駅・ホテル・施設）と「東京ドーム」5件（施設・ホテル・ホール等）を表示し、選択した地点座標で検索できることを確認。
- Google Maps道路地図、開始S・終了G、Google著作権表示、凡例、通常／CoolWalk線の更新をDOMで確認。
- 2026-08-15 12:56の再検証では建物影167件を境界付きポリゴンとして描画し、凡例へ件数を表示。地下・屋内、街路樹、長い日なたの凡例が点線ではなく実線であることを画面確認。
- 比較文で最大連続日なたが1,154mから586mへ減少することを確認。
- `ナビを開始` で案内画面へ遷移し、11m先直進、残り1,412m・19分、日陰率17%、東京ドームの目的地を確認。
- 旧Google MarkerをMap ID不要のOverlayViewへ置換し、修正後の新規タブでコンソール警告・エラー0件を確認。
- in-app Browserで候補ドロップダウンと影描画済み地図のスクリーンショットを取得。ページ識別・DOM・`data-shadow-count`・コンソールも併用し、警告・エラー0件を確認。モバイル390×844の再検証は未完了。

`docs/qa/` の画像はv0.2固定fixture時の回帰証跡として保持する。任意地点対応の最終確認画像はリポジトリ外のテスト成果物として取得した。

## 残る運用・精度課題

- 公開Nominatim、Valhalla、OSRM、OverpassにはSLAがないため、本番はセルフホストまたは契約サービスへ切り替える。
- OSMの建物高さ・樹木位置の欠損率は地域差があり、日陰率は推定値である。
- PLATEAU新宿区2025全量のR2投入と、任意地点のOSM建物との切替は未実施。
- 実機屋外GPSでの精度閾値・到着距離の最終調整は未実施。
