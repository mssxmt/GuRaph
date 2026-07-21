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

} // namespace guraph::sculpt
