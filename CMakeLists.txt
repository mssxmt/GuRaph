cmake_minimum_required(VERSION 3.22)
project(GURAPH VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(APPLE)
    set(CMAKE_OSX_ARCHITECTURES "arm64" CACHE STRING "" FORCE)
    set(CMAKE_OSX_DEPLOYMENT_TARGET "14.0" CACHE STRING "" FORCE)
endif()

include(FetchContent)
FetchContent_Declare(JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG        8.0.13
    GIT_SHALLOW    TRUE)
FetchContent_MakeAvailable(JUCE)

juce_add_plugin(GURAPH
    PRODUCT_NAME              "GuRaph"
    COMPANY_NAME              "GuRoveAudio"
    BUNDLE_ID                 "com.groveaudio.guraph"
    PLUGIN_MANUFACTURER_CODE  Grve
    PLUGIN_CODE               Grp1
    FORMATS                   Standalone VST3
    IS_SYNTH                  TRUE
    NEEDS_MIDI_INPUT          TRUE
)

target_sources(GURAPH PRIVATE
    Source/PluginProcessor.cpp
    Source/PluginEditor.cpp
    Source/ui/CanvasView.cpp
    Source/ui/SculptView.cpp
    Source/ui/PaletteView.cpp
)
target_include_directories(GURAPH PRIVATE Source)
target_compile_definitions(GURAPH PUBLIC
    JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0)
target_link_libraries(GURAPH PRIVATE
    juce::juce_audio_utils juce::juce_dsp juce::juce_opengl
    PUBLIC juce::juce_recommended_config_flags juce::juce_recommended_warning_flags)

enable_testing()
add_subdirectory(Source/core/tests)
