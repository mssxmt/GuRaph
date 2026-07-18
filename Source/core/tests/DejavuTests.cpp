#include <catch2/catch_test_macros.hpp>
#include <vector>
#include "Source/core/Dejavu.h"
#include "Source/core/Rng.h"
using namespace guraph;

TEST_CASE("dejavu prob 0 is bit-identical to raw Rng at same seed (channel 0)") {
    Dejavu d{42};
    Rng r{42};
    for (int i = 0; i < 1000; ++i)
        REQUIRE(d.nextFloat(0) == r.nextFloat());
}

TEST_CASE("same seed produces identical sequence across Dejavu instances") {
    Dejavu a{123}, b{123};
    a.setProbability(0, 0.5f);
    b.setProbability(0, 0.5f);
    for (int i = 0; i < 1000; ++i)
        REQUIRE(a.nextFloat(0) == b.nextFloat(0));
}

TEST_CASE("dejavu nextFloat stays in [0,1)") {
    Dejavu d{7};
    d.setProbability(0, 0.7f);
    for (int i = 0; i < 10000; ++i) {
        float v = d.nextFloat(0);
        REQUIRE(v >= 0.0f); REQUIRE(v < 1.0f);
    }
}

TEST_CASE("prob 1 always replays after warmup; no new generations pushed") {
    Dejavu d{99};
    d.setProbability(0, 1.0f);
    // First call: filled==0 -> fresh branch, seeds the buffer (filled -> 1).
    (void)d.nextFloat(0);
    REQUIRE(d.generations(0) == 1);
    // Every subsequent call hits the replay branch (decision < 1.0 always),
    // which reads history but never pushes — so filled must stay at 1.
    for (int i = 0; i < 1000; ++i) {
        float v = d.nextFloat(0);
        REQUIRE(v >= 0.0f); REQUIRE(v < 1.0f);
    }
    REQUIRE(d.generations(0) == 1);
}

TEST_CASE("prob 1 replays only values present in warmup history") {
    Dejavu d{55};
    // Warm up with prob 0 so each draw is fresh and recorded.
    std::vector<float> warmup;
    for (int i = 0; i < 8; ++i) warmup.push_back(d.nextFloat(0));
    // Switch to pure replay and confirm every returned value was a warmup
    // value — never a brand-new draw.
    d.setProbability(0, 1.0f);
    for (int i = 0; i < 500; ++i) {
        float v = d.nextFloat(0);
        bool known = false;
        for (float w : warmup) if (w == v) { known = true; break; }
        REQUIRE(known);
    }
}

TEST_CASE("generations buffer wraps at kGenerations") {
    Dejavu d{3};
    for (int i = 0; i < Dejavu::kGenerations + 50; ++i)
        d.nextFloat(0);
    REQUIRE(d.generations(0) == Dejavu::kGenerations);
}

TEST_CASE("channels are independent: draws on one don't affect another") {
    Dejavu d{42};
    Dejavu ref{42};   // ref never touches channel 1
    bool differ = false;
    for (int i = 0; i < 100; ++i) {
        float a0 = d.nextFloat(0);
        float a1 = d.nextFloat(1);     // consume on channel 1
        float r0 = ref.nextFloat(0);   // channel 0 only
        REQUIRE(a0 == r0);             // channel 0 sequence unaffected
        if (a0 != a1) differ = true;   // channel 1 is a different stream
    }
    REQUIRE(differ);
}

TEST_CASE("setProbability clamps out-of-range values") {
    Dejavu d{1};
    d.setProbability(0, -5.0f);
    REQUIRE(d.probability(0) == 0.0f);
    d.setProbability(0, 2.0f);
    REQUIRE(d.probability(0) == 1.0f);
    d.setProbability(0, 0.3f);
    REQUIRE(d.probability(0) == 0.3f);
}

TEST_CASE("out-of-range channel is ignored / falls back to 0") {
    Dejavu d{1};
    d.setProbability(-1, 1.0f);
    d.setProbability(Dejavu::kMaxChannels, 1.0f);
    REQUIRE(d.probability(-1) == 0.0f);
    REQUIRE(d.probability(Dejavu::kMaxChannels) == 0.0f);
    float v = d.nextFloat(-5);   // must not crash; falls back to channel 0
    REQUIRE(v >= 0.0f); REQUIRE(v < 1.0f);
}

TEST_CASE("prob 0.5 mixes fresh and replay deterministically") {
    auto run = [](uint32_t seed) {
        Dejavu d{seed};
        d.setProbability(0, 0.5f);
        std::vector<float> out;
        for (int i = 0; i < 200; ++i) out.push_back(d.nextFloat(0));
        return out;
    };
    REQUIRE(run(7) == run(7));   // deterministic for fixed seed+prob

    // At prob 0.5, replays recycle earlier values, so the distinct-value
    // count stays below the draw count. Exact split is seed-dependent;
    // only the "some repetition exists" property is asserted.
    auto seq = run(7);
    int distinct = 0;
    for (size_t i = 0; i < seq.size(); ++i) {
        bool novel = true;
        for (size_t j = 0; j < i; ++j) if (seq[j] == seq[i]) { novel = false; break; }
        if (novel) ++distinct;
    }
    REQUIRE(distinct < (int)seq.size());
}
