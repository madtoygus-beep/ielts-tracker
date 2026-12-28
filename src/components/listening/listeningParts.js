// Parts, question numbers and media of one Listening. Shared by the exam screen and
// the pages that load it.

// School content holds the file path. An individual attempt only says that a file exists.
export const hasPrivateMap = question => Boolean(question?.mapImageStoragePath || question?.protectedMap)
export const hasPrivateAudio = listening => Boolean(listening?.audioStoragePath || listening?.protectedAudio)

export function normalizeListeningParts(listening) {
  if (Array.isArray(listening?.parts) && listening.parts.length) {
    return listening.parts.map((part, index) => {
      const partId = part.id || `part-${index + 1}`
      const partTitle = part.title || `Part ${index + 1}`

      return {
        ...part,
        id: partId,
        title: partTitle,
        instructions: part.instructions || '',
        questions: (part.questions || []).map(question => ({
          ...question,
          partId: question.partId || partId,
          partTitle: question.partTitle || partTitle
        }))
      }
    })
  }

  return [
    {
      id: 'listening-main',
      title: 'Listening Questions',
      instructions: listening?.instructions || '',
      questions: Array.isArray(listening?.questions)
        ? listening.questions
        : []
    }
  ]
}

export function getListeningQuestionImage(question, secureMaps = {}) {
  if (hasPrivateMap(question)) {
    return secureMaps[`${question.partId || ''}::${question.id}`] || ''
  }
  return (
    question?.mapImage ||
    question?.mapImageUrl ||
    question?.image ||
    question?.imageUrl ||
    ''
  )
}

export function getListeningQuestionCount(question) {
  if (question.type === 'table' || question.type === 'note') {
    let count = 0

    question.rows?.forEach(row => {
      row.cells?.forEach(cell => {
        if (cell.type === 'blank') count++
      })
    })

    return count || 1
  }

  if (question.type === 'listeningCompletion') {
    let count = 0

    question.sections?.forEach(section => {
      section.parts?.forEach(part => {
        if (part.type === 'blank') count++
      })
    })

    return count || 1
  }

  if (question.type === 'map') {
    return question.mapItems?.length || 0
  }

  if (question.type === 'matching') {
    return question.matchingItems?.length || 0
  }

  if (question.type === 'mcq' && question.mode === 'multi') {
    return question.answerCount || question.answers?.length || 2
  }

  return 1
}

export function getPartQuestionTotal(part) {
  return (part.questions || []).reduce(
    (sum, question) => sum + getListeningQuestionCount(question),
    0
  )
}

export function getTotalListeningQuestionCount(parts) {
  return (parts || []).reduce(
    (sum, part) => sum + getPartQuestionTotal(part),
    0
  )
}

export function getQuestionDisplayNumbers(parts, partId, targetQuestion) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === targetQuestion?.id) {
        if (question.type === 'table' || question.type === 'note') {
          const numbers = []

          for (const row of question.rows || []) {
            for (let index = 0; index < (row.cells || []).length; index++) {
              const cell = row.cells[index]
              if (cell.type !== 'blank') continue
              numbers.push(getManualQuestionNumber(cell) || number)
              number++
            }
          }

          return numbers
        }

        if (question.type === 'listeningCompletion') {
          const numbers = []

          for (const section of question.sections || []) {
            for (const item of section.parts || []) {
              if (item.type !== 'blank') continue
              numbers.push(getManualQuestionNumber(item) || number)
              number++
            }
          }

          return numbers
        }

        if (question.type === 'map') {
          return (question.mapItems || []).map(item => {
            const displayNumber = getManualQuestionNumber(item) || number
            number++
            return displayNumber
          })
        }

        if (question.type === 'matching') {
          return (question.matchingItems || []).map(item => {
            const displayNumber = getManualQuestionNumber(item) || number
            number++
            return displayNumber
          })
        }

        if (question.type === 'mcq' && question.mode === 'multi') {
          const count = question.answerCount || question.answers?.length || 2
          const first = getManualQuestionNumber(question) || number
          const firstAsNumber = Number(first)

          if (Number.isFinite(firstAsNumber)) {
            return Array.from({ length: count }, (_, index) => firstAsNumber + index)
          }

          return [first]
        }

        return [getManualQuestionNumber(question) || number]
      }

      number += getListeningQuestionCount(question)
    }
  }

  return []
}

export function getQuestionRangeLabel(parts, partId, questionIndex) {
  const part = (parts || []).find(item => item.id === partId)
  const question = part?.questions?.[questionIndex]
  const numbers = getQuestionDisplayNumbers(parts, partId, question)

  if (numbers.length > 1) {
    return `Q${numbers[0]}-${numbers[numbers.length - 1]}`
  }

  if (numbers.length === 1) {
    return `Q${numbers[0]}`
  }

  return `Q${questionIndex + 1}`
}

export function getSingleQuestionNumber(parts, partId, questionId) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        return getManualQuestionNumber(question) || number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
}

export function getMapQuestionNumber(parts, partId, questionId, itemId) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        for (const item of question.mapItems || []) {
          if (part.id === partId && item.id === itemId) {
            return getManualQuestionNumber(item) || number
          }

          number++
        }

        return number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
}

export function getManualQuestionNumber(item) {
  const value =
    item?.questionNumber ||
    item?.questionNo ||
    item?.qNumber ||
    item?.manualQuestionNumber ||
    item?.displayNumber ||
    ''

  return value?.toString().trim() || null
}

export function getBlankQuestionNumber(parts, partId, questionId, rowId, cellIndex) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        for (const row of question.rows || []) {
          for (let index = 0; index < (row.cells || []).length; index++) {
            const cell = row.cells[index]

            if (cell.type !== 'blank') continue

            if (part.id === partId && row.id === rowId && index === cellIndex) {
              return getManualQuestionNumber(cell) || number
            }

            number++
          }
        }

        return number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
}

export function getCompletionBlankQuestionNumber(parts, partId, questionId, sectionId, itemId) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        for (const section of question.sections || []) {
          for (const item of section.parts || []) {
            if (item.type !== 'blank') continue

            if (part.id === partId && section.id === sectionId && item.id === itemId) {
              return getManualQuestionNumber(item) || number
            }

            number++
          }
        }

        return number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
}

export function getMatchingQuestionNumber(parts, partId, questionId, itemId) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        for (const item of question.matchingItems || []) {
          if (part.id === partId && item.id === itemId) {
            return getManualQuestionNumber(item) || number
          }

          number++
        }

        return number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
}
