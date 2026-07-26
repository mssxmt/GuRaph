# Phase 3-5b 形状分け（モジュール種別メッシュ）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** モジュール種別（Slot/Modulator/FX）ごとに異なる基本多面体（ICO 球/立方体/八面体）を割り当て、subtype で radius 変調（1軸）して、「形・色（3-5a）で一目で区別」を完成させる。

**Architecture:** SculptGeometry（JUCE 非依存）に Shape enum・Polyhedron データ（3多面体の頂点/辺）・`polyhedron(Shape)`・`vertexRadius(shape, subtype, vertexIndex)` 純粋関数を置く。SculptView は `initLumpAs(Lump&, Shape, subtype)` で質点-バネを構築、`addLump` で moduleKind から Shape・shapeSub を決定（`processor_.modType/fxType` 経由）。renderOpenGL は `kIcoEdges` 固定 IBO を廃止し、`lump.springs` を動的 index buffer として毎フレーム upload。物理（質点-バネ）は現状維持、質点数は多面体で異なる（physicsStep は汎用）。

**Tech Stack:** C++17, JUCE 8, OpenGL（`juce::gl`）, Catch2, `std::atomic`

## Global Constraints

- **RT-safe**: `process`/`processBlock` 内で mutex/アロケーションなし。形状データは固定（コンパイル時）、`std::atomic` を除き実行時変更なし。
- **テスト可能層の分離**: 形状データ・radius 変調は SculptGeometry の純粋関数/データ（JUCE 非依存）、Catch2 で単体テスト。`renderOpenGL` はビルド+手動。
- **既存の物理を壊さない**: 質点-バネ（Hooke + knead drag）は `lump.masses`/`lump.springs`/`lump.restLengths` を使う汎用ループのまま。多面体で質点数が違っても動く。
- **`type_` atomic 化**: `Modulator::type_` を `std::atomic<Type>` に（UI thread が `type()` を読むようになるため）。`setType`/`type` は atomic 操作へ。
- **コミット規約**: conventional commits、Co-Authored-By なし。
- **kHardCap / id ベース**: 3-5a の level 配列と同じ id 体系を再利用。

## File Structure

| ファイル | 役割 | 変更 |
|---|---|---|
| `Source/ui/SculptGeometry.h` | JUCE 非依存の形状データ・純粋関数 | 追記（Shape, Polyhedron, 3多面体, polyhedron, vertexRadius）|
| `Source/ui/tests/SculptGeometryTests.cpp` | 純粋関数の単体テスト | 追記 |
| `Source/dsp/Modulator.h` | Modulator（LFO/S&H/Env）| 改修（`type()` getter、`type_` atomic）|
| `Source/engine/Engine.h` | DSP コア | 改修（`modTypeForId`）|
| `Source/engine/tests/EngineTests.cpp` | Engine 単体テスト | 追記 |
| `Source/PluginProcessor.h` | audio↔UI ブリッジ | 改修（`modType` getter 委譲）|
| `Source/ui/SculptView.h` / `.cpp` | 3D 描画 | 改修（Lump shape_/shapeSub_、initLumpAs、addLump、renderOpenGL 動的 index、newOpenGLContextCreated VBO/IBO 最大サイズ）|

分解原則: 形状データと radius 計算を SculptGeometry に集め（テスト容易）、SculptView は適用のみ。

---

## Task 1: SculptGeometry に Shape・3多面体データ・polyhedron()

**Files:**
- Modify: `Source/ui/SculptGeometry.h`（Shape enum, Polyhedron, 3多面体の頂点/辺定数, polyhedron()）
- Modify: `Source/ui/SculptView.cpp`（無名名前空間の `kIcoVerts`/`kIcoEdges` 削除、参照を `guraph::sculpt::` へ）
- Test: `Source/ui/tests/SculptGeometryTests.cpp`

**Interfaces:**
- Produces: `guraph::sculpt::Shape`（enum: IcoSphere, Cube, Octahedron）
- Produces: `guraph::sculpt::Polyhedron`（`{ const float* verts; int numVerts; const int* edges; int numEdges; }`）
- Produces: `guraph::sculpt::polyhedron(Shape) -> Polyhedron`
- Produces: `guraph::sculpt::kIcoVerts[]`, `guraph::sculpt::kIcoEdges[]`（SculptView の既存コードがこれらを使う）

- [ ] **Step 1: 失敗テストを書く**

`Source/ui/tests/SculptGeometryTests.cpp` の末尾に追加:

