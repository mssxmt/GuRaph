#pragma once
#include <cmath>
#include <vector>

// SculptGeometry: the JUCE-free, testable core of the 3D sculpt UI
// (Phase 3-3b-2b). Screen<->world transforms and lump picking live here as
// pure functions, mirroring the canvas/seq/dsp split: logic is allocation-
// free and unit-tested with Catch2; the JUCE OpenGL paint stays in
// SculptView.
//
// This is an APPROXIMATE placement/pick transform. Camera orbit (yaw/pitch)
// and the RMS pulse scale are intentionally ignored — good enough for "drop
// roughly here" / "grab the lump under the cursor". A render-accurate
// unprojection would need the full rotation*scale MVP; we don't need that
// fidelity for palette DnD and lump picking.
namespace guraph::sculpt {

struct Vec2 { float x = 0.0f, y = 0.0f; };
struct Vec3 { float x = 0.0f, y = 0.0f, z = 0.0f; };

// Camera constants — single source of truth shared with SculptView's
// renderOpenGL (view z = -6, vertical fov = 0.7 rad). Keep in lockstep.
constexpr float kViewDist = 6.0f;
constexpr float kFov      = 0.7f;

// Half-height of the visible frustum where it crosses the z=0 plane.
inline float halfHeightAtOrigin() {
    return std::tan(kFov * 0.5f) * kViewDist;
}

// Map a screen point (pixels, top-left origin) to a world point on the z=0
// plane. Y is flipped (screen top -> world +y). aspect = w/h. Pure.
inline Vec3 screenToWorld(Vec2 s, int w, int h) {
    const float fw = static_cast<float>(w);
    const float fh = static_cast<float>(h);
    const float aspect = (fh > 0.0f) ? fw / fh : 1.0f;
    const float hh = halfHeightAtOrigin();
    const float hw = hh * aspect;
    const float ndcX = (fw > 0.0f) ? (s.x / fw) * 2.0f - 1.0f : 0.0f;
    const float ndcY = (fh > 0.0f) ? 1.0f - (s.y / fh) * 2.0f : 0.0f;
    return { ndcX * hw, ndcY * hh, 0.0f };
}

// Inverse of screenToWorld: project a world point (z ignored) back to screen
// pixels. Used for hit-testing lump centres. Pure.
inline Vec2 worldToScreen(Vec3 world, int w, int h) {
    const float fw = static_cast<float>(w);
    const float fh = static_cast<float>(h);
    const float aspect = (fh > 0.0f) ? fw / fh : 1.0f;
    const float hh = halfHeightAtOrigin();
    const float hw = hh * aspect;
    const float ndcX = (hw > 1e-6f) ? world.x / hw : 0.0f;
    const float ndcY = (hh > 1e-6f) ? world.y / hh : 0.0f;
    const float sx = (ndcX + 1.0f) * 0.5f * fw;
    const float sy = (1.0f - ndcY) * 0.5f * fh;
    return { sx, sy };
}

// Pick the lump whose screen-projected centre is nearest to `cursor`, within
// `thresholdPx`. Returns the index, or -1 if none qualify (too far, or the
// list is empty). Pure.
inline int pickNearestLump(const std::vector<Vec3>& lumpCentres, Vec2 cursor,
                           int w, int h, float thresholdPx) {
    int   best   = -1;
    float bestD2 = thresholdPx * thresholdPx;
    for (size_t i = 0; i < lumpCentres.size(); ++i) {
        const Vec2 sp = worldToScreen(lumpCentres[i], w, h);
        const float dx = sp.x - cursor.x;
        const float dy = sp.y - cursor.y;
        const float d2 = dx * dx + dy * dy;
        if (d2 <= bestD2) {
            bestD2 = d2;
            best = static_cast<int>(i);
        }
    }
    return best;
}

// Phase 3-5a: pure reactive mappings (audio level -> visual param). Kept
// here (JUCE-free) so the math is unit-tested; SculptView's renderOpenGL
// just applies the returned values to its matrices/uniforms.

// Lump scale from a smoothed pulse in [0,1]. Max +50% at full pulse.
inline float lumpScale(float pulse) {
    return 1.0f + 0.5f * pulse;
}

// Z-axis twist (radians) from a modulator level in [0,1] (bipolar 0.5 centre).
// Range: +-pi/24 (7.5 deg) — subtle, so a busy LFO/ENV/S&H doesn't make the
// lump flail while the user is trying to grab it.
inline float modTwist(float level) {
    constexpr float kPi = 3.14159265358979323846f;
    return (level - 0.5f) * 2.0f * (kPi / 24.0f);
}

// HSV (h in [0,1) wraps, s/v in [0,1]) to RGB. Standard algorithm; pure.
inline Vec3 hsvToRgb(float h, float s, float v) {
    h = h - std::floor(h);   // wrap
    const float c = v * s;
    const float x = c * (1.0f - std::fabs(std::fmod(h * 6.0f, 2.0f) - 1.0f));
    const float m = v - c;
    float r = 0, g = 0, b = 0;
    if      (h < 1.0f / 6.0f) { r = c; g = x; }
    else if (h < 2.0f / 6.0f) { r = x; g = c; }
    else if (h < 3.0f / 6.0f) { g = c; b = x; }
    else if (h < 4.0f / 6.0f) { g = x; b = c; }
    else if (h < 5.0f / 6.0f) { r = x; b = c; }
    else                      { r = c; b = x; }
    return { r + m, g + m, b + m };
}

// Phase 3-5a FX base colour by type index (0=Bitcrush,1=Delay,2=Comb,
// 3=RingMod,4=Stutter). Low saturation (~0.35) to honour the Gantz Graf
// white/grey aesthetic; SculptView modulates value by fxLevel. Returns
// the fully-converted RGB.
inline Vec3 fxBaseColor(int type0to4) {
    // None / unknown index -> white (spec §5: None = white/grey, no pulse).
    if (type0to4 < 0 || type0to4 >= 5) return { 1.0f, 1.0f, 1.0f };
    // Hue table (h in turns): red-orange, blue, green, purple, yellow.
    constexpr float kHues[5] = { 0.04f, 0.60f, 0.33f, 0.78f, 0.14f };
    return hsvToRgb(kHues[type0to4], 0.35f, 1.0f);
}

} // namespace guraph::sculpt
