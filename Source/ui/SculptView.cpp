#include "SculptView.h"
#include "SculptGeometry.h"
#include "../PluginProcessor.h"
#include <cmath>
#include <vector>

// Phase 3-3b-2b: palette DnD lands on this view. Lumps are picked by
// projecting each lump centre to screen (SculptGeometry::pickNearestLump);
// dragging a lump off-canvas marks it for removal on mouseUp. The FM-index
// gesture stays wired to Slot 0 for now — per-module param mapping arrives
// with the per-module gesture surface (Phase 3-4+).

namespace {

const std::vector<float> kIcoVerts = {
     0.000f,  1.000f,  0.851f,
     0.000f,  1.000f, -0.851f,
     0.000f, -1.000f,  0.851f,
     0.000f, -1.000f, -0.851f,
     1.000f,  0.851f,  0.000f,
     1.000f, -0.851f,  0.000f,
    -1.000f,  0.851f,  0.000f,
    -1.000f, -0.851f,  0.000f,
     0.851f,  0.000f,  1.000f,
    -0.851f,  0.000f,  1.000f,
     0.851f,  0.000f, -1.000f,
    -0.851f,  0.000f, -1.000f,
};

const std::vector<GLuint> kIcoEdges = {
    0,1, 0,4, 0,5, 0,8, 0,9,
    1,4, 1,5, 1,10, 1,11,
    2,3, 2,4, 2,5, 2,8, 2,9,
    3,4, 3,5, 3,10, 3,11,
    4,8, 4,10,
    5,8, 5,10,
    6,7, 6,8, 6,9, 6,10, 6,11,
    7,8, 7,9, 7,10, 7,11,
    8,9,
    10,11,
};

const char* const kVert = R"(
#version 150
in vec3 aPos;
uniform mat4 uMVP;
void main() {
    gl_Position = uMVP * vec4(aPos, 1.0);
}
)";

const char* const kFrag = R"(
#version 150
out vec4 frag;
uniform vec3 uColor;
void main() {
    frag = vec4(uColor, 1.0);
}
)";

} // namespace

SculptView::SculptView(GuRaphAudioProcessor& p) : processor_(p)
{
    setOpaque(true);
    openGLContext_.setOpenGLVersionRequired(juce::OpenGLContext::openGL3_2);
    openGLContext_.setRenderer(this);
    openGLContext_.setContinuousRepainting(true);
    openGLContext_.setComponentPaintingEnabled(false);
    openGLContext_.attachTo(*this);
}

SculptView::~SculptView() { openGLContext_.detach(); }

void SculptView::paint(juce::Graphics&) {}
void SculptView::resized() {}

void SculptView::initLumpAsIco(Lump& lump)
{
    lump.masses.clear();
    lump.masses.reserve(12);
    for (int i = 0; i < 12; ++i)
        lump.masses.push_back({ juce::Vector3D<float>(kIcoVerts[i * 3],
                                                      kIcoVerts[i * 3 + 1],
                                                      kIcoVerts[i * 3 + 2]),
                                {} });
    lump.springs.clear();
    lump.restLengths.clear();
    for (size_t i = 0; i < kIcoEdges.size(); i += 2)
    {
        const int a = static_cast<int>(kIcoEdges[i]);
        const int b = static_cast<int>(kIcoEdges[i + 1]);
        lump.springs.push_back({ a, b });
        const auto d = lump.masses[b].pos - lump.masses[a].pos;
        lump.restLengths.push_back(d.length());
    }
}

void SculptView::physicsStep(Lump& lump, float dt, int lumpIndex)
{
    // Spring forces along each edge (Hooke, toward rest length).
    for (size_t i = 0; i < lump.springs.size(); ++i)
    {
        const auto [a, b] = lump.springs[i];
        const auto d = lump.masses[b].pos - lump.masses[a].pos;
        const float len = d.length();
        if (len < 1e-5f) continue;
        const auto dir = d / len;
        const float force = (len - lump.restLengths[i]) * 25.0f;
        lump.masses[a].vel += dir * (force * dt);
        lump.masses[b].vel -= dir * (force * dt);
    }
    // Drag force (bipolar shear) applies only to the kneaded lump.
    juce::Vector3D<float> dragForce{ 0.0f, 0.0f, 0.0f };
    if (lumpIndex == draggedLump_)
        dragForce = { dragFx_.load(std::memory_order_relaxed),
                      dragFy_.load(std::memory_order_relaxed),
                      0.0f };
    for (auto& m : lump.masses)
    {
        const float factor = m.pos.x;   // bipolar: cancels rigid drift
        m.vel += dragForce * (factor * dt);
        m.vel *= 0.90f;
        m.pos += m.vel * dt;
    }
}