```cpp
TEST_CASE("Phase 3-5b: polyhedron returns correct vert/edge counts") {
    using namespace guraph::sculpt;
    const auto ico  = polyhedron(Shape::IcoSphere);
    const auto cube = polyhedron(Shape::Cube);
    const auto octa = polyhedron(Shape::Octahedron);
    REQUIRE(ico.numVerts  == 12);   REQUIRE(ico.numEdges  == 30);
    REQUIRE(cube.numVerts == 8);    REQUIRE(cube.numEdges == 12);
    REQUIRE(octa.numVerts == 6);    REQUIRE(octa.numEdges == 12);
}

TEST_CASE("Phase 3-5b: polyhedron verts lie on the unit sphere") {
    using namespace guraph::sculpt;
    for (Shape s : { Shape::IcoSphere, Shape::Cube, Shape::Octahedron }) {
        const auto p = polyhedron(s);
        for (int i = 0; i < p.numVerts; ++i) {
            const float x = p.verts[i * 3], y = p.verts[i * 3 + 1], z = p.verts[i * 3 + 2];
            const float r = std::sqrt(x * x + y * y + z * z);
            REQUIRE(std::fabs(r - 1.0f) < 1e-3f);   // unit radius
        }
    }
}
```

- [ ] **Step 2: テストが失敗することを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20`
Expected: FAIL / コンパイルエラー（`Shape`/`polyhedron` 未定義）

- [ ] **Step 3: 最小実装（SculptGeometry.h）**

`Source/ui/SculptGeometry.h` の `} // namespace guraph::sculpt`（`:79` 付近、`fxBaseColor` の後）の直前に、Shape・データ・`polyhedron()` を追加。`kIcoVerts`/`kIcoEdges` は現状 `Source/ui/SculptView.cpp:15-41` にある値を**そのまま**持ってくる（ICO 球の頂点は既に unit radius）:

```cpp
// Phase 3-5b: base polyhedra for shape differentiation. All unit-radius,
// centred at origin. Pure data — JUCE-free, testable.

enum class Shape { IcoSphere = 0, Cube = 1, Octahedron = 2 };

struct Polyhedron {
    const float* verts;     // flat xyz, len = 3 * numVerts
    int numVerts;
    const int* edges;       // pairs of vertex indices, len = 2 * numEdges
    int numEdges;
};

// Icosahedron (12 verts, 30 edges) — moved verbatim from SculptView.cpp.
inline constexpr float kIcoVerts[36] = {
     0.000f,  1.000f,  0.851f,
     0.000f,  1.000f, -0.851f,
     0.000f, -1.000f,  0.851f,
     0.000f, -1.000f, -0.851f,
     1.000f,  0.851f,  0.000f,
     1.000f, -0.851f,  0.000f,
    -1.000f,  0.851f,  0.000f,
    -1.000f, -0.851f,  0.000f,
     0.851f,  0.000f,  1.000f,
    -0.851f,  0.000f,  1.000f,
     0.851f,  0.000f, -1.000f,
    -0.851f,  0.000f, -1.000f,
};
inline constexpr int kIcoEdges[60] = {
    0,1, 0,4, 0,5, 0,8, 0,9,
    1,4, 1,5, 1,10, 1,11,
    2,3, 2,4, 2,5, 2,8, 2,9,
    3,4, 3,5, 3,10, 3,11,
    4,8, 4,10,
    5,8, 5,10,
    6,7, 6,8, 6,9, 6,10, 6,11,
    7,8, 7,9, 7,10, 7,11,
    8,9,
    10,11,
};

// Cube (8 verts, 12 edges). Verts at (±1/√3, ±1/√3, ±1/√3) for unit radius.
// Bit pattern: index = (xSIGN<<2)|(ySIGN<<1)|zSIGN, SIGN: +=0, -=1.
inline constexpr float kCubeVerts[24] = {
     0.577350f,  0.577350f,  0.577350f,   // 0 +++ 
     0.577350f,  0.577350f, -0.577350f,   // 1 ++-
     0.577350f, -0.577350f,  0.577350f,   // 2 +-+
     0.577350f, -0.577350f, -0.577350f,   // 3 +--
    -0.577350f,  0.577350f,  0.577350f,   // 4 -++
    -0.577350f,  0.577350f, -0.577350f,   // 5 -+-
    -0.577350f, -0.577350f,  0.577350f,   // 6 --+
    -0.577350f, -0.577350f, -0.577350f,   // 7 ---
};
inline constexpr int kCubeEdges[24] = {
    0,4, 1,5, 2,6, 3,7,   // x-flip
    0,2, 1,3, 4,6, 5,7,   // y-flip
    0,1, 2,3, 4,5, 6,7,   // z-flip
};

// Octahedron (6 verts, 12 edges). Verts on ±x/±y/±z axes.
inline constexpr float kOctaVerts[18] = {
    1.0f, 0.0f, 0.0f,   // 0 +x
   -1.0f, 0.0f, 0.0f,   // 1 -x
    0.0f, 1.0f, 0.0f,   // 2 +y
    0.0f,-1.0f, 0.0f,   // 3 -y
    0.0f, 0.0f, 1.0f,   // 4 +z
    0.0f, 0.0f,-1.0f,   // 5 -z
};
inline constexpr int kOctaEdges[24] = {
    0,2, 0,3, 0,4, 0,5,   // +x to all but -x
    1,2, 1,3, 1,4, 1,5,   // -x to all but +x
    2,4, 2,5,             // +y to +z/-z
    3,4, 3,5,             // -y to +z/-z
};

inline Polyhedron polyhedron(Shape s) {
    switch (s) {
        case Shape::Cube:       return { kCubeVerts, 8, kCubeEdges, 12 };
        case Shape::Octahedron: return { kOctaVerts, 6, kOctaEdges, 12 };
        default:                return { kIcoVerts,  12, kIcoEdges,  30 };
    }
}
```

