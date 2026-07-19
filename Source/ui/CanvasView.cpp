#include "CanvasView.h"
#include "../PluginProcessor.h"
#include <cmath>

namespace {
// Paint-only tuning — geometry/gesture constants live in CanvasGeometry.h.
constexpr float kLineBrightnessFloor   = 0.30f;   // idle line brightness — dim but visible
constexpr float kLineBrightnessRange   = 0.55f;   // how much RMS lifts it toward white
constexpr float kFmPumpAmount          = 0.15f;   // FM scale breathe per unit RMS
constexpr float kPulseSmoothingCoeff   = 0.2f;    // one-pole smoother (~83ms @ 60fps)
constexpr float kRotationRadPerTick    = 0.02f;   // SEQ triangle rotation per tick
constexpr float kIdleRmsThreshold      = 0.01f;   // below this counts as "quiet"
constexpr int   kIdleTicksBeforeThrottle = 180;   // ~3s quiet before throttling
constexpr int   kIdleTimerHz           = 20;
constexpr int   kActiveTimerHz         = 60;
constexpr float kDragStrokeActive      = 2.0f;    // feedback: dragged node outline
constexpr float kDragStrokeIdle        = 1.0f;
// Fixed irregular hexagon vertex radii — constants, not per-frame noise, so
// the FM shape stays recognisable across pulses.
constexpr float kHexRadii[6] = { 1.0f, 0.85f, 1.05f, 0.9f, 1.1f, 0.88f };

// JUCE <-> canvas POD adapters. Keep the conversion in one place so the
// gesture/layout maths never need to know about juce types.
juce::Rectangle<float> toJuce(guraph::canvas::Rect r) { return { r.x, r.y, r.w, r.h }; }
guraph::canvas::Vec2   toGeom(juce::Point<float> p)   { return { p.x, p.y }; }
} // namespace

CanvasView::CanvasView(GuRaphAudioProcessor& p) : processor_(p)
{
    setOpaque(true);
    setWantsKeyboardFocus(true);    // C6b-2: receive keyPressed (f/a/o)
    startTimerHz(kActiveTimerHz);   // ~60 fps pulse/rotation refresh
}

CanvasView::~CanvasView() = default;

