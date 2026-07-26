#include "SculptView.h"
#include "SculptGeometry.h"
#include "../PluginProcessor.h"
#include <algorithm>
#include <cmath>
#include <vector>

// Phase 3-4a: clay-welding. Drag a lump's core to move it; drag its ring to
// knead it. A Modulator lump dragged near a Slot lump welds (green line +
// Engine ModRoute, Mod -> Slot FM index); dragged apart, unwelds. Hysteresis
// on the weld/unweld distance prevents chatter.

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

// Phase 3-4a: weld/unweld thresholds in world units, with hysteresis.
constexpr float kWeldDist   = 1.2f;    // closer than this -> weld
constexpr float kUnweldDist = 2.0f;    // farther than this -> unweld
// Core (move) vs ring (knead) split, in approximate screen pixels.
constexpr float kLumpScreenR = 60.0f;
constexpr float kCoreRatio   = 0.6f;  // core (move) vs ring (knead) — generous so the move handle is easy to grab
// Weld-line vertex buffer cap (pairs of endpoints).
constexpr int kWeldVboVerts = 256;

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
    if (lumpIndex == draggedLump_ && dragMode_ == DragMode::Knead)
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

guraph::sculpt::Vec3 SculptView::lumpCentreWorld(int lumpIndex) const
{
    // Match the renderer's rotation*scale so the centre tracks the lump on
    // screen as the camera orbits/pulses. (mat is column-major.)
    const auto rot = juce::Matrix3D<float>::rotation(
        juce::Vector3D<float>(cameraPitch_, cameraYaw_, 0.0f));
    const auto& m = rot.mat;
    const float s = guraph::sculpt::lumpScale(lumps_[lumpIndex].pulse_);   // Phase 3-5a: per-lump
    const auto& off = lumps_[lumpIndex].offset;
    return { s * (m[0]*off.x + m[4]*off.y + m[8]*off.z),
             s * (m[1]*off.x + m[5]*off.y + m[9]*off.z),
             0.0f };
}

juce::Point<float> SculptView::lumpCentreOnScreen(int lumpIndex) const
{
    const auto sp = guraph::sculpt::worldToScreen(
        lumpCentreWorld(lumpIndex), getWidth(), getHeight());
    return { sp.x, sp.y };
}

const SculptView::Lump* SculptView::findLumpByModuleId(int id) const
{
    for (const auto& l : lumps_)
        if (l.moduleId == id) return &l;
    return nullptr;
}

void SculptView::severWeldsForModule(int moduleId)
{
    // Collect pairs touching this module, then erase + notify. Deferred via
    // callAsync so Engine mutation runs on the message thread.
    std::vector<std::pair<int, int>> toErase;
    for (const auto& kv : welded_)
        if (kv.first == moduleId || kv.second == moduleId)
            toErase.push_back(kv);
    for (const auto& kv : toErase) {
        welded_.erase(kv);
        const int modId = kv.first, slotId = kv.second;
        juce::MessageManager::callAsync([this, modId, slotId] {
            if (onUnweld) onUnweld(modId, slotId);
        });
    }
}

int SculptView::pickLump(juce::Point<float> screenPos) const
{
    if (lumps_.empty()) return -1;
    std::vector<guraph::sculpt::Vec3> centres;
    centres.reserve(lumps_.size());
    for (int i = 0; i < static_cast<int>(lumps_.size()); ++i)
        centres.push_back(lumpCentreWorld(i));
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
    const juce::String desc = details.description.toString();
    const int sep = desc.indexOfChar(':');
    if (sep < 0) return;
    const int kind = desc.substring(0, sep).getIntValue();
    const int sub  = desc.substring(sep + 1).getIntValue();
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
    draggedLump_ = pickLump(e.position);
    removeOnRelease_ = false;
    dragMode_ = DragMode::None;
    if (draggedLump_ >= 0)
    {
        // Phase 3-4a: core (move) vs ring (knead) by distance from the
        // lump's projected centre.
        const float dist = lumpCentreOnScreen(draggedLump_).getDistanceFrom(e.position);
        dragMode_ = (dist < kLumpScreenR * kCoreRatio) ? DragMode::Move : DragMode::Knead;
    }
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
        removeOnRelease_ = ! getLocalBounds().contains(e.position.toInt());
        if (dragMode_ == DragMode::Move)
        {
            // Phase 3-4a: move the lump's offset by the world-space drag
            // delta. Approximate (ignores camera rotation); the weld
            // detector reads offset, so a moved lump welds/unwelds correctly.
            const auto w0 = guraph::sculpt::screenToWorld(
                { lastMouse_.x, lastMouse_.y }, getWidth(), getHeight());
            const auto w1 = guraph::sculpt::screenToWorld(
                { e.position.x, e.position.y }, getWidth(), getHeight());
            lumps_[draggedLump_].offset.x += w1.x - w0.x;
            lumps_[draggedLump_].offset.y += w1.y - w0.y;
        }
        else  // Knead
        {
            dragFx_.store(delta.x * 5.0f, std::memory_order_relaxed);
            dragFy_.store(-delta.y * 5.0f, std::memory_order_relaxed);
            if (draggedLump_ == 0)
            {
                const float idx = std::clamp(e.position.x / static_cast<float>(std::max(1, getWidth())), 0.0f, 1.0f);
                processor_.fmIndexValue.store(idx, std::memory_order_relaxed);
            }
        }
    }
    lastMouse_ = e.position;
}