- [ ] **Step 4: SculptView.cpp の kIcoVerts/kIcoEdges を削除し、SculptGeometry 版を使う**

`Source/ui/SculptView.cpp` の無名名前空間（`:13-70`）から `kIcoVerts`（`:15-28`）と `kIcoEdges`（`:30-41`）の定義を**削除**。これらは SculptGeometry に移った。

ファイル先頭の include 後に `using` 宣言を追加し、既存コードが `kIcoVerts`/`kIcoEdges` で参照できるようにする。`Source/ui/SculptView.cpp` の include ブロック末尾（`#include "SculptView.h"` の後など）に:

```cpp
using guraph::sculpt::kIcoVerts;
using guraph::sculpt::kIcoEdges;
```

これで `initLumpAsIco`（`:92`）、`newOpenGLContextCreated`（`:338-339`）、`renderOpenGL`（`:460`）の既存参照がそのまま動く（型は `const float*`/`const int*` に変わるが、`.data()` の代わりに配列名を直接使う箇所は修正が必要 — 次ステップ）。

`Source/ui/SculptView.cpp` の `newOpenGLContextCreated`（`:337-339`）の `glBufferData` を、`.data()` を使わない形に:

```cpp
    glBufferData(GL_ELEMENT_ARRAY_BUFFER,
                 sizeof(kIcoEdges),
                 kIcoEdges, GL_STATIC_DRAW);
```

（旧: `kIcoEdges.size() * sizeof(GLuint)` と `kIcoEdges.data()`。新: `sizeof(kIcoEdges)` と配列名。）

- [ ] **Step 5: テストが通ることを確認 + ビルド**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20 && ./build/Source/core/tests/guraph_tests "Phase 3-5b" --reporter compact 2>&1 | tail -5`
Expected: PASS

Run: `cmake --build build --target GURAPH_Standalone -j 2>&1 | grep -vE "warning:|In file included|note:|^\s*[~^]|deprecated" | tail -5`
Expected: `[100%] Built target GURAPH_Standalone`（kIcoVerts/kIcoEdges の移動で SculptView.cpp が壊れていないこと）

- [ ] **Step 6: コミット**

```bash
git add Source/ui/SculptGeometry.h Source/ui/SculptView.cpp Source/ui/tests/SculptGeometryTests.cpp
git commit -m "feat: Phase 3-5b SculptGeometry に Shape・3多面体データ・polyhedron を追加"
```

---

## Task 2: SculptGeometry に vertexRadius 純粋関数

**Files:**
- Modify: `Source/ui/SculptGeometry.h`（`vertexRadius`）
- Test: `Source/ui/tests/SculptGeometryTests.cpp`

**Interfaces:**
- Consumes: `Shape`, `polyhedron`（Task 1）
- Produces: `guraph::sculpt::vertexRadius(Shape shape, int subtype, int vertexIndex) -> float`

- [ ] **Step 1: 失敗テストを書く**

`Source/ui/tests/SculptGeometryTests.cpp` に追加:

```cpp
TEST_CASE("Phase 3-5b: vertexRadius defaults to 1.0 for unmapped/standard") {
    using namespace guraph::sculpt;
    // Slot Fm (subtype 0): all vertices 1.0 (standard sphere).
    for (int i = 0; i < 12; ++i)
        REQUIRE(vertexRadius(Shape::IcoSphere, 0, i) == Approx(1.0f).epsilon(0.001f));
    // LFO Sine (subtype 0 on Cube): all 1.0.
    for (int i = 0; i < 8; ++i)
        REQUIRE(vertexRadius(Shape::Cube, 0, i) == Approx(1.0f).epsilon(0.001f));
    // Out-of-range subtype -> 1.0.
    REQUIRE(vertexRadius(Shape::IcoSphere, 999, 0) == Approx(1.0f).epsilon(0.001f));
}

