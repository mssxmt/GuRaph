#include <catch2/catch_test_macros.hpp>
#include <cmath>
#include "Source/dsp/AdEnvelope.h"
using namespace guraph;

TEST_CASE("before any trigger, envelope is inactive and outputs zero") {
    AdEnvelope e; e.prepare(48000.0);
    REQUIRE_FALSE(e.isActive());
    REQUIRE(e.process() == 0.0f);
}
TEST_CASE("attack rises to ~1.0 at the attack boundary") {
    AdEnvelope e; e.prepare(48000.0);
    e.setTimes(0.001f, 0.5f);   // 48-sample attack at 48kHz
    e.trigger();
    float prev = -1.0f;
    float last = 0.0f;
    for (int i = 0; i < 48; ++i) {
        float v = e.process();
        REQUIRE(v >= prev);      // non-decreasing during attack
        prev = v; last = v;
    }
    REQUIRE(std::abs(last - 1.0f) < 1e-4f);
}
TEST_CASE("after attack peak, envelope decays monotonically") {
    AdEnvelope e; e.prepare(48000.0);
    e.setTimes(0.001f, 0.1f);
    e.trigger();
    for (int i = 0; i < 48; ++i) e.process();   // consume attack, reach peak
    float prev = e.process();
    for (int i = 0; i < 100; ++i) {
        float v = e.process();
        REQUIRE(v <= prev);
        prev = v;
    }
}
TEST_CASE("output always stays within [0,1]") {
    AdEnvelope e; e.prepare(48000.0);
    e.setTimes(0.01f, 0.05f);
    e.trigger();
    for (int i = 0; i < 10000; ++i) {
        float v = e.process();
        REQUIRE(v >= 0.0f);
        REQUIRE(v <= 1.0f);
    }
}
TEST_CASE("envelope becomes inactive after sufficient time") {
    AdEnvelope e; e.prepare(48000.0);
    e.setTimes(0.001f, 0.01f);  // short decay
    e.trigger();
    for (int i = 0; i < 48000 && e.isActive(); ++i) e.process();
    REQUIRE_FALSE(e.isActive());
}
TEST_CASE("trigger during decay restarts envelope from zero (hard retrigger)") {
    AdEnvelope e; e.prepare(48000.0);
    e.setTimes(0.001f, 0.5f);
    e.trigger();
    for (int i = 0; i < 48 + 100; ++i) e.process();   // well into decay
    e.trigger();
    float v = e.process();
    REQUIRE(v >= 0.0f);
    REQUIRE(v < 0.1f);          // near zero right after retrigger
    REQUIRE(e.isActive());
}
TEST_CASE("setTimes clamps out-of-range attack and decay without crashing") {
    AdEnvelope e; e.prepare(48000.0);
    e.setTimes(-5.0f, -5.0f);   // below range
    e.trigger();
    REQUIRE(e.process() >= 0.0f);
    e.setTimes(100.0f, 100.0f); // above range
    e.trigger();
    REQUIRE(e.process() >= 0.0f);
}
