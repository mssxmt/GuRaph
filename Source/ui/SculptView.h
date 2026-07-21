#pragma once
#include <juce_gui_basics/juce_gui_basics.h>
#include <juce_opengl/juce_opengl.h>
#include <atomic>
#include <functional>
#include <memory>
#include <vector>
#include <utility>

class GuRaphAudioProcessor;

// SculptView: Phase 3 sculpt UI — 3D clay lumps in an OpenGL canvas.
//
// Phase 3-3b-2b: the view is now a DragAndDropTarget so palette items can be
// dropped onto it to add a lump at the drop point (world offset derived from
// the screen position via SculptGeometry). Left-dragging a lump off-canvas
// marks it for removal — release tears it off and asks the editor to remove
// the bound Engine module. Picking uses SculptGeometry::pickNearestLump so
// the kneading drag targets the lump under the cursor instead of always
// index 0.
class SculptView : public juce::Component,
                   private juce::OpenGLRenderer,
                   public juce::DragAndDropTarget
{
public:
    explicit SculptView(GuRaphAudioProcessor& p);
    ~SculptView() override;

    void paint(juce::Graphics&) override;
    void resized() override;
    void mouseDown(const juce::MouseEvent&) override;
    void mouseDrag(const juce::MouseEvent&) override;
    void mouseUp(const juce::MouseEvent&) override;

    // DragAndDropTarget (Phase 3-3b-2b): accept palette drags.
    bool isInterestedInDragSource(const SourceDetails&) override;
    void itemDropped(const SourceDetails&) override;

    // Phase 3-3b-2: add a clay lump bound to an Engine module (kind/index).
    // offset is the lump's 3D position in the scene.
    void addLump(int moduleKind, int moduleId, juce::Vector3D<float> offset);
    // Phase 3-3b-2b: remove a lump by its vector index. Engine module
    // removal is the editor's job — it owns the kind/index binding lookup.
    void removeLump(int lumpIndex);
    int  numLumps() const { return static_cast<int>(lumps_.size()); }

    // Phase 3-3b-2b: fired on palette drop. Editor adds the Engine module
    // and calls addLump with the returned index.
    std::function<void(int kind, int sub, juce::Vector3D<float> offset)> onDropAddModule;
    // Phase 3-3b-2b: fired when a lump is dragged off-canvas. Editor removes
    // the Engine module bound to (kind, engineIndex).
    std::function<void(int kind, int moduleId)> onRemoveLump;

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
        int   moduleKind = 0;   // 0=slot, 1=modulator, 2=fx
        int   moduleId   = 0;   // Phase 3-3c: stable Engine id (survives erase)
    };

    void initLumpAsIco(Lump& lump);
    void physicsStep(Lump& lump, float dt, int lumpIndex);
    int  pickLump(juce::Point<float> screenPos) const;   // -1 if none under cursor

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
    int  draggedLump_   = -1;    // index of the lump a left-drag is kneading
    bool removeOnRelease_ = false;   // Phase 3-3b-2b: dragged off-canvas
    // Drag force is written on the message thread and read on the GL thread.
    std::atomic<float> dragFx_{0.0f};
    std::atomic<float> dragFy_{0.0f};

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(SculptView)
};