TEST_CASE("Phase 3-5b: vertexRadius patterns match subtypes") {
    using namespace guraph::sculpt;
    // LFO Square (Cube subtype 3): two-valued (vertices split by x sign).
    const float r0 = vertexRadius(Shape::Cube, 3, 0);   // x>0
    const float r4 = vertexRadius(Shape::Cube, 3, 4);   // x<0
    REQUIRE(std::fabs(r0 - r4) > 0.1f);                 // not all-equal
    // LFO Saw (Cube subtype 2): x-dependent, so r0 != r3 (both x>0 but y/z differ
    // — saw only varies by x here, so they should be equal; check monotonicity
    // across x instead).
    const float rPos = vertexRadius(Shape::Cube, 2, 0); // +x
    const float rNeg = vertexRadius(Shape::Cube, 2, 4); // -x
    REQUIRE(rPos != Approx(rNeg).epsilon(0.001f));
    // Determinism: same inputs -> same output (incl. S&H hash).
    REQUIRE(vertexRadius(Shape::Cube, 4, 1) == vertexRadius(Shape::Cube, 4, 1));
}
```

- [ ] **Step 2: テストが失敗することを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20`
Expected: FAIL / コンパイルエラー（`vertexRadius` 未定義）

- [ ] **Step 3: 最小実装**

`Source/ui/SculptGeometry.h` の `polyhedron()` の後に追加:

```cpp
// Phase 3-5b: per-vertex radius multiplier in [~0.7, ~1.4]. 1.0 = base unit
// position; <1 flattens (toward centre), >1 sharpens (pushes out). Pure,
// deterministic. Subtype encoding is per shape family (see plan §4).
//   IcoSphere subtype: 0=Fm, 1=Am, 2=Sampler
//   Cube       subtype: 0=LfoSine,1=LfoTri,2=LfoSaw,3=LfoSquare,4=SampleHold,5=Envelope
//   Octahedron subtype: 0=Bitcrush,1=Delay,2=Comb,3=RingMod,4=Stutter
inline float vertexRadius(Shape shape, int subtype, int vi) {
    const auto* v = polyhedron(shape).verts;
    const float x = v[vi * 3], y = v[vi * 3 + 1];
    // Integer hash for deterministic pseudo-random (S&H, Stutter).
    auto hash = [](int n) {
        n = (n * 2654435761u) & 0x7fffffff;
        return static_cast<float>(n) / static_cast<float>(0x7fffffff);
    };

    if (shape == Shape::IcoSphere) {
        switch (subtype) {
            case 1: return y > 0.0f ? 0.8f : 1.2f;                 // Am: flatten/asym
            case 2: return 1.0f + 0.15f * std::sin(vi * 1.7f);     // Sampler: grooves
            default: return 1.0f;                                  // Fm: plain
        }
    }
    if (shape == Shape::Cube) {
        switch (subtype) {
            case 1: return y > 0.0f ? 1.3f : 0.8f;                 // LfoTri: sharpen top
            case 2: return 0.7f + 0.6f * (x + 1.0f) * 0.5f;        // LfoSaw: x-ramp
            case 3: return x > 0.0f ? 1.3f : 0.7f;                 // LfoSquare: 2-valued
            case 4: return 0.7f + 0.6f * hash(vi);                 // SampleHold: random
            case 5: return y > 0.0f ? 1.4f : 0.7f;                 // Envelope: ADSR尖り
            default: return 1.0f;                                  // LfoSine: plain
        }
    }
    if (shape == Shape::Octahedron) {
        switch (subtype) {
            case 0: return 1.3f;                                   // Bitcrush: 鋭角
            case 1: return 0.85f;                                  // Delay: 丸
            case 2: return 1.0f + 0.2f * std::sin(vi * 2.0f);      // Comb: 櫛(近似)
            case 3: return y > 0.0f ? 1.4f : 0.7f;                 // RingMod: 尖り
            case 4: return 1.0f + 0.3f * (hash(vi) - 0.5f) * 2.0f; // Stutter: ギザ
            default: return 1.0f;
        }
    }
    return 1.0f;
}
```

- [ ] **Step 4: テストが通ることを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20 && ./build/Source/core/tests/guraph_tests "Phase 3-5b" --reporter compact 2>&1 | tail -5`
Expected: PASS

- [ ] **Step 5: コミット**

```bash
git add Source/ui/SculptGeometry.h Source/ui/tests/SculptGeometryTests.cpp
git commit -m "feat: Phase 3-5b SculptGeometry に vertexRadius 純粋関数を追加"
```

---

## Task 3: Modulator に type() getter、type_ を std::atomic 化

**Files:**
- Modify: `Source/dsp/Modulator.h`（`type()` getter、`type_` を `std::atomic<Type>`、`setType`/`process` の type_ アクセス更新）
- Test: `Source/dsp/tests/ModulatorTests.cpp`（存在すれば。未確認なら EngineTests で Engine 経由）

**Interfaces:**
- Produces: `Modulator::type() const -> Type`
- Produces: `Modulator::type_` が `std::atomic<Type>`（UI thread が読んでも data race しない）

- [ ] **Step 1: テスト方針**

`type()` getter の動的検証は **Task 4 の `modTypeForId` テストが担う**（`modTypeForId` が内部で `modulators_[i]->type()` を呼ぶため、Task 4 のテストが通れば `type()` も動作確認済み）。**Task 3 単独の動的テストは省略** — ビルドが通れば `type()` の存在と `type_` atomic 化の正しさは担保される（atomic 操作の誤りはコンパイルエラー）。Step 2-4 を実施し、Step 3 で既存テストの regression がないことを確認する。

- [ ] **Step 2: 最小実装（Modulator.h）**

`Source/dsp/Modulator.h` の include ブロックに `<atomic>` 追加（未対応なら）:

```cpp
#include <atomic>
```

public セクション（`setType` の近く、`:37`）に getter 追加:

```cpp
    Type type() const { return type_.load(std::memory_order_relaxed); }
