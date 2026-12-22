#pragma once

#include <algorithm>
#include <cstddef>
#include <vector>

class DownmixAndOverlapHelper {
  public:
    bool initialize(std::size_t windowSize, std::size_t stepSize) {
        m_buffer.assign(windowSize, 0.0);
        m_windowSize = windowSize;
        m_stepSize = stepSize;
        // First frame centered into the window for stable onset detection.
        m_bufferWritePosition = windowSize / 2;
        return m_windowSize > 0 && m_stepSize > 0 && m_stepSize <= m_windowSize;
    }

    // The callback is synchronous. Keep its concrete type to avoid importing
    // std::bad_function_call from newer macOS libc++ builds.
    template <typename OnWindow>
    bool processStereoSamples(const float* pInput, std::size_t numInputFrames,
            const OnWindow& onWindow) {
        return processInner(pInput, numInputFrames, onWindow);
    }

    template <typename OnWindow>
    bool finalize(const OnWindow& onWindow) {
        std::size_t framesToFillWindow = m_windowSize - m_bufferWritePosition;
        std::size_t numInputFrames = std::max(framesToFillWindow, m_windowSize / 2 - 1);
        return processInner(nullptr, numInputFrames, onWindow);
    }

  private:
    template <typename OnWindow>
    bool processInner(const float* pInput, std::size_t numInputFrames,
            const OnWindow& onWindow) {
        std::size_t inRead = 0;
        double* pDownmix = m_buffer.data();

        while (inRead < numInputFrames) {
            std::size_t readAvailable = numInputFrames - inRead;
            std::size_t writeAvailable = m_windowSize - m_bufferWritePosition;
            std::size_t numFrames = std::min(readAvailable, writeAvailable);

            if (pInput) {
                for (std::size_t i = 0; i < numFrames; ++i) {
                    const std::size_t base = (inRead + i) * 2;
                    pDownmix[m_bufferWritePosition + i] =
                            (pInput[base] + pInput[base + 1]) * 0.5;
                }
            } else {
                for (std::size_t i = 0; i < numFrames; ++i) {
                    pDownmix[m_bufferWritePosition + i] = 0.0;
                }
            }

            m_bufferWritePosition += numFrames;
            inRead += numFrames;

            if (m_bufferWritePosition == m_windowSize) {
                if (!onWindow(pDownmix)) {
                    return false;
                }

                for (std::size_t i = 0; i < (m_windowSize - m_stepSize); ++i) {
                    pDownmix[i] = pDownmix[i + m_stepSize];
                }
                m_bufferWritePosition -= m_stepSize;
            }
        }
        return true;
    }

    std::vector<double> m_buffer;
    std::size_t m_windowSize = 0;
    std::size_t m_stepSize = 0;
    std::size_t m_bufferWritePosition = 0;
};
