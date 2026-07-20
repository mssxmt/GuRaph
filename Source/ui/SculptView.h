#pragma once
#include <juce_gui_basics/juce_gui_basics.h>
#include <juce_opengl/juce_opengl.h>
#include <memory>

class GuRaphAudioProcessor;

// SculptView: Phase 3 sculpt UI — a 3D OpenGL canvas where sound modules
// live as deformable clay lumps. Phase 3-1: clear + camera orbit + a single
// FM lump (icosahedron wireframe) pulsing with output RMS.
class SculptView : public juce::Component, private juce::OpenGLRenderer
{
public:
    explicit SculptView(GuRaphAudioProcessor& p);
    ~SculptView() override;

    void paint(juce::Graphics&) override;
    void resized() override;
    void mouseDown(const juce::MouseEvent&) override;
    void mouseDrag(const juce::MouseEvent&) override;

private:
    void newOpenGLContextCreated() override;
    void renderOpenGL() override;
    void openGLContextClosing() override;

    GuRaphAudioProcessor& processor_;
    juce::OpenGLContext   openGLContext_;
    float cameraYaw_   = 0.3f;
    float cameraPitch_ = -0.2f;
    juce::Point<float>  lastMouse_;
    float pulse_ = 0.0f;

    std::unique_ptr<juce::OpenGLShaderProgram> shader_;
    GLuint vbo_ = 0, ibo_ = 0;
    GLint  locMVP_ = 0, locColor_ = 0, locPos_ = 0;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(SculptView)
};
