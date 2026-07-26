#include <catch2/catch_test_macros.hpp>
#include <catch2/catch_approx.hpp>
#include <cmath>
#include <vector>
#include "Source/ui/SculptGeometry.h"
using namespace guraph::sculpt;
using Catch::Approx;

TEST_CASE("screenToWorld maps the screen centre to the world origin") {
    const int w = 1024, h = 600;
    const Vec3 c = screenToWorld({ w * 0.5f, h * 0.5f }, w, h);
    REQUIRE(std::fabs(c.x) < 1e-4f);
    REQUIRE(std::fabs(c.y) < 1e-4f);
    REQUIRE(std::fabs(c.z) < 1e-6f);
}

TEST_CASE("screenToWorld: left edge is -x, top edge is +y") {
    const int w = 800, h = 600;
    const Vec3 left = screenToWorld({ 0.0f, h * 0.5f }, w, h);
    REQUIRE(left.x < 0.0f);
    const Vec3 top = screenToWorld({ w * 0.5f, 0.0f }, w, h);
    REQUIRE(top.y > 0.0f);   // screen top -> world +y (flipped)
}

TEST_CASE("worldToScreen is the inverse of screenToWorld") {
    const int w = 1024, h = 600;
    const Vec2 screen{ 350.0f, 210.0f };
    const Vec3 world = screenToWorld(screen, w, h);
    const Vec2 back  = worldToScreen(world, w, h);
    REQUIRE(std::fabs(back.x - screen.x) < 1e-3f);
    REQUIRE(std::fabs(back.y - screen.y) < 1e-3f);
}

TEST_CASE("worldToScreen maps the world origin to the screen centre") {
    const int w = 1024, h = 600;
    const Vec2 c = worldToScreen({ 0.0f, 0.0f, 0.0f }, w, h);
    REQUIRE(std::fabs(c.x - w * 0.5f) < 1e-3f);
    REQUIRE(std::fabs(c.y - h * 0.5f) < 1e-3f);
}

TEST_CASE("pickNearestLump returns the closest lump within the threshold") {
    const int w = 1024, h = 600;
    // Two lumps: one at the origin (screen centre), one offset to +x.
    std::vector<Vec3> lumps = { { 0.0f, 0.0f, 0.0f }, { 3.0f, 0.0f, 0.0f } };
    const Vec2 rightProj = worldToScreen({ 3.0f, 0.0f, 0.0f }, w, h);
    // Cursor near the right lump's projected centre picks index 1.
    REQUIRE(pickNearestLump(lumps, { rightProj.x + 5.0f, rightProj.y }, w, h, 80.0f) == 1);
    // Cursor near the centre lump picks index 0.
    REQUIRE(pickNearestLump(lumps, { w * 0.5f + 3.0f, h * 0.5f }, w, h, 80.0f) == 0);
}

TEST_CASE("pickNearestLump returns -1 when nothing is within threshold") {
    const int w = 1024, h = 600;
    std::vector<Vec3> lumps = { { 0.0f, 0.0f, 0.0f } };
    // Cursor in the corner, far from the centre lump.
    REQUIRE(pickNearestLump(lumps, { 10.0f, 10.0f }, w, h, 20.0f) == -1);
    // Empty list is safe.
    REQUIRE(pickNearestLump({}, { 500.0f, 300.0f }, w, h, 100.0f) == -1);
}

TEST_CASE("Phase 3-5a: lumpScale maps pulse to scale") {
    using namespace guraph::sculpt;
    REQUIRE(lumpScale(0.0f) == 1.0f);
    REQUIRE(lumpScale(1.0f) == Approx(1.5f).epsilon(0.001f));
}

TEST_CASE("Phase 3-5a: modTwist maps bipolar level to +-pi/24") {
    using namespace guraph::sculpt;
    constexpr float kPi = 3.14159265358979323846f;
    REQUIRE(modTwist(0.5f) == Approx(0.0f).epsilon(0.001f));
    REQUIRE(modTwist(1.0f) == Approx(kPi / 24.0f).epsilon(0.001f));
    REQUIRE(modTwist(0.0f) == Approx(-kPi / 24.0f).epsilon(0.001f));
}

TEST_CASE("Phase 3-5a: hsvToRgb converts red and green") {
    using namespace guraph::sculpt;
    const Vec3 red  = hsvToRgb(0.0f, 1.0f, 1.0f);
    REQUIRE(red.x == Approx(1.0f).epsilon(0.001f));
    REQUIRE(red.y == Approx(0.0f).epsilon(0.001f));
    const Vec3 green = hsvToRgb(1.0f / 3.0f, 1.0f, 1.0f);
    REQUIRE(green.y == Approx(1.0f).epsilon(0.001f));
}

TEST_CASE("Phase 3-5a: fxBaseColor is distinct per type") {
    using namespace guraph::sculpt;
    const Vec3 a = fxBaseColor(0);   // Bitcrush
    const Vec3 b = fxBaseColor(1);   // Delay
    REQUIRE(std::fabs(a.x - b.x) + std::fabs(a.y - b.y) + std::fabs(a.z - b.z)
            > 0.01f);
}
