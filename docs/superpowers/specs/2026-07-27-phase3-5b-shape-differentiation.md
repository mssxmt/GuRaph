# Phase 3-5b: 形状分け（モジュール種別メッシュ）設計

- 日付: 2026-07-27
- ブランチ: `feat/phase-2`
- ステータス: 設計（実装前）
- 前段: Phase 3-5a（per-module 音声リアクティブ）完了

## 1. 背景・現状の課題

3-5a でモジュール種別ごとの**色**（FX 種別色、Modulator 色相、Slot 白）を実装したが、**形状は全 lump 同じ ICO 球**（`initLumpAsIco`、`SculptView.cpp:87`）。

vision-revision §7「FM/AM/Sampler/LFO/S&H/Envelope/FX が**形・色で区別**」に対し、形状軸が未実装。3-5b で形状を種別に割り当て、色（3-5a）と組み合わせて「一目で区別」を完成させる。

**現状の構造的制約:** 質点（12、ICO 球頂点）= 描画頂点、辺（30、ICO 辺）= 描画線（GL_LINES）。**物理（質点-バネ）と描画が一体化**しており、`kIcoVerts`/`kIcoEdges` 固定配列で全 lump 同じ形状。形状を変えるには「頂点配列 + 辺配列」を種別ごとに切り替える必要がある。

## 2. スコープ

### 含む
- 大分類（Slot/Modulator/FX）ごとの**基本多面体**（ICO 球 / 立方体 / 八面体）
- subtype ごとの **radius 変調**（頂点を中心から押出/引込の1軸パターン）
- `Modulator::type()` getter、`Engine::modTypeForId`、`PluginProcessor::modType`（subtype 取得 API）
- 描画層の動的 index buffer 化（`kIcoEdges` 固定 → `lump.springs`）

### 含まない（別フェーズ / 将来）
- **複雑形状**（櫛状、二重構造、フラクタル 等）— radius 変調1軸の限界。表現力不足なら将来 (γ) ハイブリッドへ
- **スペクトル帯域反応**（3-5c）、**分裂・非対称変形**（3-5d）、**信号流の脈動**（3-5e）、**マルチタッチ**
- **形状のアニメーション化**（半径変調が time-varying 等）— 3-5b では形状は静的（subtype で固定パターン）、脈動は 3-5a の level で表現

### 設計判断の記録
- **radius 変調1軸（α）を選んだ理由**: subtype 全14種を「明確に異なる多面体」で分けるのは多面体のバリエーション限界 + 頂点データ増で非現実（B2 却下）。大分類で基本多面体を固定し、subtype は radius 変調の微差 + 3-5a の色で識別する（B1）。半径1軸は純粋関数化・テスト容易。
- **波形→形状の見立て**: LFO の subtype（Sine/Tri/Saw/Square）を波形の特徴に見立てた radius パターンにマップ（Sine=均一、Tri=尖り、Saw=漸減、Square=角張）。直感的な対応。

## 3. アーキテクチャ

### 3.1 基本多面体データ（SculptGeometry.h に純粋データとして追加）

3種の基本多面体の頂点配列 + 辺配列。`kIcoVerts`/`kIcoEdges` と並列。

```cpp
namespace guraph::sculpt {

// Shape kind — picks the base polyhedron. Stored per-lump.
enum class Shape : int { IcoSphere = 0, Cube = 1, Octahedron = 2 };

struct Polyhedron {
    const float* verts;     // flat xyz, len = 3 * numVerts
    int numVerts;
    const int* edges;       // pairs of vertex indices, len = 2 * numEdges
    int numEdges;
};

// Unit-radius polyhedra, centred at origin. Pure data, JUCE-free, testable.
inline Polyhedron polyhedron(Shape s) {
    switch (s) {
        case Shape::Cube:       return { kCubeVerts, 8,  kCubeEdges,  12 };
        case Shape::Octahedron: return { kOctaVerts, 6,  kOctaEdges,  12 };
        default:                return { kIcoVerts,  12, kIcoEdges,   30 };
    }
}

} // namespace
```

