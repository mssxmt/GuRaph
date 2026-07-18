#include <catch2/catch_test_macros.hpp>
#include "Source/core/Rng.h"

TEST_CASE("same seed produces identical sequence") {
    guraph::Rng a{42}, b{42};
    for (int i = 0; i < 100; ++i)
        REQUIRE(a.nextFloat() == b.nextFloat());
}
TEST_CASE("nextFloat stays in [0,1)") {
    guraph::Rng r{7};
    for (int i = 0; i < 10000; ++i) {
        float v = r.nextFloat();
        REQUIRE(v >= 0.0f); REQUIRE(v < 1.0f);
    }
}
TEST_CASE("different seeds diverge") {
    guraph::Rng a{1}, b{2};
    REQUIRE(a.nextFloat() != b.nextFloat());
}