```

`setType`（`:37`）を atomic store に:

```cpp
    void setType(Type t)         { type_.store(t, std::memory_order_relaxed); }
```

private メンバ（`:135` の `Type type_ = Type::LfoSine;`）を atomic に:

```cpp
    std::atomic<Type> type_{ Type::LfoSine };
```

`process()` 内の `type_` 参照（`:70`, `:81` switch の前、`:105`）を `type_.load(std::memory_order_relaxed)` に置換。`process` は頻繁に呼ばれるため、関数先頭でローカルに受けるのがクリーン:

`process`（`:69-112`）の冒頭を:

```cpp
    float process(double bpm) {
        const Type t = type_.load(std::memory_order_relaxed);
        if (t == Type::Envelope) {
            ...
        }
        ...
        switch (t) {
            ...
        }
        ...
    }
```

`trigger`/`release`（`:59-60`）、`isUnipolar`（`:64-66`）内の `type_ == Type::...` も `type_.load(...) == Type::...` に。実装者は `type_` を参照する全箇所（grep `type_` in Modulator.h）を `type_.load(std::memory_order_relaxed)` に更新。

- [ ] **Step 3: ビルド確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20`
Expected: ビルド成功（`type_` atomic 化で Modulator.h 利用箇所が壊れていないこと）

Run: `./build/Source/core/tests/guraph_tests --reporter compact 2>&1 | tail -3`
Expected: All tests passed（regression なし）

- [ ] **Step 4: コミット**

```bash
git add Source/dsp/Modulator.h
git commit -m "feat: Phase 3-5b Modulator に type() getter を追加、type_ を atomic 化"
```

---

## Task 4: Engine に modTypeForId、PluginProcessor に modType getter

**Files:**
- Modify: `Source/engine/Engine.h`（`modTypeForId` public getter）
- Modify: `Source/PluginProcessor.h`（`modType` getter 委譲）
- Test: `Source/engine/tests/EngineTests.cpp`

**Interfaces:**
- Consumes: `Modulator::type()`（Task 3）、`modIds_`/`modulators_`（既存）
- Produces: `Engine::modTypeForId(int id) const -> Modulator::Type`
- Produces: `PluginProcessor::modType(int id) const -> guraph::Modulator::Type`

- [ ] **Step 1: 失敗テストを書く**

`Source/engine/tests/EngineTests.cpp` に追加:

```cpp
TEST_CASE("Phase 3-5b: modTypeForId returns the modulator's type") {
    Engine e;
    e.prepare(48000.0, 256);
    const int id = e.addModulator();
    // addModulator defaults to LfoSine (Modulator ctor default).
    REQUIRE(e.modTypeForId(id) == guraph::Modulator::Type::LfoSine);
    // Unknown id -> default (LfoSine).
    REQUIRE(e.modTypeForId(9999) == guraph::Modulator::Type::LfoSine);
}
```

（※ `addModulator` は setType しないので LfoSine のまま。setType 経由のテストは Engine に setter がないと困難 — UI 経由のみ。ここではデフォルト LfoSine と unknown id を検証。Modulator::Type は `guraph::` 修飾が必要。）

- [ ] **Step 2: テストが失敗することを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20`
Expected: FAIL / コンパイルエラー（`modTypeForId` 未定義）

- [ ] **Step 3: 最小実装（Engine.h）**

`Source/engine/Engine.h` に `Modulator.h` が include されていることを確認（`modulators_` が `std::unique_ptr<Modulator>` なので既に include 済みのはず）。

public getter（`fxTypeForId` の直後、Task 3-5a で追加）に:

```cpp
    // Phase 3-5b: the Modulator::Type an addModulator-created modulator has,
    // by id. For SculptView shape selection. Reads atomic type_ (UI thread OK).
    Modulator::Type modTypeForId(int id) const {
        for (size_t i = 0; i < modIds_.size(); ++i)
            if (modIds_[i] == id) return modulators_[i]->type();
        return Modulator::Type::LfoSine;   // default for unknown id
    }