int SculptView::pickLump(juce::Point<float> screenPos) const
{
    if (lumps_.empty()) return -1;
    // Fold the renderer's rotation*scale into the lump centres before
    // projecting. worldToScreen itself is rotation-free (pure, JUCE-free);
    // applying orbit+scale here keeps the projected centres aligned with
    // where the lumps actually render, so picking tracks the camera instead
    // of drifting as the user orbits. (mat is column-major, so tx uses the
    // first row of each column: m[0], m[4], m[8].)
    const auto rot = juce::Matrix3D<float>::rotation(
        juce::Vector3D<float>(cameraPitch_, cameraYaw_, 0.0f));
    const auto& m = rot.mat;
    const float s = 1.0f * (1.0f + 0.5f * pulse_);
    std::vector<guraph::sculpt::Vec3> centres;
    centres.reserve(lumps_.size());
    for (const auto& l : lumps_) {
        const float x = l.offset.x, y = l.offset.y, z = l.offset.z;
        centres.push_back({
            s * (m[0]*x + m[4]*y + m[8]*z),
            s * (m[1]*x + m[5]*y + m[9]*z),
            0.0f
        });
    }
    // Generous threshold: a lump renders ~1.0 world unit across, so its
    // screen footprint is large; we want "comfortably grab the nearest
    // lump", not pixel-accurate aim.
    return guraph::sculpt::pickNearestLump(
        centres,
        { screenPos.x, screenPos.y },
        getWidth(), getHeight(),
        120.0f);
}

bool SculptView::isInterestedInDragSource(const SourceDetails&)
{
    return true;   // accept any drag originating from the palette
}

void SculptView::itemDropped(const SourceDetails& details)
{
    // PaletteView packs "kind:sub" into the drag description.
    const juce::String desc = details.description.toString();
    const int sep = desc.indexOfChar(':');
    if (sep < 0) return;
    const int kind = desc.substring(0, sep).getIntValue();
    const int sub  = desc.substring(sep + 1).getIntValue();
    // Drop point (component-local) -> world offset on the z=0 plane.
    // Approximate (ignores camera orbit); good enough for "place roughly
    // here".
    const auto wp = guraph::sculpt::screenToWorld(
        { static_cast<float>(details.localPosition.x),
          static_cast<float>(details.localPosition.y) },
        getWidth(), getHeight());
    if (onDropAddModule)
        onDropAddModule(kind, sub, juce::Vector3D<float>(wp.x, wp.y, wp.z));
}

void SculptView::mouseDown(const juce::MouseEvent& e)
{
    lastMouse_ = e.position;
    // Phase 3-3b-2b: pick the nearest lump by projecting each lump centre
    // to screen. -1 = empty space; a left-drag there does nothing.
    draggedLump_ = pickLump(e.position);
    removeOnRelease_ = false;
}

void SculptView::mouseDrag(const juce::MouseEvent& e)
{
    const auto delta = e.position - lastMouse_;
    if (e.mods.isRightButtonDown())
    {
        cameraYaw_   += delta.x * 0.01f;
        cameraPitch_ += delta.y * 0.01f;
        cameraPitch_ = std::clamp(cameraPitch_, -1.4f, 1.4f);
    }
    else if (draggedLump_ >= 0)
    {
        // Phase 3-3b-2b: dragging a lump outside the canvas marks it for
        // removal on release; otherwise the drag kneads it. The FM-index
        // gesture stays on Slot 0 — per-module param mapping is Phase 3-4+.
        removeOnRelease_ = ! getLocalBounds().contains(e.position.toInt());
        dragFx_.store(delta.x * 5.0f, std::memory_order_relaxed);
        dragFy_.store(-delta.y * 5.0f, std::memory_order_relaxed);
        if (draggedLump_ == 0)
        {
            const float idx = std::clamp(e.position.x / static_cast<float>(std::max(1, getWidth())), 0.0f, 1.0f);
            processor_.fmIndexValue.store(idx, std::memory_order_relaxed);
        }
    }
    lastMouse_ = e.position;
}

void SculptView::mouseUp(const juce::MouseEvent&)
{
    // Phase 3-3b-2b: tear off the lump if it was dragged off-canvas. Read
    // its Engine binding first, erase the lump, then ask the editor to
    // remove the Engine module.
    if (draggedLump_ >= 0 && removeOnRelease_)
    {
        const int kind = lumps_[draggedLump_].moduleKind;
        const int eidx = lumps_[draggedLump_].moduleIndex;
        removeLump(draggedLump_);
        if (onRemoveLump) onRemoveLump(kind, eidx);
    }
    draggedLump_    = -1;
    removeOnRelease_ = false;
    dragFx_.store(0.0f, std::memory_order_relaxed);
    dragFy_.store(0.0f, std::memory_order_relaxed);
}

void SculptView::addLump(int moduleKind, int moduleIndex, juce::Vector3D<float> offset)
{
    Lump lump;
    initLumpAsIco(lump);
    lump.offset      = offset;
    lump.moduleKind  = moduleKind;
    lump.moduleIndex = moduleIndex;
    lumps_.push_back(std::move(lump));
}

void SculptView::removeLump(int lumpIndex)
{
    if (lumpIndex >= 0 && lumpIndex < static_cast<int>(lumps_.size()))
        lumps_.erase(lumps_.begin() + lumpIndex);
}

