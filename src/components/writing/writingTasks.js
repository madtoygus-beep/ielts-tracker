export function countWords(text) {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
}

export function formatTime(seconds) {
  const m = Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0')

  const s = (seconds % 60).toString().padStart(2, '0')

  return `${m}:${s}`
}

// Which tasks this Writing has. The stored mode decides, not the task fields.
export function writingTasks(writing) {
  const mode = writing?.contentType || writing?.writingMode || 'full_writing'
  const hasTask1 = mode !== 'task2_only'
  const hasTask2 = mode !== 'task1_only'
  return { mode, hasTask1, hasTask2, isFullWriting: hasTask1 && hasTask2 }
}
