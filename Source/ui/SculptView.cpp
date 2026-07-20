#include "SculptView.h"
#include "../PluginProcessor.h"
#include <cmath>
#include <vector>

// Phase 3-1: icosahedron wireframe as the FM lump, drawn with a minimal
// GLSL shader + VBO/IBO. Camera orbit (yaw/pitch) + RMS-driven scale pulse.
// JUCE 8 OpenGL: getUniformIDFromName for uniforms, glGetAttribLocation for
// attributes, raw GL types (GLuint/GLint) live in the global namespace here.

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

SculptView::~SculptView()
{
    openGLContext_.detach();
}

void SculptView::paint(juce::Graphics&) {}
void SculptView::resized() {}

void SculptView::mouseDown(const juce::MouseEvent& e) { lastMouse_ = e.position; }

void SculptView::mouseDrag(const juce::MouseEvent& e)
{
    const auto delta = e.position - lastMouse_;
    cameraYaw_   += delta.x * 0.01f;
    cameraPitch_ += delta.y * 0.01f;
    cameraPitch_ = std::clamp(cameraPitch_, -1.4f, 1.4f);
    lastMouse_ = e.position;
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
    glBufferData(GL_ARRAY_BUFFER,
                 static_cast<GLsizeiptr>(kIcoVerts.size() * sizeof(float)),
                 kIcoVerts.data(), GL_STATIC_DRAW);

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

    const int w = getWidth(), h = getHeight();
    glViewport(0, 0, w, h);
    glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

    if (!shader_) return;

    const float aspect = (h > 0) ? static_cast<float>(w) / static_cast<float>(h) : 1.0f;
    // Perspective via frustum (JUCE 8 Matrix3D has fromFrustum, not fromPerspective).
    const float fov = 0.7f, nearP = 0.1f, farP = 100.0f;
    const float t = nearP * std::tan(fov * 0.5f);
    const float r = t * aspect;
    const auto proj = juce::Matrix3D<float>::fromFrustum(-r, r, -t, t, nearP, farP);
    // Translation: identity with z-offset (no Vector3D constructor here).
    auto view = juce::Matrix3D<float>();
    view.mat[14] = -4.0f;
    // Uniform scale: identity with the diagonal set (no scaling() helper).
    const float s = 1.5f * (1.0f + 0.5f * pulse_);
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

    glBindBuffer(GL_ARRAY_BUFFER, vbo_);
    glEnableVertexAttribArray(locPos_);
    glVertexAttribPointer(locPos_, 3, GL_FLOAT, GL_FALSE, 0, nullptr);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
    glDrawElements(GL_LINES, static_cast<GLsizei>(kIcoEdges.size()),
                   GL_UNSIGNED_INT, nullptr);
    glDisableVertexAttribArray(locPos_);
}
