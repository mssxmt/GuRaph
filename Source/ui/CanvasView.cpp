#include "CanvasView.h"
#include "../PluginProcessor.h"
#include <cmath>

namespace {
// All magic numbers live here so the gesture/geometry maths reads as names
// rather than digits. Tuned by ear/eye for the Phase 1 demo, not derived.
constexpr float kNodeSize            = 130.0f;
constexpr float kNodeMarginX         = 140.0f;
constexpr float kLineBrightnessFloor = 0.30f;   // idle line brightness — dim but visible
constexpr float kLineBrightnessRange = 0.55f;   // how much RMS lifts it toward white
constexpr float kFmPumpAmount        = 0.15f;   // FM scale breathe per unit RMS
constexpr float kFmCoreRatio         = 0.25f;   // inner (fmIndex) / outer (drive) zone split
constexpr float kPulseSmoothingCoeff = 0.2f;    // one-pole smoother — ~83ms time constant at 60fps
constexpr float kRotationRadPerTick  = 0.02f;   // SEQ triangle rotation per 60fps tick
constexpr float kBpmMin              = 60.0f;
constexpr float kBpmMax              = 200.0f;
// Fixed irregular hexagon vertex radii — constants, not per-frame noise,
// so the FM shape stays recognisable across pulses.
constexpr float kHexRadii[6] = { 1.0f, 0.85f, 1.05f, 0.9f, 1.1f, 0.88f };
}

CanvasView::CanvasView(GuRaphAudioProcessor& p) : processor_(p)
{
    setOpaque(true);
    startTimerHz(60);   // ~60 fps pulse/rotation refresh
}

CanvasView::~CanvasView() = default;

void CanvasView::paint(juce::Graphics& g)
{
    g.fillAll(juce::Colour(0xff000000));   // pure black

    // Connection lines brighten with output energy so the graph visibly
    // carries signal when the sequencer fires.
    const float b = kLineBrightnessFloor + kLineBrightnessRange * pulse_;
    g.setColour(juce::Colour::fromFloatRGBA(b, b, b, 1.0f));
    const auto s = seqNode_.getCentre();
    const auto f = fmNode_.getCentre();
    const auto o = outNode_.getCentre();
    g.drawLine({ s, f }, 1.0f);
    g.drawLine({ f, o }, 1.0f);

    g.setColour(juce::Colours::white);

    // SEQ — rotating wireframe triangle.
    {
        const auto c = seqNode_.getCentre();
        const float r = seqNode_.getWidth() * 0.5f;
        juce::Path p;
        for (int i = 0; i < 3; ++i)
        {
            const float a = seqAngle_ + i * juce::MathConstants<float>::twoPi / 3.0f;
            const float x = c.x + r * std::sin(a);
            const float y = c.y - r * std::cos(a);
            if (i == 0) p.startNewSubPath(x, y); else p.lineTo(x, y);
        }
        p.closeSubPath();
        g.strokePath(p, juce::PathStrokeType(1.0f));
    }

    // FM — irregular wireframe hexagon; scale pumps with output so the
    // metallic node visibly reacts to each hit (design §5).
    {
        const auto c = fmNode_.getCentre();
        const float r = fmNode_.getWidth() * 0.5f * (1.0f + kFmPumpAmount * pulse_);
        juce::Path p;
        for (int i = 0; i < 6; ++i)
        {
            const float a = i * juce::MathConstants<float>::twoPi / 6.0f;
            const float rr = r * kHexRadii[i];
            const float x = c.x + rr * std::sin(a);
            const float y = c.y - rr * std::cos(a);
            if (i == 0) p.startNewSubPath(x, y); else p.lineTo(x, y);
        }
        p.closeSubPath();
        g.strokePath(p, juce::PathStrokeType(1.0f));
    }

    // OUT — three concentric circles.
    {
        const auto c = outNode_.getCentre();
        const float r = outNode_.getWidth() * 0.5f;
        for (int i = 1; i <= 3; ++i)
        {
            const float rr = r * static_cast<float>(i) / 3.0f;
            g.drawEllipse(c.x - rr, c.y - rr, rr * 2.0f, rr * 2.0f, 1.0f);
        }
    }
}

