const fields = {
  reading: ['readingId'], listening: ['listeningId'], writing: ['writingId'],
  mock: ['mockTestId'], vocabulary: ['vocabularyTestId', 'vocabularyId', 'testId', 'homeworkId']
}

// Use exact IDs for the fast path. Legacy vocabulary aliases may match
// case-insensitively for discovery, but must still go through the server.
export function planDashboardAttempts(uid, type, items, submissions) {
  const pending = []
  const closed = Object.create(null)
  if (!uid) return { pending, closed }
  const key = id => type === 'vocabulary' ? String(id).trim().toLowerCase() : id
  const submitted = new Set()
  for (const row of submissions) {
    for (const field of fields[type]) {
      const id = row[field]
      if (!id) continue
      submitted.add(key(id))
      if (row.closedAttemptFor === id && row.id === `${uid}_${id}`) {
        closed[id] = { open: false, currentSubmissionId: row.id }
      }
    }
  }
  for (const { id } of items) {
    if (id && submitted.has(key(id)) && !closed[id]) pending.push(id)
  }
  return { pending, closed }
}
