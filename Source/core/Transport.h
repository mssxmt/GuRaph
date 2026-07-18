#pragma once
namespace guraph {
struct BeatRange { double startBeat = 0.0, endBeat = 0.0; };

class Transport {
public:
    void prepare(double sampleRate) { sampleRate_ = sampleRate; positionBeats_ = 0.0; }
    void setBpm(double bpm) { bpm_ = bpm; }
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