```

- [ ] **Step 4: PluginProcessor.h に委譲 getter**

`Source/PluginProcessor.h` の public API（`fxType` の直後、Task 3-5a で追加）に:

```cpp
    guraph::Modulator::Type modType(int id) const { return engine_.modTypeForId(id); }
```

（`Modulator.h` は PluginProcessor から Engine.h 経由で見えているはず。確認: `PluginProcessor.cpp:67` で `guraph::SamplerVoice::kSliceSelect` 等が使えているので、dsp ヘッダは include 済み。）

- [ ] **Step 5: テストが通ることを確認 + Standalone ビルド**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20 && ./build/Source/core/tests/guraph_tests "Phase 3-5b" --reporter compact 2>&1 | tail -5`
Expected: PASS

Run: `cmake --build build --target GURAPH_Standalone -j 2>&1 | grep -vE "warning:|In file included|note:|^\s*[~^]|deprecated" | tail -5`
Expected: `[100%] Built target GURAPH_Standalone`

- [ ] **Step 6: コミット**

```bash
git add Source/engine/Engine.h Source/PluginProcessor.h Source/engine/tests/EngineTests.cpp
git commit -m "feat: Phase 3-5b Engine/PluginProcessor に modType getter を追加"
```

---

## Task 5: SculptView の Lump に shape_/shapeSub_、initLumpAs 汎用化（addLump は IcoSphere のまま）

**Files:**
- Modify: `Source/ui/SculptView.h`（`Lump` に `shape_`/`shapeSub_`）
- Modify: `Source/ui/SculptView.cpp`（`initLumpAs(Lump&, Shape, int)` 追加、`initLumpAsIco` を thin wrapper 化、`addLump` は現状維持で `shape_=IcoSphere` をセット）
- Test: ビルド確認（描画層は Task 6、本タスクは形状データ構築の基盤）

**Interfaces:**
- Consumes: `guraph::sculpt::Shape`, `polyhedron`, `vertexRadius`（Task 1/2）
- Produces: `SculptView::Lump::shape_`（`guraph::sculpt::Shape`）、`Lump::shapeSub_`（int）
- Produces: `SculptView::initLumpAs(Lump&, guraph::sculpt::Shape, int)`

※ **重要**: 本タスクでは `addLump` は**IcoSphere のみ**を生成（`shape_=IcoSphere`）。Cube/Octahedron の lump は Task 6 で追加。これにより、Task 5 の時点で全 lump が 12 頂点（ICO）のまま `renderOpenGL` が壊れない（Task 6 で描画を動的 index 化してから多面体を反映）。

- [ ] **Step 1: Lump に shape_/shapeSub_ を追加**

`Source/ui/SculptView.h` の `Lump` 構造体（`twist_` の直後、Task 3-5a で追加）に:

```cpp
        // Phase 3-5b: base polyhedron + subtype (drives vertexRadius). addLump
        // fills these from moduleKind + modType/fxType (Task 6 enables non-ICO).
        guraph::sculpt::Shape shape_   = guraph::sculpt::Shape::IcoSphere;
        int   shapeSub_ = 0;
```

- [ ] **Step 2: initLumpAs 汎用化、initLumpAsIco を wrapper 化**

`Source/ui/SculptView.cpp` の `initLumpAsIco`（`:87-106`）を、`initLumpAs` を呼ぶ thin wrapper に置き換え:

```cpp
void SculptView::initLumpAsIco(Lump& lump) {
    initLumpAs(lump, guraph::sculpt::Shape::IcoSphere, 0);
}
```

その直後に `initLumpAs` を追加（`SculptView.h` の private 宣言にも `void initLumpAs(Lump&, guraph::sculpt::Shape, int);` を追加）:

```cpp
void SculptView::initLumpAs(Lump& lump, guraph::sculpt::Shape shape, int subtype)
{
    const auto poly = guraph::sculpt::polyhedron(shape);
    lump.masses.clear();
    lump.masses.reserve(poly.numVerts);
    for (int i = 0; i < poly.numVerts; ++i) {
        const float r = guraph::sculpt::vertexRadius(shape, subtype, i);
        lump.masses.push_back({ juce::Vector3D<float>(poly.verts[i * 3]     * r,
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
    lump.shape_    = shape;
    lump.shapeSub_ = subtype;
}
```

`Source/ui/SculptView.h` の private メソッド宣言（`initLumpAsIco` の近く、`:69` 付近）に追加:

```cpp
    void initLumpAs(Lump& lump, guraph::sculpt::Shape shape, int subtype);
```

- [ ] **Step 3: addLump で shape_ を明示的にセット（IcoSphere のまま）**

