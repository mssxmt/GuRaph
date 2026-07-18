#pragma once
#include <juce_gui_basics/juce_gui_basics.h>

class GuRaphAudioProcessor;

//==============================================================================
// CanvasView — Phase 1 node-canvas UI (design doc §5).
//
// Three wireframe nodes (SEQ rotating triangle -> FM irregular hexagon ->
// OUT concentric circles) on a pure-black field. No knobs or sliders —
// direct gesture manipulation only. The output RMS (read from the
// processor's atomic) pulses the connection-line brightness and the FM
// node's scale, so the canvas visibly reacts to what is playing.
//
// UI -> audio goes exclusively through the processor's atomic channel;
// CanvasView never touches the Engine directly (see PluginProcessor.h's
// engine_ encapsulation note).
//==============================================================================
class CanvasView : public juce::Component,
                   private juce::Timer
{
public:
    explicit CanvasView(GuRaphAudioProcessor& p);
    ~CanvasView() override;

    void paint(juce::Graphics&) override;
    void resized() override;
    void mouseDown(const juce::MouseEvent&) override;
    void mouseDrag(const juce::MouseEvent&) override;
    void mouseUp(const juce::MouseEvent&) override;

private:
    void timerCallback() override;
    void applyDrag(juce::Point<float> pos);

    enum class DragTarget { none, fmIndex, drive, bpm };

    GuRaphAudioProcessor& processor_;
    float pulse_ = 0.0f;             // one-pole-smoothed outputRms
    float seqAngle_ = 0.0f;          // slow triangle rotation
    DragTarget drag_ = DragTarget::none;

    // drive gesture captures: angular drag is applied as a delta from the
    // position at mouseDown, so crossing the atan2 -pi/+pi seam behind the
    // node doesn't make drive jump 0<->1 (see applyDrag).
    float dragStartAngle_ = 0.0f;
    float driveAtDragStart_ = 0.0f;

    juce::Rectangle<float> seqNode_, fmNode_, outNode_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(CanvasView)
};
