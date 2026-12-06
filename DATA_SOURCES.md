# CoolWalk Tokyo データソース記録

確認日: 2026-08-23（JST）

## PLATEAU 建築物

| 項目 | 採用内容 |
|---|---|
| 提供元 | 国土交通省 Project PLATEAU / G空間情報センター |
| データセット | [3D都市モデル（Project PLATEAU）新宿区（2025年度）](https://www.geospatial.jp/ckan/dataset/plateau-13104-shinjuku-ku-2025) |
| 配布物 | `13104_shinjuku-ku_pref_2025_citygml_1_op.zip`（CityGML、約773MB）、3D Tiles / MVT配布物 |
| 製品仕様 | 配布物は3D都市モデル標準製品仕様書 V5。国交省の現行公開仕様は[第5.1版](https://www.mlit.go.jp/plateau/libraries/handbooks/) |
| 対象LOD | 建築物 LOD1（影計算用）。配布物にはLOD2も含まれるがプロトタイプでは利用しない |
| Footprint | `bldg:lod0FootPrint` → `bldg:lod0RoofEdge` → `bldg:lod0MultiSurface` → LOD1最下面の順でフォールバック |
| 高さ | `bldg:measuredHeight` → LOD1 geometry の maxZ-minZ → 10m推定値（`heightSource`で区別） |
| 座標系 | CityGMLの `srsName` を必ず読む。標準は[JGD2011経緯度＋東京湾平均海面標高 EPSG:6697](https://www.mlit.go.jp/plateaudocument/toc7/toc7_02/toc7_02_03/_crs/)で、WGS84/EPSG:4326へ変換 |
| 空間分割 | 建物重心からJIS X 0410第3次地域メッシュ（8桁、約1km）へ分割 |
| ライセンス | Project PLATEAUサイトポリシーに基づき商用利用を含む利用が可能。成果物公開時はデータセットページの最新記載を再確認する |

### 高さ採用理由

`measuredHeight` は地上最低点から最高点までの計測高さです。一方、LOD1上面はFootprint内点群の中央値が原則で、両者は一致しない場合があります。CoolWalkではまず提供属性を採用し、欠損時だけLOD1相対Zを用います。影精度を説明できるよう、どの方法を使ったかを建物ごとの `heightSource` に保存します。

## 地点検索・道路・背景地図

| 項目 | 採用内容 |
|---|---|
| 地点検索 | [Google Places API (New)](https://developers.google.com/maps/documentation/places/web-service/overview) で住所・駅・施設候補を表示する |
| 歩行ルート | [Google Routes Library / Routes API](https://developers.google.com/maps/documentation/javascript/routes/overview) から歩行可能な最短・代替候補を取得する。旧Valhalla / OSRM公開経路はHTTP 410で停止済み |
| 建物・樹木 | [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) で選択ルートの代表点周辺を取得。建物 `height` / `building:levels` と自然木・街路樹を利用 |
| 道路データ | Valhalla、OSRM、Overpassが参照するOpenStreetMap。固定デモグラフは回帰試験fixtureとしてのみ保持 |
| OSMライセンス | [Open Data Commons ODbL](https://www.openstreetmap.org/copyright)。経路・建物・樹木データはOSM由来として表示する |
| ベースマップ | [Google Maps JavaScript API](https://developers.google.com/maps/documentation/javascript/overview) の道路地図。公式ローダーを使い、CoolWalkの経路・影・樹木をGoogle Maps Overlayとして重ねる |
| Google Maps認証 | ブラウザ用APIキーをWorker Secretで管理し、Maps JavaScript APIだけにAPI制限、本番WorkerドメインだけにHTTPリファラー制限を設定する |
| 本番方針 | Google Maps Platformの利用規約、課金、クォータを確認する。Googleが返した経路形状を保持したまま、OSMの建物・街路樹・地下／屋内情報で環境評価する |
| OSM標準タイル | `tile.openstreetmap.org` は使用しない。コミュニティサーバーの[Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/)により大量利用・オフライン取得が禁止されるため |

## 街路樹

任意地点検索ではOSMの `natural=tree` を利用します。街路樹は `+1` の快適性だけに使い、建物影と判定されない限りSun Streakをリセットしません。回帰試験用には新宿のデモ点群も保持しています。本番投入時は東京都・自治体の公開データについて更新日、位置精度、樹種・樹冠属性、利用規約を確認し、補完する余地があります。

## 周辺施設レイヤー（表示専用）

| 種類 | データと使い方 |
|---|---|
| 給水スポット | 東京都水道局の[Tokyowater Drinking Station一覧](https://spec.api.metro.tokyo.lg.jp/spec/t000019d0000000003-b502aeff51a15dabe9e8da0bc18f0928-0)（CC BY）を緯度・経度の範囲で取得し、OSMの `amenity=drinking_water` で補完 |
| 公園 | OSMの `leisure=park` |
| クールスポット | [東京都熱中症対策ポータルの公開一覧](https://wbgt.metro.tokyo.lg.jp/effort/coolshare/search.html)にある施設名と、OSMの図書館・区市町村施設・コミュニティ施設の名称を照合。座標はOSM側だけを採用し、誤った位置を生成しない |
| ミスト・噴水 | OSMの `amenity=mist_spraying_cooler`、`amenity=fountain`、`fountain=splash_pad` など |

4種類は地図上で個別にON/OFFできます。これらは休憩・給水先を探すための表示情報であり、**Cool Scoreやルート候補の選定には一切加点しません**。施設の開放時間・飲用可否・稼働状況は現地表示や施設公式情報を優先します。

## 計算ライブラリ

| ライブラリ | 用途・採用理由 |
|---|---|
| [SunCalc 2.0.1](https://github.com/mourner/suncalc) | ブラウザ/Workersで共用できる小さなESM。2.xは大気差補正済み太陽高度（度）と北を0°とする時計回り方位角（度）を返す |
| lxml 6.x | CityGMLを全量DOM化せず `iterparse` するため |
| pyproj 3.6.x | Python 3.9で利用可能なPROJ座標変換。入力CRSからEPSG:4326への軸順を明示的に扱う |

## 保留事項

- 2025新宿区CityGML全量を実際に前処理した所要時間、欠損率、建物数、メッシュサイズは未計測。
- 公開Nominatim、Valhalla、OSRM、Overpassの負荷・可用性は保証されない。公開サービスの本番利用前にセルフホストまたはSLA付き提供元を決定する。
- OSM属性の地域差に対する実測補正、および東京都/自治体の街路樹データによる補完は未実施。
- PLATEAU LOD1は角柱近似で、屋根形状・張り出し・樹冠透過・地形遮蔽は扱わない。