- **ICO 球**: 現状 `kIcoVerts`/`kIcoEdges` を再利用（12頂点、30辺）
- **立方体**: 8頂点、12辺。頂点は単位立方体の角（±1/√3）
- **八面体**: 6頂点、12辺。頂点は ±x/±y/±z 軸上

### 3.2 radius 変調（SculptGeometry.h に純粋関数）

 subtype → 各頂点の radius 係数（1.0 = 標準位置）。波形→形状の見立て。

```cpp
// Phase 3-5b: per-vertex radius multiplier for a subtype index. 1.0 = the
// base polyhedron's unit position; <1 pulls the vertex toward the centre
// (flattens), >1 pushes it out (sharpens). Pure, deterministic.
inline float vertexRadius(Shape shape, int subtype, int vertexIndex) {
    // Dispatch by shape family (Slot=IcoSphere, Mod=Cube, FX=Octahedron);
    // subtype encoding is per-family (see §4). Returns 1.0 for anything
    // unmapped so unmapped subtypes read as the plain polyhedron.
    ...
}
```

具体パターンは §4 で定義。実装は switch + 数式（三角波や乱数は `vertexIndex` と固定シードで決定論的）。

### 3.3 Lump 拡張（SculptView.h）

```cpp
struct Lump {
    ...
    int   voiceSub   = 0;
    float pulse_ = 0.0f;
    float twist_ = 0.0f;
    // Phase 3-5b: base polyhedron + subtype (drives radius modulation).
    guraph::sculpt::Shape shape_ = guraph::sculpt::Shape::IcoSphere;
    int   shapeSub_ = 0;   // family-specific subtype index for radius modulation
};
```

### 3.4 initLump 汎用化（SculptView.cpp）

`initLumpAsIco` を `initLumpAs(Lump&, Shape, int subtype)` に一般化:

```cpp
void SculptView::initLumpAs(Lump& lump, guraph::sculpt::Shape shape, int subtype) {
    const auto poly = guraph::sculpt::polyhedron(shape);
    lump.masses.clear();
    lump.masses.reserve(poly.numVerts);
    for (int i = 0; i < poly.numVerts; ++i) {
        const float r = guraph::sculpt::vertexRadius(shape, subtype, i);
        lump.masses.push_back({
            juce::Vector3D<float>(poly.verts[i * 3]     * r,
                                  poly.verts[i * 3 + 1] * r,
                                  poly.verts[i * 3 + 2] * r),
            {} });
    }
    lump.springs.clear();
    lump.restLengths.clear();
    for (int i = 0; i < poly.numEdges * 2; i += 2) {
        const int a = poly.edges[i], b = poly.edges[i + 1];
        lump.springs.push_back({ a, b });
        const auto d = lump.masses[b].pos - lump.masses[a].pos;
        lump.restLengths.push_back(d.length());
    }
    lump.shape_ = shape;
    lump.shapeSub_ = subtype;
}
```

`initLumpAsIco` は `initLumpAs(lump, Shape::IcoSphere, 0)` への thin wrapper として残す（既存呼び出し箇所のため）。

### 3.5 addLump での形状決定（PluginEditor.cpp / SculptView）

lump 追加時に `moduleKind` + subtype から `Shape` と `shapeSub` を決定:

| moduleKind | Shape | shapeSub の由来 |
|---|---|---|
| 0 (Slot) | IcoSphere | `voiceSub`（0=Fm, 1=Am, 2=Sampler）|
| 1 (Modulator) | Cube | `modType`（LfoSine..Envelope = 0..5）|
| 2 (FX) | Octahedron | `static_cast<int>(fxType) - 1`（Bitcrush..Stutter = 0..4）|