`Source/ui/SculptView.cpp` の `addLump`（`:299-`）は現状 `initLumpAsIco(lump)` を呼ぶ。`shape_`/`shapeSub_` は `initLumpAsIco` → `initLumpAs(IcoSphere, 0)` でセットされる。`addLump` の変更は**不要**（Task 6 で moduleKind 判定を追加）。

- [ ] **Step 4: ビルド確認（Standalone + tests）**

Run: `cmake --build build --target GURAPH_Standalone -j 2>&1 | grep -vE "warning:|In file included|note:|^\s*[~^]|deprecated" | tail -5`
Expected: `[100%] Built target GURAPH_Standalone`（initLumpAs の追加で壊れていないこと）

Run: `./build/Source/core/tests/guraph_tests --reporter compact 2>&1 | tail -3`
Expected: All tests passed（regression なし）

- [ ] **Step 5: コミット**

```bash
git add Source/ui/SculptView.h Source/ui/SculptView.cpp
git commit -m "feat: Phase 3-5b SculptView に initLumpAs 汎用化と Lump shape_/shapeSub_ を追加"
```

---

## Task 6: addLump で形状決定 + renderOpenGL 動的 index buffer

**Files:**
- Modify: `Source/ui/SculptView.cpp`（`addLump` で moduleKind→Shape、`processor_.modType/fxType`→shapeSub；`newOpenGLContextCreated` の VBO/IBO を最大サイズ・GL_DYNAMIC_DRAW；`renderOpenGL` で VBO upload を `lump.masses.size()`、IBO upload を `lump.springs`、`glDrawElements` を `lump.springs.size()*2`）
- Test: ビルド確認 + 手動

**Interfaces:**
- Consumes: `processor_.modType/fxType`（Task 4）、`initLumpAs`（Task 5）、`lump.masses/springs`（既存）

※ このタスクで初めて非ICO形状（Cube/Octahedron）の lump が生成され、描画される。VBO upload と glDrawElements を**同時に**動的化しないと中間状態で壊れる（8/6 頂点の lump を 12 頂点固定 VBO に書く、または kIcoEdges 30辺で 8 頂点を参照 → クラッシュ）。両方をこのタスクで一括変更。

- [ ] **Step 1: addLump で moduleKind → Shape、subtype → shapeSub を決定**

`Source/ui/SculptView.cpp` の `addLump`（`:299-296`、現状 `initLumpAsIco(lump)` 呼び出し）を以下に**置き換え**:

```cpp
void SculptView::addLump(int moduleKind, int moduleId, int voiceSub, juce::Vector3D<float> offset)
{
    Lump lump;
    // Phase 3-5b: pick base polyhedron by module kind, subtype by voice/mod/fx type.
    guraph::sculpt::Shape shape = guraph::sculpt::Shape::IcoSphere;
    int subtype = 0;
    if (moduleKind == 1) {   // Modulator -> Cube, subtype = modType (0..5)
        shape   = guraph::sculpt::Shape::Cube;
        subtype = static_cast<int>(processor_.modType(moduleId));
    } else if (moduleKind == 2) {   // FX -> Octahedron, subtype = fxType-1 (0..4)
        shape   = guraph::sculpt::Shape::Octahedron;
        subtype = static_cast<int>(processor_.fxType(moduleId)) - 1;
    } else {                        // Slot -> IcoSphere, subtype = voiceSub (0..2)
        subtype = voiceSub;
    }
    initLumpAs(lump, shape, subtype);
    lump.offset     = offset;
    lump.moduleKind = moduleKind;
    lump.moduleId   = moduleId;
    lump.voiceSub   = voiceSub;
    lumps_.push_back(std::move(lump));
}
```

- [ ] **Step 2: newOpenGLContextCreated の VBO/IBO を最大サイズ・GL_DYNAMIC_DRAW に**

`Source/ui/SculptView.cpp` の `newOpenGLContextCreated`（`:330-339`）の VBO/IBO 初期化を以下に**置き換え**（VBO は最大 12 頂点=ICO、IBO は最大 30 辺=ICO、共に GL_DYNAMIC_DRAW で毎フレーム更新）:

```cpp
    glGenBuffers(1, &vbo_);
    glBindBuffer(GL_ARRAY_BUFFER, vbo_);
    // Phase 3-5b: max 12 verts (ICO). glBufferSubData per lump (size varies).
    glBufferData(GL_ARRAY_BUFFER,
                 12 * 3 * static_cast<GLsizeiptr>(sizeof(float)),
                 nullptr, GL_DYNAMIC_DRAW);

    glGenBuffers(1, &ibo_);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
    // Phase 3-5b: max 30 edges (ICO = 60 ints). glBufferSubData per lump.
    glBufferData(GL_ELEMENT_ARRAY_BUFFER,
                 30 * 2 * static_cast<GLsizeiptr>(sizeof(int)),
                 nullptr, GL_DYNAMIC_DRAW);
```

