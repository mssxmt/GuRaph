#pragma once
#include <algorithm>
namespace guraph {
struct BeatRange { double startBeat = 0.0, endBeat = 0.0; };

class Transport {
public:
    void prepare(double sampleRate) { sampleRate_ = sampleRate; positionBeats_ = 0.0; }
    // Clamp guards the divisions in advance()/beatToSampleOffset(): an
    // out-of-range bpm (0, negative, or absurdly high) arriving from an
    // uninitialized host or UI widget would otherwise propagate inf/nan
    // through every beat<->sample conversion. Musical range only — Phase 1's
    // UI maps its BPM drag to [60, 200].
    void setBpm(double bpm) { bpm_ = std::clamp(bpm, 20.0, 300.0); }
    double bpm() const { return bpm_; }
    void play() { playing_ = true; }
    void stop() { playing_ = false; positionBeats_ = 0.0; }
    bool isPlaying() const { return playing_; }

    BeatRange advance(int numSamples) {
        BeatRange r{positionBeats_, positionBeats_};
        if (!playing_) return r;
        const double beatsPerSample = bpm_ / 60.0 / sampleRate_;
        r.endBeat = positionBeats_ + beatsPerSample * numSamples;
        positionBeats_ = r.endBeat;
        return r;
    }
    int beatToSampleOffset(const BeatRange& r, double beat) const {
        const double samplesPerBeat = sampleRate_ * 60.0 / bpm_;
        return static_cast<int>((beat - r.startBeat) * samplesPerBeat + 0.5);
    }
private:
    double sampleRate_ = 48000.0, bpm_ = 120.0, positionBeats_ = 0.0;
    bool playing_ = false;
};
} // namespace guraph
