cmake_minimum_required(VERSION 3.22)
include(FetchContent)
FetchContent_Declare(Catch2
    GIT_REPOSITORY https://github.com/catchorg/Catch2.git
    GIT_TAG        v3.7.1
    GIT_SHALLOW    TRUE)
FetchContent_MakeAvailable(Catch2)

add_executable(guraph_tests
    RngTests.cpp
    TransportTests.cpp
    DejavuTests.cpp
    ../../seq/tests/RhythmSeqTests.cpp
    ../../dsp/tests/AdEnvelopeTests.cpp
    ../../dsp/tests/FmVoiceTests.cpp
    ../../dsp/tests/FxTests.cpp
    ../../dsp/tests/AmVoiceTests.cpp
    ../../dsp/tests/SamplerVoiceTests.cpp
    ../../dsp/tests/ModulatorTests.cpp
    ../../engine/tests/EngineTests.cpp
    ../../ui/tests/CanvasGeometryTests.cpp
    ../../ui/tests/SculptGeometryTests.cpp
)
target_include_directories(guraph_tests PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../../..)
target_link_libraries(guraph_tests PRIVATE Catch2::Catch2WithMain)
add_test(NAME guraph_tests COMMAND guraph_tests)