void SculptView::newOpenGLContextCreated()
{
    using namespace juce::gl;
    shader_ = std::make_unique<juce::OpenGLShaderProgram>(openGLContext_);
    if (! (shader_->addVertexShader(kVert) && shader_->addFragmentShader(kFrag) && shader_->link()))
    {
        DBG("SculptView shader link failed: " << shader_->getLastError());
        shader_.reset();
        return;
    }
    locMVP_   = shader_->getUniformIDFromName("uMVP");
    locColor_ = shader_->getUniformIDFromName("uColor");
    locPos_   = glGetAttribLocation(shader_->getProgramID(), "aPos");

    glGenBuffers(1, &vbo_);
    glBindBuffer(GL_ARRAY_BUFFER, vbo_);
    glBufferData(GL_ARRAY_BUFFER, 12 * 3 * static_cast<GLsizeiptr>(sizeof(float)),
                 nullptr, GL_DYNAMIC_DRAW);

    glGenBuffers(1, &ibo_);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER,
                 static_cast<GLsizeiptr>(kIcoEdges.size() * sizeof(GLuint)),
                 kIcoEdges.data(), GL_STATIC_DRAW);

    // Phase 3-3b-1: seed one lump (Slot 0, FM) to match Phase 3-2.
    if (lumps_.empty())
    {
        Lump fm;
        initLumpAsIco(fm);
        fm.offset      = { 0.0f, 0.0f, 0.0f };
        fm.moduleKind  = 0;
        fm.moduleIndex = 0;
        lumps_.push_back(std::move(fm));
    }
}

void SculptView::openGLContextClosing()
{
    using namespace juce::gl;
    if (vbo_) { glDeleteBuffers(1, &vbo_); vbo_ = 0; }
    if (ibo_) { glDeleteBuffers(1, &ibo_); ibo_ = 0; }
    shader_.reset();
}

void SculptView::renderOpenGL()
{
    using namespace juce::gl;
    const float target = processor_.outputRms.load(std::memory_order_relaxed);
    pulse_ += (target - pulse_) * 0.2f;

    const int w = getWidth(), h = getHeight();
    glViewport(0, 0, w, h);
    glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

    if (!shader_ || lumps_.empty()) return;

    const float aspect = (h > 0) ? static_cast<float>(w) / static_cast<float>(h) : 1.0f;
    const float fov = 0.7f, nearP = 0.1f, farP = 100.0f;
    const float t = nearP * std::tan(fov * 0.5f);
    const float r = t * aspect;
    const auto proj = juce::Matrix3D<float>::fromFrustum(-r, r, -t, t, nearP, farP);
    auto baseView = juce::Matrix3D<float>();
    baseView.mat[14] = -6.0f;
    const float s = 1.0f * (1.0f + 0.5f * pulse_);
    auto scale = juce::Matrix3D<float>();
    scale.mat[0]  = s;
    scale.mat[5]  = s;
    scale.mat[10] = s;
    const auto rot = juce::Matrix3D<float>::rotation(
                         juce::Vector3D<float>(cameraPitch_, cameraYaw_, 0.0f));

    shader_->use();

    for (int li = 0; li < static_cast<int>(lumps_.size()); ++li)
    {
        auto& lump = lumps_[li];
        physicsStep(lump, 0.016f, li);

        // Upload this lump's deformed positions.
        float verts[12 * 3];
        for (int i = 0; i < 12; ++i)
        {
            verts[i * 3]     = lump.masses[i].pos.x;
            verts[i * 3 + 1] = lump.masses[i].pos.y;
            verts[i * 3 + 2] = lump.masses[i].pos.z;
        }
        glBindBuffer(GL_ARRAY_BUFFER, vbo_);
        glBufferSubData(GL_ARRAY_BUFFER, 0, sizeof(verts), verts);

        // Per-lump translation by its scene offset.
        auto modelTrans = juce::Matrix3D<float>();
        modelTrans.mat[12] = lump.offset.x;
        modelTrans.mat[13] = lump.offset.y;
        modelTrans.mat[14] = lump.offset.z + 0.0f;   // offset adds to base view
        const auto mvp = proj * baseView * rot * scale * modelTrans;

        glUniformMatrix4fv(locMVP_, 1, GL_FALSE, mvp.mat);
        // Phase 3-3b-2b: tint the lump being torn off red as feedback.
        if (li == draggedLump_ && removeOnRelease_)
            glUniform3f(locColor_, 1.0f, 0.3f, 0.3f);
        else
            glUniform3f(locColor_, 1.0f, 1.0f, 1.0f);

        glEnableVertexAttribArray(locPos_);
        glVertexAttribPointer(locPos_, 3, GL_FLOAT, GL_FALSE, 0, nullptr);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
        glDrawElements(GL_LINES, static_cast<GLsizei>(kIcoEdges.size()),
                       GL_UNSIGNED_INT, nullptr);
        glDisableVertexAttribArray(locPos_);
    }
}