void CanvasView::paint(juce::Graphics& g)
{
    using namespace guraph::canvas;
    g.fillAll(juce::Colour(0xff000000));   // pure black

    // Connection lines brighten with output energy so the graph visibly
    // carries signal when the sequencer fires.
    const float b = kLineBrightnessFloor + kLineBrightnessRange * pulse_;
    g.setColour(juce::Colour::fromFloatRGBA(b, b, b, 1.0f));
    const auto s = toJuce(layout_.seq).getCentre();
    const auto f = toJuce(layout_.fm).getCentre();
    const auto x = toJuce(layout_.fx).getCentre();
    const auto o = toJuce(layout_.out).getCentre();
    g.drawLine({ s, f }, 1.0f);
    g.drawLine({ f, x }, 1.0f);
    g.drawLine({ x, o }, 1.0f);

    g.setColour(juce::Colours::white);

    // Drag feedback: thicken the outline of the node currently being
    // dragged so the user sees which parameter their gesture is moving
    // (design §5 — the canvas itself is the only feedback channel).
    const float seqStroke = (drag_ == Target::seqRing) ? kDragStrokeActive : kDragStrokeIdle;
    const float fmStroke  = (drag_ == Target::fmCore || drag_ == Target::fmRing) ? kDragStrokeActive : kDragStrokeIdle;
    const float fxStroke  = (drag_ == Target::fxCore || drag_ == Target::fxRing) ? kDragStrokeActive : kDragStrokeIdle;
    const float outStroke = (drag_ == Target::outVertical) ? kDragStrokeActive : kDragStrokeIdle;

    // SEQ — rotating wireframe triangle, ringed by a dejavu-probability arc.
    // The arc is the only visible cue that the SEQ ring gesture does
    // something: without it, dragging the ring shifts rhythm density with
    // no on-screen feedback, which reads as "nothing happened" (or worse,
    // as a tempo change). Arc sweeps from 12 o'clock clockwise by
    // dejavuProbValue of a full turn.
    {
        const auto c = toJuce(layout_.seq).getCentre();
        const float r = layout_.seq.w * 0.5f;

        const float dejavuProb = processor_.dejavuProbValue.load(std::memory_order_relaxed);
        const float ringR = r * 1.18f;
        g.setColour(juce::Colour::fromFloatRGBA(0.22f, 0.22f, 0.22f, 1.0f));   // faint base ring
        g.drawEllipse(c.x - ringR, c.y - ringR, ringR * 2.0f, ringR * 2.0f, 1.0f);
        if (dejavuProb > 0.001f)
        {
            const float start = -juce::MathConstants<float>::pi / 2.0f;             // 12 o'clock
            const float end   = start + dejavuProb * juce::MathConstants<float>::twoPi;
            juce::Path arc;
            arc.addCentredArc(c.x, c.y, ringR, ringR, 0.0f, start, end, false);
            g.setColour(juce::Colours::white);
            g.strokePath(arc, juce::PathStrokeType(2.0f));
        }

        juce::Path p;
        for (int i = 0; i < 3; ++i)
        {
            const float a = seqAngle_ + i * juce::MathConstants<float>::twoPi / 3.0f;
            const float x = c.x + r * std::sin(a);
            const float y = c.y - r * std::cos(a);
            if (i == 0) p.startNewSubPath(x, y); else p.lineTo(x, y);
        }
        p.closeSubPath();
        g.strokePath(p, juce::PathStrokeType(seqStroke));
    }

    // FM — irregular wireframe hexagon; scale pumps with output so the
    // metallic node visibly reacts to each hit (design §5).
    {
        const auto c = toJuce(layout_.fm).getCentre();
        const float r = layout_.fm.w * 0.5f * (1.0f + kFmPumpAmount * pulse_);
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
        g.strokePath(p, juce::PathStrokeType(fmStroke));
    }

    // FX — wireframe diamond; ring shows the representative-param amount as
    // an arc (same cue pattern as SEQ's dejavu). The diamond reads distinct
    // from the SEQ triangle / FM hexagon / OUT circles. Core click cycles
    // FX type; ring drag sweeps the representative param.
    {
        const auto c = toJuce(layout_.fx).getCentre();
        const float r = layout_.fx.w * 0.5f;

        const float fxParam = processor_.fxParamValue.load(std::memory_order_relaxed);
        const float ringR = r * 1.18f;
        g.setColour(juce::Colour::fromFloatRGBA(0.22f, 0.22f, 0.22f, 1.0f));   // faint base ring
        g.drawEllipse(c.x - ringR, c.y - ringR, ringR * 2.0f, ringR * 2.0f, 1.0f);
        if (fxParam > 0.001f)
        {
            const float start = -juce::MathConstants<float>::pi / 2.0f;             // 12 o'clock
            const float end   = start + fxParam * juce::MathConstants<float>::twoPi;
            juce::Path arc;
            arc.addCentredArc(c.x, c.y, ringR, ringR, 0.0f, start, end, false);
            g.setColour(juce::Colours::white);
            g.strokePath(arc, juce::PathStrokeType(2.0f));
        }

        juce::Path p;
        p.startNewSubPath(c.x, c.y - r);
        p.lineTo(c.x + r, c.y);
        p.lineTo(c.x, c.y + r);
        p.lineTo(c.x - r, c.y);
        p.closeSubPath();
        g.setColour(juce::Colours::white);
        g.strokePath(p, juce::PathStrokeType(fxStroke));
    }

    // OUT — three concentric circles.
    {
        const auto c = toJuce(layout_.out).getCentre();
        const float r = layout_.out.w * 0.5f;
        for (int i = 1; i <= 3; ++i)
        {
            const float rr = r * static_cast<float>(i) / 3.0f;
            g.drawEllipse(c.x - rr, c.y - rr, rr * 2.0f, rr * 2.0f, outStroke);
        }
    }
}

void CanvasView::resized()
{
    const auto b = getLocalBounds().toFloat();
    layout_ = guraph::canvas::layoutFor({ b.getX(), b.getY(), b.getWidth(), b.getHeight() });
}

void CanvasView::mouseDown(const juce::MouseEvent& e)
{
    using namespace guraph::canvas;
    const Vec2 pos = toGeom(e.position);
    // Fully qualified: an unqualified hitTest() would resolve to the
    // inherited juce::Component::hitTest(int, int) and fail to convert
    // Layout/Vec2 -> int.
    const Target t = guraph::canvas::hitTest(layout_, pos);

    // seqCore is a discrete click (play/stop), not a drag — clear drag_ so
    // subsequent mouseDrag does nothing until the next mouseDown picks a
    // continuous target.
    if (t == Target::seqCore)
    {
        const bool now = processor_.playRequest.load(std::memory_order_relaxed);
        processor_.playRequest.store(! now, std::memory_order_relaxed);
        drag_ = Target::none;
        return;
    }

    // fxCore is a discrete click (cycle FX type), not a drag — same pattern
    // as seqCore. The audio thread picks up the new index and calls setFx.
    if (t == Target::fxCore)
    {
        const int cur = processor_.fxTypeValue.load(std::memory_order_relaxed);
        processor_.fxTypeValue.store(cycleFxType(cur), std::memory_order_relaxed);
        drag_ = Target::none;
        return;
    }

    // Angular targets capture the start angle + current value so the drag
    // applies a seam-wrapped delta rather than an absolute mapping.
    if (t == Target::fmRing)
    {
        dragStartAngle_  = angleAt(layout_.fm, pos);
        valueAtDragStart_ = processor_.driveValue.load(std::memory_order_relaxed);
    }
    else if (t == Target::seqRing)
    {
        dragStartAngle_  = angleAt(layout_.seq, pos);
        valueAtDragStart_ = processor_.dejavuProbValue.load(std::memory_order_relaxed);
    }
    else if (t == Target::fxRing)
    {
        dragStartAngle_  = angleAt(layout_.fx, pos);
        valueAtDragStart_ = processor_.fxParamValue.load(std::memory_order_relaxed);
    }

    drag_ = t;
    if (drag_ != Target::none) applyDrag(e.position);
}

