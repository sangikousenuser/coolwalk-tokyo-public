# CoolWalk Tokyo API・データ利用規約確認

確認日: 2026-08-23（JST）<br>
対象: 公開デモと現在のmain実装<br>
結論: **先の確認で高優先とした指摘は実装上解消した。ただし、公開Overpassへの依存とGoogle Cloud Consoleの設定確認は残る。**

> 本文は公式情報と実装を照合した技術的チェックであり、法律上の助言ではありません。

## 修正済み

### 1. 公開利用規約とプライバシーポリシー

判定: **修正済み**

- `public/terms.html` と `public/privacy.html` を追加した
- Google Maps Platform、Googleプライバシー、OSM/ODbL、Cloudflareへのリンクを記載した
- 入力値・位置情報・外部API送信・ログ・キャッシュを説明した
- ルート検索画面から常時到達できるリンクを追加した

根拠: [Google Maps Platform Terms](https://cloud.google.com/maps-platform/terms), [Places API policies](https://developers.google.com/maps/documentation/places/web-service/policies), [Routes API policies](https://developers.google.com/maps/documentation/routes/policies)

### 2. FOSSGIS Valhalla・OSRMの公開サーバー利用

判定: **公開経路から除去済み**

- 最短歩行ルートはGoogle Maps JavaScript APIのRoutes Libraryで取得し、Routes API未有効時もGoogleの歩行経路サービスへ自動フォールバックする
- Cool Walkの候補もGoogle Routesの代替ルートと左右コリドー候補で生成する
- `/api/routes/shortest`、`/api/routes/coolwalk`、`/api/navigation/reroute` はHTTP 410とし、FOSSGISへリクエストしない
- 旧プロバイダー実装は参照用にソース内へ残るが、公開APIからは到達不可

根拠: [FOSSGIS利用条件](https://fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/), [Google Routes Library](https://developers.google.com/maps/documentation/javascript/routes/get-a-route)

### 3. OpenStreetMapの帰属表示

判定: **修正済み**

- 画面に `© OpenStreetMap contributors` とODbL説明ページへのリンクを常時表示した
- `地図の誤りを修正` をFix the Mapへリンクした
- Googleの地図帰属表示はGoogle Map上で引き続き保持する

根拠: [OSM Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines), [OSM copyright](https://www.openstreetmap.org/copyright)

### 4. Nominatimのグローバル流量制御

判定: **公開経路から除去済み**

- 地名・施設名の候補と地点解決はGoogle Places / Google Routesを使用する
- `/api/geocode` はHTTP 410とし、公開アプリからNominatimを呼び出さない

根拠: [Nominatim Usage Policy](https://operations.osmfoundation.org/policies/nominatim/)

### 5. Google Places / Routes由来コンテンツの永続キャッシュ

判定: **修正済み**

- Cache Storageへの6時間保存を廃止した
- 同じページを開いている間のメモリ内のみ、最大8件を保持する
- ページリロードで消去され、画面の削除ボタンから即時削除できる
- 旧バージョンのCache Storageも削除ボタンで掃除する

根拠: [Places API policies](https://developers.google.com/maps/documentation/places/web-service/policies), [Routes API policies](https://developers.google.com/maps/documentation/routes/policies)

### 6. 推定値の明示

判定: **修正済み**

画面と利用規約に、日陰・涼しさは推定値であり、医療・安全判断を代替しない旨を明記した。

## 残る制約と提出者の確認事項

### 公開Overpass

判定: **審査用の低トラフィック・プロトタイプに限定**

建物・樹木・地下／屋内経路は公開Overpassから候補周辺だけを取得する。出力上限、タイムアウト、部分失敗時の継続は実装済みだが、一般公開規模へ拡大する前にセルフホスト、事前タイル化、または契約データ基盤へ移行する。

根拠: [Overpass commons](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html)

### Google Cloud Console（リポジトリからは確認不可）

- HTTPリファラーを公開Workersドメインとローカル開発環境に限定する
- API制限をMaps JavaScript API、Places API (New)、Routes APIのみにする
- 請求アラートとクォータ上限を設定する

## 提出前チェックリスト

- [x] 公開利用規約とプライバシーポリシーを追加した
- [x] FOSSGIS Valhalla / OSRMを公開経路から除去した
- [x] `© OpenStreetMap contributors`、ODbL、Fix the Mapを表示した
- [x] Nominatimを公開経路から除去した
- [x] Places / Routes由来結果の永続キャッシュを廃止した
- [x] 「推定値であり医療・安全判断を代替しない」と表示した
- [x] Overpassを低トラフィックの審査デモに限定する
- [ ] Google APIキーのリファラー・API制限をCloud Consoleで最終確認する
- [ ] 請求アラートとクォータ上限をCloud Consoleで最終確認する
- [ ] 提出用スライド・画像・動画でGoogleとOSMの帰属を隠していないか確認する

## その他のライセンス

- OpenStreetMap: ODbL。画面と公開ポリシーで帰属表示済み
- 東京都水道局「Tokyowater Drinking Station一覧」: CC BY。地図レイヤーとスライドで東京都水道局を出典表示する
- 東京都熱中症対策ポータルのクーリングシェルター／クールシェアスポット一覧: 施設名の照合と公式一覧への参照に限定し、画像・広報制作物は転載しない。公開CSVの再利用条件は一般公開拡大前に東京都へ最終確認する
- SunCalc 2.0.1: BSD-2-Clause。再配布物でライセンス表示を保持する
- Cloudflare Workers: 通常のWorkers利用として特有の違反は確認できない。アカウントの契約、クォータ、ログ保持は提出者設定に従う

## 参考にした過去受賞作

- [2025都知事杯「YORUMICHI」](https://odhackathon.metro.tokyo.lg.jp/collection/86/?year=2025)
- [2024都知事杯「HITS」](https://note.com/tokyo_odh/n/nff55c25209a3)
- [過去作品一覧](https://odhackathon.metro.tokyo.lg.jp/collection/?isFinalist=true)
