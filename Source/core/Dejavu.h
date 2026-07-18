#pragma once
#include <array>
#include <cstdint>
#include "Rng.h"
namespace guraph {

// Dejavu: the controlled-repetition engine that underpins every sequencer
// type's randomness (design doc §3.2). Each "channel" is an independent
// random stream with its own 32-generation ring buffer; nextFloat() either
// draws fresh (recording the result as the newest generation) or replays a
// past generation, governed by a single per-channel probability. This makes
// the repetition/variation balance continuously controllable — the musical
// idea dubrussell "2020" demonstrated and that pure algorithmic generation
// (GuRove's lesson) lacks.
//
// Why per-channel independent RNGs (not one shared stream): so that adding
// a second consumer (Melody pitch, micro-timing, ...) later cannot perturb
// the first consumer's draw order. Channel 0 deliberately keeps the raw
// seed unchanged so the legacy single-stream consumption sequence — which
// existing seq/engine regression tests assume at seed 42 — stays
// byte-identical when dejavu sits at its default (prob 0).
//
// Consumption-order contract (the HANDOVER warning, addressed at the
// source): with prob == 0 the fast path performs exactly one
// rng.nextFloat() per call and records it, identical to the pre-Dejavu
// RhythmSeq — so every existing deterministic test passes unchanged. With
// prob > 0 consumption is data-dependent (1 draw on a replay branch, 2 on
// a fresh branch), but still fully determined by prob and the seed, so
// a==b and blockSize-independence continue to hold.
//
// Threading: nextFloat() is audio-thread only and allocation-free.
// setProbability() is RT-safe (one clamped float write, touches only its
// own channel) and is meant for the block-boundary RT-setter path.
class Dejavu {
public:
    static constexpr int kMaxChannels = 16;
    static constexpr int kGenerations = 32;

    explicit Dejavu(uint32_t seed) {
        // channels_ is value-zeroed by the default member initializer below;
        // only the per-channel RNG state needs seeding. Channel 0 keeps the
        // raw seed (see channelSeed) so the legacy draw sequence survives.
        for (int ch = 0; ch < kMaxChannels; ++ch)
            channels_[ch].rng = Rng{channelSeed(seed, ch)};
    }

    // RT-safe. prob is clamped to [0,1]: 0 = always fresh (bit-identical to
    // raw Rng), 1 = always replay a past generation once one is stored.
    void setProbability(int channel, float prob) {
        if (channel < 0 || channel >= kMaxChannels) return;
        channels_[channel].prob = prob < 0.0f ? 0.0f : (prob > 1.0f ? 1.0f : prob);
    }
    float probability(int channel) const {
        if (channel < 0 || channel >= kMaxChannels) return 0.0f;
        return channels_[channel].prob;
    }
    // Generations currently stored on `channel` (0..kGenerations).
    int generations(int channel) const {
        if (channel < 0 || channel >= kMaxChannels) return 0;
        return channels_[channel].filled;
    }

    // Returns a value in [0,1). Out-of-range channel falls back to 0 so a
    // stray caller can never crash audio.
    float nextFloat(int channel) {
        if (channel < 0 || channel >= kMaxChannels) channel = 0;
        Channel& c = channels_[channel];

        // Fast path: dejavu off -> one draw, recorded as the newest
        // generation. Bit-identical to Rng::nextFloat(), so prob=0 preserves
        // every legacy regression test (HANDOVER warning resolved here).
        if (c.prob <= 0.0f) {
            const float fresh = c.rng.nextFloat();
            push(c, fresh);
            return fresh;
        }

        // Dejavu path: one draw decides replay-vs-fresh AND (on replay)
        // which generation. A second draw happens only on the fresh branch,
        // so total consumption is data-dependent once dejavu is on — but
        // deterministic for a fixed prob, preserving a==b and
        // blockSize-independence.
        const float decision = c.rng.nextFloat();
        if (decision < c.prob && c.filled > 0) {
            // decision is uniform on [0, c.prob) conditional on this branch,
            // so normalized spans [0,1) and selects generations uniformly.
            const float normalized = decision / c.prob;
            const int gen = static_cast<int>(normalized * static_cast<float>(c.filled));
            const int idx = (c.writeIdx - 1 - (gen % kGenerations) + kGenerations) % kGenerations;
            return c.history[idx];
        }
        const float fresh = c.rng.nextFloat();
        push(c, fresh);
        return fresh;
    }

private:
    struct Channel {
        Rng rng{1u};   // default-state; overwritten per-channel in the ctor
        std::array<float, kGenerations> history{};
        int writeIdx = 0;
        int filled = 0;
        float prob = 0.0f;
    };

    static void push(Channel& c, float value) {
        c.history[c.writeIdx] = value;
        c.writeIdx = (c.writeIdx + 1) % kGenerations;
        if (c.filled < kGenerations) ++c.filled;
    }

    // Channel 0 keeps the raw seed so the legacy single-stream consumption
    // sequence is preserved exactly; other channels derive an independent
    // seed via splitmix64 mixing so consumers never couple. splitmix64 is
    // the canonical high-quality 64->64 mixer and is allocation-free.
    static uint32_t channelSeed(uint32_t seed, int ch) {
        if (ch == 0) return seed != 0u ? seed : 1u;
        uint64_t z = static_cast<uint64_t>(seed)
                     + 0x9E3779B97F4A7C15ULL
                     + static_cast<uint64_t>(ch);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        z ^= (z >> 31);
        return static_cast<uint32_t>(z) | 1u;   // Rng rejects the zero state
    }

    std::array<Channel, kMaxChannels> channels_{};
};

} // namespace guraph