void CanvasView::applyDrag(juce::Point<float> p)
{
    using namespace guraph::canvas;
    const Vec2 pos = toGeom(p);
    switch (drag_)
    {
        case Target::seqRing: {
            const float ang = angleAt(layout_.seq, pos);
            const float v = angularDelta(dragStartAngle_, ang, valueAtDragStart_);
            processor_.dejavuProbValue.store(v, std::memory_order_relaxed);
            break;
        }
        case Target::fmCore:
            processor_.fmIndexValue.store(verticalFraction(layout_.fm, pos),
                                          std::memory_order_relaxed);
            break;
        case Target::fmRing: {
            const float ang = angleAt(layout_.fm, pos);
            const float v = angularDelta(dragStartAngle_, ang, valueAtDragStart_);
            processor_.driveValue.store(v, std::memory_order_relaxed);
            break;
        }
        case Target::outVertical: {
            const float f = verticalFraction(layout_.out, pos);
            processor_.bpmValue.store(bpmFromFraction(f), std::memory_order_relaxed);
            break;
        }
        case Target::none:
        case Target::seqCore:
        case Target::fxCore:
            break;
        case Target::fxRing: {
            const float ang = angleAt(layout_.fx, pos);
            const float v = angularDelta(dragStartAngle_, ang, valueAtDragStart_);
            processor_.fxParamValue.store(v, std::memory_order_relaxed);
            break;
        }
    }
}

void CanvasView::mouseDrag(const juce::MouseEvent& e)
{
    if (drag_ != Target::none)
        applyDrag(e.position);
}

void CanvasView::mouseUp(const juce::MouseEvent&)
{
    drag_ = Target::none;
}

bool CanvasView::keyPressed(const juce::KeyPress& key)
{
    // C6b-2: quick voice swap + sample load. Throwaway-grade UI until the
    // Phase 3 sculpt UI takes over. o = FileChooser -> Sampler, f = Fm, a = Am.
    if (key == juce::KeyPress('f')) {
        processor_.voiceTypeValue.store(0, std::memory_order_relaxed);
        return true;
    }
    if (key == juce::KeyPress('a')) {
        processor_.voiceTypeValue.store(1, std::memory_order_relaxed);
        return true;
    }
    if (key == juce::KeyPress('o')) {
        // JUCE 8 FileChooser: launchAsync is the modal-loop-free API
        // (synchronous browseFor* needs JUCE_MODAL_LOOPS_PERMITTED, off by
        // default in JUCE 8). Hold the chooser in fileChooser_ so it survives
        // the callback.
        fileChooser_ = std::make_shared<juce::FileChooser>(
            "Load a sample into Slot 0",
            juce::File::getSpecialLocation(juce::File::userHomeDirectory),
            "*.wav;*.aif;*.aiff;*.flac");
        fileChooser_->launchAsync(
            juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles,
            [this](const juce::FileChooser& fc) {
                const auto url = fc.getURLResult();
                if (url.isLocalFile() && processor_.loadSampleFile(url.getLocalFile()))
                    processor_.voiceTypeValue.store(2, std::memory_order_relaxed);
            });
        return true;
    }
    return false;
}

void CanvasView::timerCallback()
{
    const float target = processor_.outputRms.load(std::memory_order_relaxed);
    pulse_ += (target - pulse_) * kPulseSmoothingCoeff;
    // Wrap so float precision doesn't degrade over multi-hour sessions.
    seqAngle_ = std::fmod(seqAngle_ + kRotationRadPerTick, guraph::canvas::kTwoPi);
    repaint();

    // Idle throttle: a sustained quiet output drops the repaint rate to
    // save CPU; any loud hit snaps it back to the full rate. Only the Hz
    // changes (timerHz_ guards redundant startTimerHz calls) — the SEQ
    // rotation still advances so the canvas never fully freezes.
    if (target < kIdleRmsThreshold)
    {
        if (++idleTicks_ >= kIdleTicksBeforeThrottle && timerHz_ != kIdleTimerHz)
        {
            startTimerHz(kIdleTimerHz);
            timerHz_ = kIdleTimerHz;
        }
    }
    else
    {
        idleTicks_ = 0;
        if (timerHz_ != kActiveTimerHz)
        {
            startTimerHz(kActiveTimerHz);
            timerHz_ = kActiveTimerHz;
        }
    }
}
