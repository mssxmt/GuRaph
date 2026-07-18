#pragma once
#include <cmath>

// CanvasGeometry: the JUCE-free, testable core of the node-canvas UI
// (design doc §5). All hit-testing, layout, and gesture->parameter maths
// live here as pure functions on POD types, so CanvasView (the JUCE
// Component) shrinks to a thin adapter that converts juce::Point /
// juce::Rectangle to Vec2 / Rect and forwards. This mirrors the
// core/seq/dsp split: logic is allocation-free and unit-tested with
// Catch2, painting stays in the JUCE layer.
namespace guraph::canvas {

struct Vec2 {
    float x = 0.0f, y = 0.0f;
};

struct Rect {
    float x = 0.0f, y = 0.0f, w = 0.0f, h = 0.0f;
    bool contains(Vec2 p) const {
        return p.x >= x && p.x < x + w && p.y >= y && p.y < y + h;
    }
    Vec2 centre() const { return { x + w * 0.5f, y + h * 0.5f }; }
    float bottom() const { return y + h; }
};

// Shared layout constants — the single source of truth for CanvasView and
// its tests. Tuned by ear/eye for the demo, not derived from a spec.
constexpr float kNodeSize     = 130.0f;
constexpr float kNodeMarginX  = 140.0f;
constexpr float kBpmMin       = 60.0f;
constexpr float kBpmMax       = 200.0f;
constexpr float kFmCoreRatio  = 0.25f;   // FM: inner (fmIndex) / outer (drive) split
constexpr float kSeqCoreRatio = 0.6f;    // SEQ: inner (click) vs outer (dejavu ring)
constexpr float kTwoPi        = 6.28318530717958647692f;

struct Layout {
    Rect seq, fm, out;
};

// Place the three nodes horizontally across `bounds`, vertically centred.
// Pure; identical input -> identical output.
inline Layout layoutFor(Rect bounds) {
    const float cy  = bounds.y + bounds.h * 0.5f;
    const float half = kNodeSize * 0.5f;
    Layout l;
    l.seq = { bounds.x + kNodeMarginX, cy - half, kNodeSize, kNodeSize };
    l.fm  = { bounds.centre().x - half, cy - half, kNodeSize, kNodeSize };
    l.out = { bounds.x + bounds.w - kNodeMarginX - kNodeSize, cy - half, kNodeSize, kNodeSize };
    return l;
}

// Gesture target identified by a point hit. SEQ and FM each split into a
// core (click / vertical) and a ring (angular drag); OUT is one vertical
// zone. The split keeps one physical node carrying two parameters without
// introducing a knob (design §5).
enum class Target {
    none,
    seqCore,      // play/stop toggle
    seqRing,      // dejavu probability (Task B integration)
    fmCore,       // fmIndex vertical
    fmRing,       // drive angular
    outVertical   // bpm vertical
};

inline Target hitTest(const Layout& l, Vec2 p) {
    const auto ringTarget = [](Rect node, Vec2 pt, float coreRatio, Target core, Target ring) -> Target {
        if (!node.contains(pt)) return Target::none;
        const Vec2 c = node.centre();
        const float dx = pt.x - c.x, dy = pt.y - c.y;
        const float coreR = node.w * 0.5f * coreRatio;
        return (dx * dx + dy * dy <= coreR * coreR) ? core : ring;
    };
    if (const auto t = ringTarget(l.seq, p, kSeqCoreRatio, Target::seqCore, Target::seqRing); t != Target::none)
        return t;
    if (const auto t = ringTarget(l.fm, p, kFmCoreRatio, Target::fmCore, Target::fmRing); t != Target::none)
        return t;
    if (l.out.contains(p)) return Target::outVertical;
    return Target::none;
}

// atan2 of `p` about `node`'s centre. Pure.
inline float angleAt(Rect node, Vec2 p) {
    const Vec2 c = node.centre();
    return std::atan2(p.y - c.y, p.x - c.x);
}

// Map a vertical drag inside `node` to [0,1], top edge = 1. Pure, clamped.
inline float verticalFraction(Rect node, Vec2 p) {
    if (node.h <= 0.0f) return 0.0f;
    float v = 1.0f - (p.y - node.y) / node.h;
    return v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v);
}

// Angular delta since mouseDown applied to the captured start value. The
// delta is wrapped into [-0.5, 0.5] turns so crossing the atan2 -pi/+pi
// seam directly behind the node does not make the result jump 0<->1.
// Pure, clamped to [0,1].
inline float angularDelta(float startAngle, float currentAngle, float valueAtStart) {
    float delta = (currentAngle - startAngle) / kTwoPi;
    while (delta > 0.5f)  delta -= 1.0f;
    while (delta < -0.5f) delta += 1.0f;
    float v = valueAtStart + delta;
    return v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v);
}

inline float bpmFromFraction(float f) {
    return kBpmMin + f * (kBpmMax - kBpmMin);
}

} // namespace guraph::canvas
