#include <catch2/catch_test_macros.hpp>
#include <catch2/catch_approx.hpp>
#include "Source/core/Transport.h"
using Catch::Approx;

TEST_CASE("advance converts block samples to beat range at 120bpm/48kHz") {
    guraph::Transport t;
    t.prepare(48000.0);
    t.setBpm(120.0);       // 1 beat = 0.5s = 24000 samples
    t.play();
    auto r = t.advance(24000);
    REQUIRE(r.startBeat == Approx(0.0));
    REQUIRE(r.endBeat   == Approx(1.0));
    r = t.advance(12000);
    REQUIRE(r.startBeat == Approx(1.0));
    REQUIRE(r.endBeat   == Approx(1.5));
}
TEST_CASE("beatToSampleOffset maps beat inside block to sample position") {
    guraph::Transport t;
    t.prepare(48000.0); t.setBpm(120.0); t.play();
    auto r = t.advance(24000);            // block covers beats [0,1)
    REQUIRE(t.beatToSampleOffset(r, 0.5) == 12000);
}
TEST_CASE("does not advance while stopped") {
    guraph::Transport t;
    t.prepare(48000.0); t.setBpm(120.0);
    auto r = t.advance(24000);
    REQUIRE(r.endBeat == Approx(0.0));
}
