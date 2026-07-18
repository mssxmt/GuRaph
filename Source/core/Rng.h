#pragma once
#include <cstdint>
namespace guraph {
// xorshift32: deterministic, allocation-free, good enough for musical randomness
class Rng {
public:
    explicit Rng(uint32_t seed) : state_(seed != 0 ? seed : 1u) {}
    uint32_t next() {
        state_ ^= state_ << 13; state_ ^= state_ >> 17; state_ ^= state_ << 5;
        return state_;
    }
    float nextFloat() { return static_cast<float>(next() >> 8) / 16777216.0f; }
private:
    uint32_t state_;
};
} // namespace guraph
