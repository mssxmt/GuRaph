#pragma once
#include <juce_gui_basics/juce_gui_basics.h>
#include <memory>
#include "CanvasGeometry.h"

class GuRaphAudioProcessor;

//==============================================================================
// CanvasView — Phase 2 node-canvas UI (design doc §5).
//
// Three wireframe nodes (SEQ rotating triangle -> FM irregular hexagon ->
// OUT concentric circles) on a pure-black field. No knobs or sliders —
// direct gesture manipulation only. The output RMS (read from the
// processor's atomic) pulses the connection-line brightness and the FM
// node's scale, so the canvas visibly reacts to what is playing.
//
// All hit-testing, layout, and gesture->parameter maths live in the
// JUCE-free CanvasGeometry.h and are unit-tested there; this class is the
// thin JUCE adapter that converts juce types <-> canvas POD types, paints,
// and forwards gestures to the processor's atomic channel. UI -> audio
// never touches the Engine directly (see PluginProcessor.h encapsulation).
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
    bool keyPressed(const juce::KeyPress&) override;  // C6b-2: o=load sample / f=Fm / a=Am

private:
    void timerCallback() override;
    void applyDrag(juce::Point<float> pos);

    using Target = guraph::canvas::Target;

    GuRaphAudioProcessor& processor_;
    float pulse_ = 0.0f;             // one-pole-smoothed outputRms
    float seqAngle_ = 0.0f;          // slow triangle rotation
    Target drag_ = Target::none;

    // Angular gestures (drive / dejavu) capture the start angle AND the
    // parameter's value at mouseDown, so the delta can be wrapped through
    // the atan2 seam without a 0<->1 jump (see CanvasGeometry::angularDelta).
    float dragStartAngle_ = 0.0f;
    float valueAtDragStart_ = 0.0f;

    guraph::canvas::Layout layout_{};

    // Idle throttle: a sustained quiet output drops the repaint rate to
    // save CPU; any loud hit snaps it back to the full rate. The SEQ
    // rotation still progresses (just slower), so the canvas never freezes.
    int idleTicks_ = 0;
    int timerHz_   = 60;

    // C6b-2: held alive across the async FileChooser callback (JUCE 8 API).
    std::shared_ptr<juce::FileChooser> fileChooser_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(CanvasView)
};