void SculptView::mouseUp(const juce::MouseEvent&)
{
    if (draggedLump_ >= 0 && removeOnRelease_)
    {
        const int kind = lumps_[draggedLump_].moduleKind;
        const int mid  = lumps_[draggedLump_].moduleId;
        // Sever any welds involving this lump before erasing it.
        severWeldsForModule(mid);
        removeLump(draggedLump_);
        if (onRemoveLump) onRemoveLump(kind, mid);
    }
    draggedLump_     = -1;
    dragMode_        = DragMode::None;
    removeOnRelease_ = false;
    dragFx_.store(0.0f, std::memory_order_relaxed);
    dragFy_.store(0.0f, std::memory_order_relaxed);
}

void SculptView::mouseDoubleClick(const juce::MouseEvent& e)
{
    // Phase 3-fix: double-click a Sampler lump to (re)load its sample via a
    // FileChooser. Only Slot lumps whose voice is Sampler qualify, so the
    // gesture stays a Sampler-only affordance (FM/AM/FX lumps ignore it).
    const int li = pickLump(e.position);
    if (li < 0) return;
    const Lump& l = lumps_[li];
    if (l.moduleKind == 0 && l.voiceSub == 2 && onRequestLoadSample)
        onRequestLoadSample();
}

void SculptView::addLump(int moduleKind, int moduleId, int voiceSub, juce::Vector3D<float> offset)
{
    Lump lump;
    initLumpAsIco(lump);
    lump.offset     = offset;
    lump.moduleKind = moduleKind;
    lump.moduleId   = moduleId;
    lump.voiceSub   = voiceSub;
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

    // Phase 3-4a: weld-line vertex buffer (line endpoints, world-space).
    glGenBuffers(1, &weldVbo_);
    glBindBuffer(GL_ARRAY_BUFFER, weldVbo_);
    glBufferData(GL_ARRAY_BUFFER,
                 kWeldVboVerts * 3 * static_cast<GLsizeiptr>(sizeof(float)),
                 nullptr, GL_DYNAMIC_DRAW);

    // Seed one lump (Slot 0, FM) to match Phase 3-2.
    if (lumps_.empty())
    {
        Lump fm;
        initLumpAsIco(fm);
        fm.offset     = { 0.0f, 0.0f, 0.0f };
        fm.moduleKind = 0;
        fm.moduleId   = 0;
        lumps_.push_back(std::move(fm));
    }
}

void SculptView::openGLContextClosing()
{
    using namespace juce::gl;
    if (vbo_)     { glDeleteBuffers(1, &vbo_);     vbo_     = 0; }
    if (ibo_)     { glDeleteBuffers(1, &ibo_);     ibo_     = 0; }
    if (weldVbo_) { glDeleteBuffers(1, &weldVbo_); weldVbo_ = 0; }
    shader_.reset();
}

