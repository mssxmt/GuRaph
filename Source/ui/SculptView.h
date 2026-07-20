#pragma once
#include <juce_gui_basics/juce_gui_basics.h>
#include <juce_opengl/juce_opengl.h>
#include <atomic>
#include <memory>
#include <vector>
#include <utility>

class GuRaphAudioProcessor;

// SculptView: Phase 3 sculpt UI — 3D clay lumps. Phase 3-2 adds a mass-spring
// deformation: the FM lump's icosahedron vertices are masses on springs, so a
// drag pulls the mesh and it springs back. Drag amount maps to FM index.
//
// Input: left-drag = knead the lump (apply force + set FM index), right-drag
// = orbit the camera. Phase 3-3+ will add palette DnD, clay-adhesion patches.
class SculptView : public juce::Component, private juce::OpenGLRenderer
{
public:
    explicit SculptView(GuRaphAudioProcessor& p);
    ~SculptView() override;

    void paint(juce::Graphics&) override;
    void resized() override;
    void mouseDown(const juce::MouseEvent&) override;
    void mouseDrag(const juce::MouseEvent&) override;
    void mouseUp(const juce::MouseEvent&) override;

private:
    void newOpenGLContextCreated() override;
    void renderOpenGL() override;
    void openGLContextClosing() override;
    void physicsStep(float dt);

    struct Mass { juce::Vector3D<float> pos, vel; };

    GuRaphAudioProcessor& processor_;
    juce::OpenGLContext   openGLContext_;
    float cameraYaw_   = 0.3f;
    float cameraPitch_ = -0.2f;
    juce::Point<float>  lastMouse_;
    float pulse_ = 0.0f;

    std::unique_ptr<juce::OpenGLShaderProgram> shader_;
    GLuint vbo_ = 0, ibo_ = 0;
    GLint  locMVP_ = 0, locColor_ = 0, locPos_ = 0;

    // C3-2 soft body: masses at the ico verts, springs along the edges.
    std::vector<Mass>                  masses_;
    std::vector<std::pair<int, int>>   springs_;
    std::vector<float>                 restLengths_;
    // Drag force is written on the message thread (mouseDrag) and read on the
    // GL render thread (physicsStep), so it needs to be atomic.
    std::atomic<float> dragFx_{0.0f};
    std::atomic<float> dragFy_{0.0f};

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(SculptView)
};