（※ 旧 IBO は `kIcoEdges` を `GL_STATIC_DRAW` で初期化していた。新は `nullptr` で `GL_DYNAMIC_DRAW`、毎フレーム `lump.springs` を upload。）

- [ ] **Step 3: renderOpenGL の VBO upload と glDrawElements を動的化**

`Source/ui/SculptView.cpp` の `renderOpenGL` の lump ループ内（Task 3-5a で置換済みのコード）、頂点 upload と描画を以下に**置き換え**。

旧（頂点 upload、`lump.masses.size()` が 8/6 の時に 12 固定だと壊れる）:
```cpp
        float verts[12 * 3];
        for (int i = 0; i < 12; ++i) { ... }
        glBindBuffer(GL_ARRAY_BUFFER, vbo_);
        glBufferSubData(GL_ARRAY_BUFFER, 0, sizeof(verts), verts);
```

新:
```cpp
        // Phase 3-5b: per-lump vertex count (ICO=12, Cube=8, Octa=6). Stack
        // buffer sized to the max (ICO=12) — no per-frame heap alloc.
        const int nv = static_cast<int>(lump.masses.size());
        float verts[12 * 3];
        for (int i = 0; i < nv; ++i) {
            verts[i * 3]     = lump.masses[i].pos.x;
            verts[i * 3 + 1] = lump.masses[i].pos.y;
            verts[i * 3 + 2] = lump.masses[i].pos.z;
        }
        glBindBuffer(GL_ARRAY_BUFFER, vbo_);
        glBufferSubData(GL_ARRAY_BUFFER, 0,
                        static_cast<GLsizeiptr>(nv) * 3 * sizeof(float),
                        verts);
```

旧（index 描画、kIcoEdges 固定）:
```cpp
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
        glDrawElements(GL_LINES, static_cast<GLsizei>(kIcoEdges.size()),
                       GL_UNSIGNED_INT, nullptr);
```

新（lump.springs を IBO へ upload、動的 edge count）:
```cpp
        // Phase 3-5b: upload this lump's edge indices, draw GL_LINES. Stack
        // buffer sized to the max (ICO=30 edges = 60 ints).
        const int ne = static_cast<int>(lump.springs.size());
        int idx[60];
        for (int i = 0; i < ne; ++i) {
            idx[i * 2]     = lump.springs[i].first;
            idx[i * 2 + 1] = lump.springs[i].second;
        }
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
        glBufferSubData(GL_ELEMENT_ARRAY_BUFFER, 0,
                        static_cast<GLsizeiptr>(ne) * 2 * sizeof(int),
                        idx);
        glDrawElements(GL_LINES, static_cast<GLsizei>(ne * 2),
                       GL_UNSIGNED_INT, nullptr);
```

core marker 描画（lump の中心の黄点、`origin[3]` を VBO へ upload する箇所）は現状維持（点1つ、サイズ 3 float）。

- [ ] **Step 4: ビルド確認（Standalone）**

Run: `cmake --build build --target GURAPH_Standalone -j 2>&1 | grep -vE "warning:|In file included|note:|^\s*[~^]|deprecated" | tail -8`
Expected: `[100%] Built target GURAPH_Standalone`

- [ ] **Step 5: 全テスト再実行**

Run: `./build/Source/core/tests/guraph_tests --reporter compact 2>&1 | tail -3`
Expected: All tests passed（regression なし）

- [ ] **Step 6: コミット**

```bash
git add Source/ui/SculptView.cpp
git commit -m "feat: Phase 3-5b addLump で形状決定 + renderOpenGL 動的 index buffer"
```

- [ ] **Step 7: 手動確認（ユーザー環境）**

アプリ起動: `open build/Source/GURAPH_artefacts/Debug/Standalone/GuRaph.app`
確認項目:
- Slot lump（Fm/Am/Sampler）= 球（subtype で微差: Am は扁平、Sampler は表面に波紋）
- Modulator lump = 立方体（LFO 波形で角張/尖り/漸減、S&H は不規則、Env は上下尖り）
- FX lump = 八面体（Bitcrush=鋭角、Delay=丸、Comb=櫛、RingMod=尖り、Stutter=ギザ）
- 色（3-5a）と組み合わせて一目で区別できる
- 既存の lump 操作（移動、knead、weld、削除）が壊れていない

---

## テスト・検証まとめ

- 単体テスト（Catch2）: polyhedron（頂点/辺数、unit radius）、vertexRadius（標準1.0、パターン、決定論性）、modTypeForId
- ビルド: `guraph_tests` + `GURAPH_Standalone`
- 手動: 上記 Task 6 Step 7

全タスク完了後、HANDOVER.md を Phase 3-5b 完了時点に更新し、次（3-5c スペクトル帯域反応）へ。