void SculptView::renderOpenGL()
{
    using namespace juce::gl;
    const int w = getWidth(), h = getHeight();
    glViewport(0, 0, w, h);
    glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

    if (!shader_ || lumps_.empty()) return;

    const float aspect = (h > 0) ? static_cast<float>(w) / static_cast<float>(h) : 1.0f;
    const float fov = guraph::sculpt::kFov, nearP = 0.1f, farP = 100.0f;
    const float t = nearP * std::tan(fov * 0.5f);
    const float r = t * aspect;
    const auto proj = juce::Matrix3D<float>::fromFrustum(-r, r, -t, t, nearP, farP);
    auto baseView = juce::Matrix3D<float>();
    baseView.mat[14] = -guraph::sculpt::kViewDist;
    const auto camRot = juce::Matrix3D<float>::rotation(
                            juce::Vector3D<float>(cameraPitch_, cameraYaw_, 0.0f));

    shader_->use();

    for (int li = 0; li < static_cast<int>(lumps_.size()); ++li)
    {
        auto& lump = lumps_[li];
        physicsStep(lump, 0.016f, li);

        // Phase 3-5a: read this module's level and smooth into pulse_/twist_.
        // Slot -> pulse (scale), Modulator -> twist (z rotation). FX handled
        // in Task 6 (colour + brightness); here it just pulses like a slot.
        float target = 0.0f;
        if      (lump.moduleKind == 0) target = processor_.slotLevel(lump.moduleId);
        else if (lump.moduleKind == 2) target = processor_.fxLevel(lump.moduleId);
        // Modulator (kind==1) target stays 0: no pulse-scale (spec §4). Twist
        // was disabled per UX feedback (motion too busy); the LFO/ENV/S&H
        // movement now reads as a subtle hue shift only (see colour below).
        // twist_ stays at its default 0 -> identity rotation.
        lump.pulse_ += (std::min(1.0f, target) - lump.pulse_) * 0.2f;

        float verts[12 * 3];
        for (int i = 0; i < 12; ++i)
        {
            verts[i * 3]     = lump.masses[i].pos.x;
            verts[i * 3 + 1] = lump.masses[i].pos.y;
            verts[i * 3 + 2] = lump.masses[i].pos.z;
        }
        glBindBuffer(GL_ARRAY_BUFFER, vbo_);
        glBufferSubData(GL_ARRAY_BUFFER, 0, sizeof(verts), verts);

        // Phase 3-5a: per-lump scale (pulse) + z rotation (twist).
        const float s = guraph::sculpt::lumpScale(lump.pulse_);
        auto scale = juce::Matrix3D<float>();
        scale.mat[0] = s; scale.mat[5] = s; scale.mat[10] = s;
        // Phase 3-5a: twist disabled per UX (motion too busy) — twist_ stays
        // 0 so this is identity. Kept for future subtype-specific motion.
        const auto twist = juce::Matrix3D<float>::rotation(
                               juce::Vector3D<float>(0.0f, 0.0f, lump.twist_));

        auto modelTrans = juce::Matrix3D<float>();
        modelTrans.mat[12] = lump.offset.x;
        modelTrans.mat[13] = lump.offset.y;
        modelTrans.mat[14] = lump.offset.z + 0.0f;
        const auto mvp = proj * baseView * camRot * scale * twist * modelTrans;

        glUniformMatrix4fv(locMVP_, 1, GL_FALSE, mvp.mat);
        if (li == draggedLump_ && removeOnRelease_) {
            glUniform3f(locColor_, 1.0f, 0.3f, 0.3f);   // tearing off
        } else {
            // Phase 3-5a: per-module colour. FX = base colour modulated by
            // brightness pulse; Modulator = hue shifts with its level;
            // Slot = neutral white.
            guraph::sculpt::Vec3 col{ 1.0f, 1.0f, 1.0f };
            if (lump.moduleKind == 2) {   // FX
                const auto t = processor_.fxType(lump.moduleId);
                const int idx = static_cast<int>(t) - 1;   // Bitcrush=1..Stutter=5 -> 0..4
                col = guraph::sculpt::fxBaseColor(idx);
                const float b = 0.5f + 0.5f * lump.pulse_;   // brightness pulse
                col.x *= b; col.y *= b; col.z *= b;
            } else if (lump.moduleKind == 1) {   // Modulator
                const float lvl = processor_.modLevel(lump.moduleId);
                // Hue from level — very narrow band (±0.05) around neutral so
                // the shift reads as a faint tint, not a colour sweep.
                const float hue = 0.5f + (lvl - 0.5f) * 0.1f;
                col = guraph::sculpt::hsvToRgb(hue, 0.4f, 1.0f);
            }
            glUniform3f(locColor_, col.x, col.y, col.z);
        }

        glEnableVertexAttribArray(locPos_);
        glVertexAttribPointer(locPos_, 3, GL_FLOAT, GL_FALSE, 0, nullptr);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
        glDrawElements(GL_LINES, static_cast<GLsizei>(kIcoEdges.size()),
                       GL_UNSIGNED_INT, nullptr);
        glDisableVertexAttribArray(locPos_);

        // Phase 3-4a: core marker (yellow dot at lump centre).
        const float origin[3] = { 0.0f, 0.0f, 0.0f };
        glBindBuffer(GL_ARRAY_BUFFER, vbo_);
        glBufferSubData(GL_ARRAY_BUFFER, 0, sizeof(origin), origin);
        auto coreTrans = juce::Matrix3D<float>();
        coreTrans.mat[12] = lump.offset.x;
        coreTrans.mat[13] = lump.offset.y;
        coreTrans.mat[14] = lump.offset.z;
        const auto coreMvp = proj * baseView * camRot * coreTrans;
        glUniformMatrix4fv(locMVP_, 1, GL_FALSE, coreMvp.mat);
        glUniform3f(locColor_, 1.0f, 1.0f, 0.0f);
        glEnableVertexAttribArray(locPos_);
        glVertexAttribPointer(locPos_, 3, GL_FLOAT, GL_FALSE, 0, nullptr);
        glPointSize(10.0f);
        glDrawArrays(GL_POINTS, 0, 1);
        glDisableVertexAttribArray(locPos_);
    }

    // Phase 3-4a: weld detection between Modulator and Slot lumps.
    // Hysteresis (kWeldDist < kUnweldDist) prevents chatter at the boundary.
    for (int i = 0; i < static_cast<int>(lumps_.size()); ++i)
    {
        if (lumps_[i].moduleKind != 1) continue;   // Modulator
        const int modId = lumps_[i].moduleId;
        for (int j = 0; j < static_cast<int>(lumps_.size()); ++j)
        {
            if (lumps_[j].moduleKind != 0) continue;   // Slot
            const int slotId = lumps_[j].moduleId;
            const auto d = lumps_[i].offset - lumps_[j].offset;
            const float dist = std::sqrt(d.x*d.x + d.y*d.y + d.z*d.z);
            const auto key = std::make_pair(modId, slotId);
            const bool was = welded_.count(key) > 0;
            if (!was && dist < kWeldDist)
            {
                welded_.insert(key);
                juce::MessageManager::callAsync([this, modId, slotId] {
                    if (onWeld) onWeld(modId, slotId);
                });
            }
            else if (was && dist > kUnweldDist)
            {
                welded_.erase(key);
                juce::MessageManager::callAsync([this, modId, slotId] {
                    if (onUnweld) onUnweld(modId, slotId);
                });
            }
        }
    }

    // Draw weld lines (green) between welded lump pairs. Verts are world-
    // space lump offsets, so modelTrans is identity here.
    std::vector<float> weldVerts;
    for (const auto& [modId, slotId] : welded_)
    {
        const auto* modLump  = findLumpByModuleId(modId);
        const auto* slotLump = findLumpByModuleId(slotId);
        if (modLump == nullptr || slotLump == nullptr) continue;
        weldVerts.push_back(modLump->offset.x);
        weldVerts.push_back(modLump->offset.y);
        weldVerts.push_back(modLump->offset.z);
        weldVerts.push_back(slotLump->offset.x);
        weldVerts.push_back(slotLump->offset.y);
        weldVerts.push_back(slotLump->offset.z);
    }
    if (!weldVerts.empty())
    {
        const auto ident = juce::Matrix3D<float>();
        const auto mvp = proj * baseView * camRot * ident;
        glUniformMatrix4fv(locMVP_, 1, GL_FALSE, mvp.mat);
        glUniform3f(locColor_, 0.3f, 1.0f, 0.3f);   // green = welded

        const int n = static_cast<int>(std::min(weldVerts.size(),
                                                static_cast<size_t>(kWeldVboVerts * 3)));
        glBindBuffer(GL_ARRAY_BUFFER, weldVbo_);
        glBufferSubData(GL_ARRAY_BUFFER, 0, n * sizeof(float), weldVerts.data());
        glEnableVertexAttribArray(locPos_);
        glVertexAttribPointer(locPos_, 3, GL_FLOAT, GL_FALSE, 0, nullptr);
        glDrawArrays(GL_LINES, 0, n / 3);
        glDisableVertexAttribArray(locPos_);
    }
}
