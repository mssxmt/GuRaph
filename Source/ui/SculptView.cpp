#include "SculptView.h"
#include "../PluginProcessor.h"
#include <cmath>
#include <vector>

// Phase 3-3b-1: multiple clay lumps. Each Lump is an independent mass-spring
// icosahedron at a 3D offset. Only the dragged lump receives the drag force;
// the others settle. Initial state: one lump (Slot 0, FM) matching Phase 3-2.
// Palette DnD (3-3b-2) will push more lumps.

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

void SculptView::mouseDown(const juce::MouseEvent& e)
{
    lastMouse_ = e.position;
    // Phase 3-3b-1: knead the nearest lump. For now, with one lump, that's
    // index 0; multi-lump picking (ray-cast) arrives in 3-3b-2.
    if (! lumps_.empty()) draggedLump_ = 0;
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
    else
    {
        dragFx_.store(delta.x * 5.0f, std::memory_order_relaxed);
        dragFy_.store(-delta.y * 5.0f, std::memory_order_relaxed);
        const float idx = std::clamp(e.position.x / static_cast<float>(std::max(1, getWidth())), 0.0f, 1.0f);
        processor_.fmIndexValue.store(idx, std::memory_order_relaxed);
    }
    lastMouse_ = e.position;
}

void SculptView::mouseUp(const juce::MouseEvent&)
{
    draggedLump_ = -1;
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
        glUniform3f(locColor_, 1.0f, 1.0f, 1.0f);

        glEnableVertexAttribArray(locPos_);
        glVertexAttribPointer(locPos_, 3, GL_FLOAT, GL_FALSE, 0, nullptr);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
        glDrawElements(GL_LINES, static_cast<GLsizei>(kIcoEdges.size()),
                       GL_UNSIGNED_INT, nullptr);
        glDisableVertexAttribArray(locPos_);
    }
}
