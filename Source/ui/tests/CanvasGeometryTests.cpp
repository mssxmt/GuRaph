#include <catch2/catch_test_macros.hpp>
#include <cmath>
#include "Source/ui/CanvasGeometry.h"
using namespace guraph::canvas;

TEST_CASE("layoutFor places four nodes left→right, vertically centred") {
    const Rect bounds{ 0.0f, 0.0f, 900.0f, 600.0f };
    const Layout l = layoutFor(bounds);
    // SEQ flush left, OUT flush right.
    REQUIRE(l.seq.x == 0.0f + kNodeMarginX);
    REQUIRE(l.out.x == bounds.x + bounds.w - kNodeMarginX - kNodeSize);
    // FM and FX evenly spaced at 1/3 and 2/3 of the centre-to-centre span.
    const float seqC = l.seq.centre().x;
    const float outC = l.out.centre().x;
    const float span = outC - seqC;
    REQUIRE(l.fm.centre().x == seqC + span * (1.0f / 3.0f));
    REQUIRE(l.fx.centre().x == seqC + span * (2.0f / 3.0f));
    // All four share the vertical centre and the fixed node size.
    for (const Rect* r : { &l.seq, &l.fm, &l.fx, &l.out }) {
        REQUIRE(r->centre().y == bounds.centre().y);
        REQUIRE(r->w == kNodeSize); REQUIRE(r->h == kNodeSize);
    }
}

TEST_CASE("hitTest splits FX into core (type cycle) and ring (param)") {
    const Layout l = layoutFor({ 0.0f, 0.0f, 900.0f, 600.0f });
    const Vec2 c = l.fx.centre();
    REQUIRE(hitTest(l, c) == Target::fxCore);          // dead centre
    const Vec2 ring{ c.x + l.fx.w * 0.45f, c.y };      // near the edge
    REQUIRE(hitTest(l, ring) == Target::fxRing);
}

TEST_CASE("cycleFxType wraps through None → … → Stutter → None") {
    REQUIRE(cycleFxType(0) == 1);
    REQUIRE(cycleFxType(kNumFxTypes - 1) == 0);        // last -> None (wrap)
    REQUIRE(cycleFxType(99) == (99 + 1) % kNumFxTypes);  // modulo for out-of-range
}

TEST_CASE("hitTest returns none outside every node") {
    const Layout l = layoutFor({ 0.0f, 0.0f, 900.0f, 600.0f });
    REQUIRE(hitTest(l, { 450.0f, 50.0f }) == Target::none);   // gap above FM
    REQUIRE(hitTest(l, { -10.0f, 300.0f }) == Target::none);  // off-canvas left
}

TEST_CASE("hitTest splits SEQ into core (click) and ring (dejavu)") {
    const Layout l = layoutFor({ 0.0f, 0.0f, 900.0f, 600.0f });
    const Vec2 c = l.seq.centre();
    REQUIRE(hitTest(l, c) == Target::seqCore);                          // dead centre
    const Vec2 ring{ c.x + l.seq.w * 0.45f, c.y };                       // near the edge
    REQUIRE(hitTest(l, ring) == Target::seqRing);
}

TEST_CASE("hitTest splits FM into core (fmIndex) and ring (drive)") {
    const Layout l = layoutFor({ 0.0f, 0.0f, 900.0f, 600.0f });
    const Vec2 c = l.fm.centre();
    REQUIRE(hitTest(l, c) == Target::fmCore);
    const Vec2 ring{ c.x + l.fm.w * 0.45f, c.y };
    REQUIRE(hitTest(l, ring) == Target::fmRing);
}

TEST_CASE("hitTest maps OUT to its single vertical zone") {
    const Layout l = layoutFor({ 0.0f, 0.0f, 900.0f, 600.0f });
    REQUIRE(hitTest(l, l.out.centre()) == Target::outVertical);
}

TEST_CASE("verticalFraction: top edge = 1, bottom edge = 0, clamps outside") {
    const Rect node{ 0.0f, 0.0f, 100.0f, 100.0f };
    REQUIRE(verticalFraction(node, { 50.0f, 0.0f })   == 1.0f);   // top
    REQUIRE(verticalFraction(node, { 50.0f, 100.0f }) == 0.0f);   // bottom
    REQUIRE(verticalFraction(node, { 50.0f, -50.0f }) == 1.0f);   // above -> clamp
    REQUIRE(verticalFraction(node, { 50.0f, 200.0f }) == 0.0f);   // below -> clamp
    REQUIRE(verticalFraction(node, { 50.0f, 50.0f })  == 0.5f);   // middle
}

TEST_CASE("angularDelta: applies wrapped delta to the captured start value") {
    // No rotation -> value unchanged.
    REQUIRE(angularDelta(1.0f, 1.0f, 0.5f) == 0.5f);
    // +half turn -> +0.5, clamped to 1.0.
    REQUIRE(angularDelta(0.0f, kTwoPi * 0.5f, 0.5f) == 1.0f);
    // -quarter turn from 0.5 -> 0.25.
    REQUIRE(angularDelta(0.0f, -kTwoPi * 0.25f, 0.5f) == 0.25f);
    // Crossing the atan2 seam: start just under +pi, current just under -pi
    // (a tiny clockwise move) must NOT register as ~-1 turn.
    const float start = 3.13f;
    const float curr  = -3.13f;
    const float v = angularDelta(start, curr, 0.5f);
    REQUIRE(v > 0.45f);   // nearly unchanged, not ~-0.5
    REQUIRE(v < 0.55f);
}

TEST_CASE("angularDelta clamps to [0,1]") {
    // Half-turns push to the range edges; a full turn wraps to zero delta
    // (a circular gesture that comes home leaves the value unchanged — the
    // whole point of the seam-absorbing wrap).
    REQUIRE(angularDelta(0.0f,  kTwoPi * 0.5f, 0.9f) == 1.0f);   // +half -> clamp up
    REQUIRE(angularDelta(0.0f, -kTwoPi * 0.5f, 0.1f) == 0.0f);   // -half -> clamp down
    REQUIRE(angularDelta(0.0f,  kTwoPi,         0.3f) == 0.3f);  // full turn -> wraps to 0
}

TEST_CASE("bpmFromFraction maps the full knob range") {
    REQUIRE(bpmFromFraction(0.0f) == kBpmMin);
    REQUIRE(bpmFromFraction(1.0f) == kBpmMax);
    REQUIRE(bpmFromFraction(0.5f) == (kBpmMin + kBpmMax) * 0.5f);
}

TEST_CASE("angleAt measures atan2 about the node centre") {
    const Rect node{ 0.0f, 0.0f, 100.0f, 100.0f };   // centre (50,50)
    REQUIRE(angleAt(node, { 60.0f, 50.0f }) == 0.0f);   // east
    const float south = std::acos(-1.0f) * 0.5f;
    REQUIRE(std::fabs(angleAt(node, { 50.0f, 60.0f }) - south) < 1e-5f);   // south = +pi/2
}
