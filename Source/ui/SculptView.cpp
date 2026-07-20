#include "SculptView.h"
#include "../PluginProcessor.h"
#include <cmath>
#include <vector>

// Phase 3-2: mass-spring soft body. The FM lump's icosahedron vertices are
// masses connected by springs along the edges. A left-drag applies a force
// to every mass (kneading the whole lump), the mesh deforms and springs
// back when released. The horizontal drag amount maps to FM index, so
// kneading actually changes the timbre. Right-drag keeps the Phase 3-1 orbit.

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

void SculptView::mouseDown(const juce::MouseEvent& e) { lastMouse_ = e.position; }

void SculptView::mouseDrag(const juce::MouseEvent& e)
{
    const auto delta = e.position - lastMouse_;
    if (e.mods.isRightButtonDown())
    {
        // Right-drag: orbit the camera (Phase 3-1 behaviour).
        cameraYaw_   += delta.x * 0.01f;
        cameraPitch_ += delta.y * 0.01f;
        cameraPitch_ = std::clamp(cameraPitch_, -1.4f, 1.4f);
    }
    else
    {
        // Left-drag: knead. Apply a 3D force in the drag direction and map
        // the absolute horizontal drag to FM index so the timbre tracks the
        // gesture. Screen x -> world x, screen y -> world -y (math up).
        dragFx_.store(delta.x * 5.0f, std::memory_order_relaxed);
        dragFy_.store(-delta.y * 5.0f, std::memory_order_relaxed);
        const float idx = std::clamp(e.position.x / static_cast<float>(std::max(1, getWidth())), 0.0f, 1.0f);
        processor_.fmIndexValue.store(idx, std::memory_order_relaxed);
    }
    lastMouse_ = e.position;
}

void SculptView::mouseUp(const juce::MouseEvent&)
{
    dragFx_.store(0.0f, std::memory_order_relaxed);
    dragFy_.store(0.0f, std::memory_order_relaxed);
}

void SculptView::physicsStep(float dt)
{
    // Spring forces along each edge (Hooke, toward rest length).
    for (size_t i = 0; i < springs_.size(); ++i)
    {
        const auto [a, b] = springs_[i];
        const auto d = masses_[b].pos - masses_[a].pos;
        const float len = d.length();
        if (len < 1e-5f) continue;
        const auto dir = d / len;
        const float force = (len - restLengths_[i]) * 25.0f;  // stiffness
        masses_[a].vel += dir * (force * dt);
        masses_[b].vel -= dir * (force * dt);
    }
    // Drag is scaled per-vertex by its x position: a uniform force on every
    // vertex would just rigidly translate the lump (springs keep relative
    // positions, no shape change). Scaling by pos.x shears it so the gesture
    // actually deforms the lump. Reads atomics written by the message thread.
    const juce::Vector3D<float> dragForce{ dragFx_.load(std::memory_order_relaxed),
                                           dragFy_.load(std::memory_order_relaxed),
                                           0.0f };
    for (auto& m : masses_)
    {
        // Bipolar factor: +x verts get +force, -x verts get -force. The net
        // translation cancels out (no rigid drift off-screen), leaving a pure
        // shear so the lump deforms in place.
        const float factor = m.pos.x;
        m.vel += dragForce * (factor * dt);
        m.vel *= 0.90f;       // damping (energy bleeds out)
        m.pos += m.vel * dt;
    }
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

    // Phase 3-2: build the soft body (masses at ico verts, springs on edges).
    masses_.clear();
    masses_.reserve(12);
    for (int i = 0; i < 12; ++i)
        masses_.push_back({ juce::Vector3D<float>(kIcoVerts[i * 3],
                                                  kIcoVerts[i * 3 + 1],
                                                  kIcoVerts[i * 3 + 2]),
                            {} });
    springs_.clear();
    restLengths_.clear();
    for (size_t i = 0; i < kIcoEdges.size(); i += 2)
    {
        const int a = static_cast<int>(kIcoEdges[i]);
        const int b = static_cast<int>(kIcoEdges[i + 1]);
        springs_.push_back({ a, b });
        const auto d = masses_[b].pos - masses_[a].pos;
        restLengths_.push_back(d.length());
    }

    glGenBuffers(1, &vbo_);
    glBindBuffer(GL_ARRAY_BUFFER, vbo_);
    glBufferData(GL_ARRAY_BUFFER, 12 * 3 * static_cast<GLsizeiptr>(sizeof(float)),
                 nullptr, GL_DYNAMIC_DRAW);

    glGenBuffers(1, &ibo_);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER,
                 static_cast<GLsizeiptr>(kIcoEdges.size() * sizeof(GLuint)),
                 kIcoEdges.data(), GL_STATIC_DRAW);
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

    // Phase 3-2: advance the soft body before drawing.
    physicsStep(0.016f);

    const int w = getWidth(), h = getHeight();
    glViewport(0, 0, w, h);
    glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

    if (!shader_) return;

    // Upload the deformed vertex positions.
    float verts[12 * 3];
    for (int i = 0; i < 12; ++i)
    {
        verts[i * 3]     = masses_[i].pos.x;
        verts[i * 3 + 1] = masses_[i].pos.y;
        verts[i * 3 + 2] = masses_[i].pos.z;
    }
    glBindBuffer(GL_ARRAY_BUFFER, vbo_);
    glBufferSubData(GL_ARRAY_BUFFER, 0, sizeof(verts), verts);

    const float aspect = (h > 0) ? static_cast<float>(w) / static_cast<float>(h) : 1.0f;
    const float fov = 0.7f, nearP = 0.1f, farP = 100.0f;
    const float t = nearP * std::tan(fov * 0.5f);
    const float r = t * aspect;
    const auto proj = juce::Matrix3D<float>::fromFrustum(-r, r, -t, t, nearP, farP);
    auto view = juce::Matrix3D<float>();
    view.mat[14] = -6.0f;   // camera further back so the lump stays on-screen
    const float s = 1.0f * (1.0f + 0.5f * pulse_);
    auto scale = juce::Matrix3D<float>();
    scale.mat[0]  = s;
    scale.mat[5]  = s;
    scale.mat[10] = s;
    const auto rot = juce::Matrix3D<float>::rotation(
                         juce::Vector3D<float>(cameraPitch_, cameraYaw_, 0.0f));
    const auto mvp = proj * view * rot * scale;

    shader_->use();
    glUniformMatrix4fv(locMVP_, 1, GL_FALSE, mvp.mat);
    glUniform3f(locColor_, 1.0f, 1.0f, 1.0f);

    glEnableVertexAttribArray(locPos_);
    glVertexAttribPointer(locPos_, 3, GL_FLOAT, GL_FALSE, 0, nullptr);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
    glDrawElements(GL_LINES, static_cast<GLsizei>(kIcoEdges.size()),
                   GL_UNSIGNED_INT, nullptr);
    glDisableVertexAttribArray(locPos_);
}