`addLump(moduleKind, moduleId, voiceSub, offset)` のシグネチャは**不变**。SculptView が moduleKind から Shape を決定し、同じく SculptView 内で `processor_.modType(moduleId)` または `processor_.fxType(moduleId)` を読んで shapeSub を決定する（3-5a の renderOpenGL と同じく `processor_` 経由）。PluginEditor 側は addLump 呼び出しを変えず、shapeSub の受け渡しは不要。

### 3.6 描画層の動的 index 化（SculptView.cpp renderOpenGL）

現状: `kIcoEdges` 固定 IBO、`glDrawElements(GL_LINES, kIcoEdges.size(), ...)`。

変更:
- **VBO**: 最大頂点数（12 = ICO）で確保（既存）。各 lump の `lump.masses.size()` 分を upload。
- **IBO**: `lump.springs` を使う。lump 毎に IBO へ upload（`glBufferSubData`）、`glDrawElements(GL_LINES, lump.springs.size() * 2, ...)`。

`newOpenGLContextCreated` の固定 `kIcoEdges` IBO 初期化は、最大辺数（30 = ICO）分の確保に変え、各 lump 描画時に `lump.springs` を upload。

### 3.7 API 追加

**Modulator::type() getter**（`Source/dsp/Modulator.h`）:
```cpp
Type type() const { return type_; }
```

**Engine::modTypeForId**（`Source/engine/Engine.h`、fxTypeForId と同パターン）:
```cpp
Modulator::Type modTypeForId(int id) const {
    for (size_t i = 0; i < modIds_.size(); ++i)
        if (modIds_[i] == id) return modulators_[i]->type();
    return Modulator::Type::LfoSine;   // default for unknown id
}
```

**PluginProcessor::modType**（委譲）:
```cpp
guraph::Modulator::Type modType(int id) const { return engine_.modTypeForId(id); }
```

## 4. subtype → radius 変調パターン

`vertexRadius(shape, subtype, vertexIndex)` の具体。1.0 = 標準。

### 4.1 Slot（IcoSphere, shapeSub = voiceSub: 0=Fm, 1=Am, 2=Sampler）
- **Fm (0)**: 全頂点 1.0（標準球）
- **Am (1)**: y 軸方向に扁平 — `verts[i].y > 0 ? 0.8 : 1.2`（上下で非対称、AM の ring 変調イメージ）
- **Sampler (2)**: 周期的溝 — `1.0 + 0.15 * sin(vertexIndex * 1.7)`（表面に波紋、サンプル波形風）

### 4.2 Modulator（Cube, shapeSub = modType: 0=LfoSine..5=Envelope）
- **LfoSine (0)**: 全頂点 1.0（均一立方体）
- **LfoTri (1)**: 鋭角化 — 上半分の頂点を 1.3、下半分を 0.8（三角波の尖り）
- **LfoSaw (2)**: 非対称 — x 座標に比例 `0.7 + 0.6 * (verts[i].x + 1) / 2`（のこぎりの漸減）
- **LfoSquare (3)**: 2値 — `verts[i].x > 0 ? 1.3 : 0.7`（矩形波の角張）
- **SampleHold (4)**: 固定乱数 — `0.7 + 0.6 * hash(vertexIndex)`（再現性の擬似乱数、Dejavu 的）
- **Envelope (5)**: 上下尖り — `verts[i].y > 0 ? 1.4 : 0.7`（ADSR の立ち上がり）

### 4.3 FX（Octahedron, shapeSub = fxType-1: 0=Bitcrush..4=Stutter）
- **Bitcrush (0)**: 鋭角 — 全頂点 1.3（デジタルの尖り）
- **Delay (1)**: 丸 — 全頂点 0.85（反響の丸み）
- **Comb (2)**: 周期 — `1.0 + 0.2 * sin(vertexIndex * 2.0)`（共鳴の櫛、近似）
- **RingMod (3)**: 尖り — `verts[i].y > 0 ? 1.4 : 0.7`（金属的非和音）
- **Stutter (4)**: 角張+不規則 — `1.0 + 0.3 * (hash(vertexIndex) - 0.5) * 2`（断続・ギザギザ）

