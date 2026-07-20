#pragma once
#include <juce_gui_basics/juce_gui_basics.h>
#include <juce_opengl/juce_opengl.h>
#include <atomic>
#include <memory>
#include <vector>
#include <utility>

class GuRaphAudioProcessor;

// SculptView: Phase 3 sculpt UI — 3D clay lumps in an OpenGL canvas.
//
// Phase 3-3b-1: the view now holds a vector<Lump> rather than a single
// fixed FM lump, so palette DnD (3-3b-2) can push new lumps. Each lump is
// an independent mass-spring soft body at a 3D offset, bound to an Engine
// module (slot/mod/fx) by kind+index. Initial state has one lump (Slot 0,
// FM) so the scene matches Phase 3-2 until the user adds more.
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

    // Phase 3-3b-2: add a clay lump bound to an Engine module (kind/index).
    // offset is the lump's 3D position in the scene.
    void addLump(int moduleKind, int moduleIndex, juce::Vector3D<float> offset);
    int  numLumps() const { return static_cast<int>(lumps_.size()); }

private:
    void newOpenGLContextCreated() override;
    void renderOpenGL() override;
    void openGLContextClosing() override;

    struct Mass { juce::Vector3D<float> pos, vel; };

    struct Lump {
        std::vector<Mass>                  masses;
        std::vector<std::pair<int, int>>   springs;
        std::vector<float>                 restLengths;
        juce::Vector3D<float>              offset;        // scene position
        int   moduleKind   = 0;   // 0=slot, 1=modulator, 2=fx
        int   moduleIndex  = 0;   // Engine index
    };

    void initLumpAsIco(Lump& lump);
    void physicsStep(Lump& lump, float dt, int lumpIndex);

    GuRaphAudioProcessor& processor_;
    juce::OpenGLContext   openGLContext_;
    float cameraYaw_   = 0.3f;
    float cameraPitch_ = -0.2f;
    juce::Point<float>  lastMouse_;
    float pulse_ = 0.0f;

    std::unique_ptr<juce::OpenGLShaderProgram> shader_;
    GLuint vbo_ = 0, ibo_ = 0;
    GLint  locMVP_ = 0, locColor_ = 0, locPos_ = 0;

    std::vector<Lump> lumps_;
    int draggedLump_ = -1;   // index of the lump a left-drag is kneading
    // Drag force is written on the message thread and read on the GL thread.
    std::atomic<float> dragFx_{0.0f};
    std::atomic<float> dragFy_{0.0f};

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(SculptView)
};
