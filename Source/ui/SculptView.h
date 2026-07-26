#pragma once
#include <juce_gui_basics/juce_gui_basics.h>
#include <juce_opengl/juce_opengl.h>
#include "SculptGeometry.h"
#include <atomic>
#include <functional>
#include <memory>
#include <set>
#include <utility>
#include <vector>

class GuRaphAudioProcessor;

// SculptView: Phase 3 sculpt UI — 3D clay lumps in an OpenGL canvas.
//
// Phase 3-4a: clay-welding. Drag a lump by its CORE (centre ~40% of its
// screen footprint) to MOVE it; drag the RING to KNEAD it (FM-index gesture
// on Slot 0). Drag a Modulator lump near a Slot lump and they weld — a
// green line appears and the Engine gains a ModRoute (Mod -> Slot's FM
// index). Drag them apart and the weld severs (hysteresis prevents chatter).
// This is the modular patch surface; SEQ/Voice separation arrives later.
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
    void mouseDoubleClick(const juce::MouseEvent&) override;   // Phase 3-fix: Sampler reload

    bool isInterestedInDragSource(const SourceDetails&) override;
    void itemDropped(const SourceDetails&) override;

    void addLump(int moduleKind, int moduleId, int voiceSub, juce::Vector3D<float> offset);
    void removeLump(int lumpIndex);
    int  numLumps() const { return static_cast<int>(lumps_.size()); }

    std::function<void(int kind, int sub, juce::Vector3D<float> offset)> onDropAddModule;
    std::function<void(int kind, int moduleId)> onRemoveLump;
    // Phase 3-4a: clay-welding edges. Fired (modId, slotId) on the message
    // thread (via MessageManager::callAsync) when a Mod lump crosses the
    // weld/unweld distance of a Slot lump.
    std::function<void(int modId, int slotId)> onWeld;
    std::function<void(int modId, int slotId)> onUnweld;
    // Phase 3-fix: a Sampler lump was double-clicked -> host opens a FileChooser
    // to (re)load the sample (broadcast to every Sampler slot).
    std::function<void()> onRequestLoadSample;

private:
    void newOpenGLContextCreated() override;
    void renderOpenGL() override;
    void openGLContextClosing() override;

    enum class DragMode { None, Move, Knead };

    struct Mass { juce::Vector3D<float> pos, vel; };

    struct Lump {
        std::vector<Mass>                  masses;
        std::vector<std::pair<int, int>>   springs;
        std::vector<float>                 restLengths;
        juce::Vector3D<float>              offset;        // scene position
        int   moduleKind = 0;   // 0=slot, 1=modulator, 2=fx
        int   moduleId   = 0;   // Phase 3-3c: stable Engine id (survives erase)
        // Phase 3-fix: voice subtype when moduleKind==0 (0=Fm, 1=Am, 2=Sampler).
        // Identifies Sampler lumps for the double-click reload gesture.
        int   voiceSub   = 0;
        // Phase 3-5a: per-lump smoothed reactive state (scale/twist). Driven
        // from the module's Engine level each render frame.
        float pulse_ = 0.0f;
        float twist_ = 0.0f;   // Phase 3-5a: UNUSED (twist disabled per UX); kept for future subtype-specific motion (3-5c)
    };

    void initLumpAsIco(Lump& lump);
    void physicsStep(Lump& lump, float dt, int lumpIndex);
    int  pickLump(juce::Point<float> screenPos) const;
    // Phase 3-4a: lump centre transformed by the renderer's rotation*scale
    // (shared by pickLump and the core/ring split). Pure of side effects.
    guraph::sculpt::Vec3 lumpCentreWorld(int lumpIndex) const;
    juce::Point<float>   lumpCentreOnScreen(int lumpIndex) const;
    const Lump* findLumpByModuleId(int id) const;
    // Phase 3-4a: sever (and notify onUnweld for) any weld involving this
    // module id — called before erasing a lump so routes don't dangle.
    void severWeldsForModule(int moduleId);

    GuRaphAudioProcessor& processor_;
    juce::OpenGLContext   openGLContext_;
    float cameraYaw_   = 0.3f;
    float cameraPitch_ = -0.2f;
    juce::Point<float>  lastMouse_;

    std::unique_ptr<juce::OpenGLShaderProgram> shader_;
    GLuint vbo_ = 0, ibo_ = 0, weldVbo_ = 0;   // weldVbo_: Phase 3-4a weld lines
    GLint  locMVP_ = 0, locColor_ = 0, locPos_ = 0;

    std::vector<Lump> lumps_;
    int      draggedLump_    = -1;
    DragMode dragMode_       = DragMode::None;   // Phase 3-4a: move vs knead
    bool     removeOnRelease_ = false;
    // Phase 3-4a: welded (modId, slotId) pairs. Id-keyed so it survives removes.
    std::set<std::pair<int, int>> welded_;

    std::atomic<float> dragFx_{0.0f};
    std::atomic<float> dragFy_{0.0f};

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(SculptView)
};