※ hash は `vertexIndex` の固定擬似乱数（整数ハッシュ）。実装で調整。

## 5. スレッド安全性

- Modulator::type() は `type_` の読み取り（audio thread が process で使うが、UI thread の読み取りは data race）。ただし `type_` は `setType` で UI thread が書き、audio thread は process で読む（既存の race）。**3-5b では UI thread も読む**ようになる。
- `type_` は enum（int サイズ）。atomic でない読み取りは torn read リスク（実質無害、enum は int でアトミックに近い）。ただし厳密には `std::atomic<Type>` 化が望ましい。
- **本 spec の範囲**: modTypeForId は audio thread（process 内）と UI thread（renderOpenGL）の両方から呼ばれる。process 内での modTypeForId は不要（lastOutput は既に取得済み）。UI thread のみ modTypeForId を呼ぶ設計。`type_` の読み取り race は既存（setType と process）で、3-5b は「UI も読む」を追加。**type_ を std::atomic にする**のがクリーン（Modulator.h の type_ を atomic<Type> に、setType/type を atomic 操作に）。実装コスト小。

## 6. テスト戦略

### 6.1 SculptGeometry 単体（SculptGeometryTests）
- `polyhedron(Shape)` が正しい頂点数/辺数を返す（Cube=8/12, Octa=6/12, IcoSphere=12/30）
- `vertexRadius` の境界: 標準 subtype（Fm/LfoSine）は全頂点 1.0、未mapped は 1.0
- `vertexRadius` の代表値: LfoSquare が 2値、Sampler が周期 等、パターンの特徴を検証
- 決定論性: 同じ (shape, subtype, vertexIndex) は同じ値（S&H/Stutter の hash 含む）

### 6.2 Modulator / Engine 単体（EngineTests）
- `Modulator::type()` が setType した値を返す
- `Engine::modTypeForId` が addModulator で作成した modulator の type を返す（未知 id はデフォルト）

### 6.3 SculptView 描画層
- ビルド確認（Standalone）。形状の視覚的検証は手動。

## 7. リスク・未解決

- **radius 変調の視認性**: 微差（0.7-1.3）は GL_LINES のワイヤーフレームで見えるか。手動確認で調整（変調幅を広げる等）。
- **質点数の違いと pickLump**: 立方体（8）/八面体（6）/球（12）で hit area が違う。`lumpCentreWorld` + threshold で吸収（現状踏襲）。要動作確認。
- **物理の質点-バネと radius 変調**: radius 変調は**初期頂点位置**のみ。物理（knead で変形）が働くと radius パターンが崩れる。これは想定通り（掴んで変形 → 一時的に形状が崩れ、restLength で復元）。restLength は radius 適用後の初期距離で計算（initLumpAs 内）。
- **type_ の atomic 化**: Modulator.h の type_ を std::atomic に。既存の setType/type への影響は小（atomic store/load）。

## 8. 完了要件

- [ ] SculptGeometry に Shape enum、Polyhedron、3多面体データ、vertexRadius 純粋関数
- [ ] Modulator::type() getter、type_ の atomic 化
- [ ] Engine::modTypeForId、PluginProcessor::modType
- [ ] SculptView: Lump に shape_/shapeSub_、initLumpAs 汎用化、addLump で形状決定
- [ ] renderOpenGL: 動的 index buffer（lump.springs）、VBO 最大頂点数確保
- [ ] SculptGeometryTests: polyhedron/vertexRadius
- [ ] EngineTests: Modulator::type、modTypeForId
- [ ] ビルド（guraph_tests + Standalone）+ 全テストパス
- [ ] 手動確認: Slot=球/Mod=立方体/FX=八面体 が区別でき、subtype で微差がある