void CanvasView::resized()
{
    const auto b = getLocalBounds().toFloat();
    const float cy = b.getCentreY();
    seqNode_ = juce::Rectangle<float>(b.getX() + kNodeMarginX,
                                      cy - kNodeSize * 0.5f,
                                      kNodeSize, kNodeSize);
    fmNode_  = juce::Rectangle<float>(b.getCentreX() - kNodeSize * 0.5f,
                                      cy - kNodeSize * 0.5f,
                                      kNodeSize, kNodeSize);
    outNode_ = juce::Rectangle<float>(b.getRight() - kNodeMarginX - kNodeSize,
                                      cy - kNodeSize * 0.5f,
                                      kNodeSize, kNodeSize);
}

void CanvasView::mouseDown(const juce::MouseEvent& e)
{
    const auto pos = e.position;
    if (seqNode_.contains(pos))
    {
        const bool now = processor_.playRequest.load(std::memory_order_relaxed);
        processor_.playRequest.store(! now, std::memory_order_relaxed);
        drag_ = DragTarget::none;
        return;
    }
    if (fmNode_.contains(pos))
    {
        // Split the single FM gesture surface into two zones — inner core
        // for timbre (fmIndex), outer ring for amount (drive) — so one node
        // carries two parameters without introducing a knob (design §5).
        const auto c = fmNode_.getCentre();
        const float dx = pos.x - c.x, dy = pos.y - c.y;
        const float dist = std::sqrt(dx * dx + dy * dy);
        if (dist < fmNode_.getWidth() * kFmCoreRatio)
        {
            drag_ = DragTarget::fmIndex;
        }
        else
        {
            drag_ = DragTarget::drive;
            // Capture the starting angle AND the current drive: the gesture
            // applies a delta. An absolute angle mapping would jump 0<->1
            // when the drag crosses the atan2 -pi/+pi seam directly behind
            // the node — the most-travelled part of a circular gesture.
            dragStartAngle_  = std::atan2(dy, dx);
            driveAtDragStart_ = processor_.driveValue.load(std::memory_order_relaxed);
        }
        applyDrag(pos);
        return;
    }
    if (outNode_.contains(pos))
    {
        drag_ = DragTarget::bpm;
        applyDrag(pos);
        return;
    }
    drag_ = DragTarget::none;
}

void CanvasView::applyDrag(juce::Point<float> pos)
{
    if (drag_ == DragTarget::fmIndex)
    {
        float v = 1.0f - juce::jmap<float>(pos.y, fmNode_.getY(), fmNode_.getBottom(), 0.0f, 1.0f);
        processor_.fmIndexValue.store(juce::jlimit(0.0f, 1.0f, v), std::memory_order_relaxed);
    }
    else if (drag_ == DragTarget::drive)
    {
        // Apply the angular delta since mouseDown to the captured drive.
        // Wrapping the delta into [-0.5, 0.5] absorbs the atan2 seam.
        const auto c = fmNode_.getCentre();
        const float ang = std::atan2(pos.y - c.y, pos.x - c.x);
        float delta = (ang - dragStartAngle_) / juce::MathConstants<float>::twoPi;
        while (delta > 0.5f)  delta -= 1.0f;
        while (delta < -0.5f) delta += 1.0f;
        const float v = juce::jlimit(0.0f, 1.0f, driveAtDragStart_ + delta);
        processor_.driveValue.store(v, std::memory_order_relaxed);
    }
    else if (drag_ == DragTarget::bpm)
    {
        float v = 1.0f - juce::jmap<float>(pos.y, outNode_.getY(), outNode_.getBottom(), 0.0f, 1.0f);
        const float bpm = juce::jmap<float>(juce::jlimit(0.0f, 1.0f, v), 0.0f, 1.0f, kBpmMin, kBpmMax);
        processor_.bpmValue.store(bpm, std::memory_order_relaxed);
    }
}

void CanvasView::mouseDrag(const juce::MouseEvent& e)
{
    if (drag_ != DragTarget::none)
        applyDrag(e.position);
}

void CanvasView::mouseUp(const juce::MouseEvent&)
{
    drag_ = DragTarget::none;
}

void CanvasView::timerCallback()
{
    const float target = processor_.outputRms.load(std::memory_order_relaxed);
    pulse_ += (target - pulse_) * kPulseSmoothingCoeff;
    // Wrap so float precision doesn't degrade over multi-hour sessions.
    seqAngle_ = std::fmod(seqAngle_ + kRotationRadPerTick, juce::MathConstants<float>::twoPi);
    repaint();
}
