// 隐藏主窗口时 Chromium 可以暂停动画帧，播放区间和迷你播放器仍需要时间更新。
const MAX_FRAME_GAP_MS = 40

export function startBrowserPlayerClock(tick: () => void): () => void {
  let lastTick = performance.now()
  const update = () => {
    lastTick = performance.now()
    tick()
  }
  const frame = () => {
    frameId = requestAnimationFrame(frame)
    update()
  }
  let frameId = requestAnimationFrame(frame)
  const timer = window.setInterval(() => {
    if (performance.now() - lastTick >= MAX_FRAME_GAP_MS) update()
  }, MAX_FRAME_GAP_MS)
  return () => {
    cancelAnimationFrame(frameId)
    window.clearInterval(timer)
  }
}
