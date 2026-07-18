#include "PluginEditor.h"
#include "PluginProcessor.h"

//==============================================================================
GuRaphAudioProcessorEditor::GuRaphAudioProcessorEditor(GuRaphAudioProcessor& p)
    : juce::AudioProcessorEditor(p), canvas_(p)
{
    // addAndMakeVisible before setSize so the child is already visible when
    // setSize() triggers the first resized()/paint() pass — avoids a rare
    // first-frame flicker on some hosts.
    addAndMakeVisible(canvas_);
    setSize(900, 600);
}

GuRaphAudioProcessorEditor::~GuRaphAudioProcessorEditor() = default;

void GuRaphAudioProcessorEditor::resized()
{
    // CanvasView fills the whole window — it owns all painting/input.
    canvas_.setBounds(getLocalBounds());
}
