import { useEffect, useMemo, useRef } from 'react'
import { useExamConfirm } from '../../hooks/useExamConfirm'
import { typedAnswerProps } from '../../services/ieltsObjectiveScoring'

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

function normalizeValue(value) {
  return value === undefined || value === null
    ? ''
    : value.toString().trim().toLowerCase()
}

function normalizeTypedAnswer(value) {
  return normalizeValue(value)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
}

function answerKey(questionId) {
  return questionId
}

function getAcceptedAnswers(answer, acceptedAnswers = '') {
  const values = []

  if (answer) values.push(answer)

  acceptedAnswers
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
    .forEach(item => values.push(item))

  return values.map(normalizeTypedAnswer)
}

function isTypedAnswerCorrect(userAnswer, answer, acceptedAnswers = '') {
  const cleanUser = normalizeTypedAnswer(userAnswer)
  if (!cleanUser) return false

  return getAcceptedAnswers(answer, acceptedAnswers).includes(cleanUser)
}

function parseWordBank(value) {
  return (value || '')
    .split(/\r?\n|,|\s+[-\u2013\u2014]\s+/)
    .map(item => item.trim())
    .filter(Boolean)
}

function getQuestionType(question) {
  return question?.type || 'mcq'
}

function getQuestionPrompt(question) {
  if (getQuestionType(question) === 'match_definition') return question.word || question.question
  if (getQuestionType(question) === 'word_bank') return question.sentence || question.question
  if (getQuestionType(question) === 'grammar_form') return question.sentence || question.question
  return question.question
}

function stableHash(value) {
  return Array.from(value || '').reduce(
    (hash, character) => ((hash * 31) + character.charCodeAt(0)) >>> 0,
    7
  )
}

// Repair 07: sectionOrder is a display order, never a new answer key.
// Legacy records without it keep their first-appearance section order.
function buildVocabularyDisplayBlocks(source) {
  const questions = Array.isArray(source) ? source : []
  const blocks = []
  const groups = new Map()
  let currentMcqBlock = null

  questions.forEach((question, index) => {
    const type = question?.type || 'mcq'
    const storedOrder = Number(question?.sectionOrder)
    const explicitOrder = Number.isFinite(storedOrder) && storedOrder > 0
      ? storedOrder
      : null
    const order = explicitOrder ?? index + 1

    if (['match_definition', 'word_bank', 'grammar_form'].includes(type)) {
      currentMcqBlock = null
      const blockType = type === 'match_definition'
        ? 'matching'
        : type === 'word_bank' ? 'wordBank' : 'grammar'
      const groupId = type === 'word_bank'
        ? question.groupId || 'legacy-word-bank'
        : blockType
      const key = `${blockType}:${groupId}`
      let block = groups.get(key)

      if (!block) {
        block = { key, type: blockType, order, firstIndex: index, questions: [] }
        if (type === 'word_bank') {
          block.group = { groupId, questions: block.questions }
        }
        groups.set(key, block)
        blocks.push(block)
      }

      block.order = Math.min(block.order, order)
      block.questions.push(question)
      return
    }

    const startsNewSection = Boolean(question.sectionTitle?.trim())
    if (
      !currentMcqBlock ||
      startsNewSection ||
      currentMcqBlock.explicitOrder !== explicitOrder
    ) {
      currentMcqBlock = {
        key: `mcq:${index}`,
        type: 'mcq',
        order,
        explicitOrder,
        firstIndex: index,
        title: question.sectionTitle?.trim() ||
          question.taskTitle?.trim() || 'Vocabulary Multiple Choice',
        questions: []
      }
      blocks.push(currentMcqBlock)
    }

    currentMcqBlock.questions.push(question)
  })

  return blocks.sort((a, b) => a.order - b.order || a.firstIndex - b.firstIndex)
}

function getMatchingLetter(index) {
  let value = index + 1
  let label = ''
  while (value > 0) {
    value -= 1
    label = String.fromCharCode(65 + (value % 26)) + label
    value = Math.floor(value / 26)
  }
  return label
}

function normalizeMultilineText(value) {
  return (value || '').replace(/\\n/g, '\n')
}

// The Vocabulary practice and review screen. School homework and individual attempts
// share it; the page that renders it owns access, time, drafts and submission.
export default function VocabularyExam({
  test, answers, setAnswers, matchingReviewVersion = 1, timeLeft, submitted, result, submitting,
  onSubmit, onExit, submitWarning, submitDisabled = false, completedMessage = '', notice = null, cardNote = null,
  status = null, saveButton = null, banner = null, locked = false
}) {
  const groupedQuestions = useMemo(() => {
    const questions = test?.questions || []

    return {
      matching: questions.filter(question => getQuestionType(question) === 'match_definition'),
      wordBank: questions.filter(question => getQuestionType(question) === 'word_bank'),
      grammar: questions.filter(question => getQuestionType(question) === 'grammar_form'),
      mcq: questions.filter(question => getQuestionType(question) === 'mcq' || !question.type)
    }
  }, [test])

  const wordBankGroups = useMemo(() => {
    const groups = []
    const byId = new Map()

    groupedQuestions.wordBank.forEach(question => {
      const groupId = question.groupId || 'legacy-word-bank'

      if (!byId.has(groupId)) {
        const group = {
          groupId,
          questions: []
        }

        byId.set(groupId, group)
        groups.push(group)
      }

      byId.get(groupId).questions.push(question)
    })

    return groups
  }, [groupedQuestions.wordBank])

  // Repair 07: use the same saved section order for display and numbering.
  // Answer IDs and the raw matchingDefinitionOrder below remain unchanged.
  const displayBlocks = useMemo(
    () => buildVocabularyDisplayBlocks(test?.questions),
    [test]
  )

  const orderedQuestions = useMemo(
    () => displayBlocks.flatMap(block => block.questions),
    [displayBlocks]
  )

  const matchingDefinitionOrder = useMemo(() => {
    // During an active attempt the sanitized projection deliberately has no
    // definition attached to its word/question object. Do not reconstruct the
    // word-to-definition pairing in the browser. The ordered definition text is
    // supplied separately by the server-safe projection.
    if (test?.answerKeySeparated === true) return []

    const items = groupedQuestions.matching

    if (
      test?.matchingShuffle !== true ||
      items.length <= 1
    ) {
      return items
    }

    const shift =
      (stableHash(test?.id || test?.title || 'vocabulary') % (items.length - 1)) + 1

    return [
      ...items.slice(shift),
      ...items.slice(0, shift)
    ]
  }, [groupedQuestions.matching, test])

  const matchingDefinitionTexts = useMemo(() => {
    if (test?.answerKeySeparated === true && Array.isArray(test?.matchingDefinitions)) {
      return test.matchingDefinitions.map(value => value?.toString() || '')
    }

    return matchingDefinitionOrder.map(item => item?.definition || '')
  }, [matchingDefinitionOrder, test])

  const getGlobalQuestionNumber = question => {
    const index = orderedQuestions.findIndex(
      item => item.id === question.id
    )

    return index >= 0 ? index + 1 : 0
  }

  const formatTime = secs => {
    const safeSeconds = Math.max(Number(secs) || 0, 0)
    const m = Math.floor(safeSeconds / 60).toString().padStart(2, '0')
    const s = (safeSeconds % 60).toString().padStart(2, '0')

    return `${m}:${s}`
  }

  const expired = timeLeft !== null && timeLeft <= 0
  const [ask, confirmDialog] = useExamConfirm(`${submitting}|${submitted}|${expired}|${locked}`, formatTime(timeLeft))
  const latestSubmit = useRef(onSubmit)
  useEffect(() => { latestSubmit.current = onSubmit })
  const confirmAndSubmit = async () => {
    // Answers are already locked at zero, so only a retry is left to do.
    if (expired) return onSubmit(true)
    if (await ask(submitWarning, 'Yes, submit', 'Keep working')) latestSubmit.current(false)
  }

  const handleAnswer = (questionId, value) => {
    if (locked) return
    setAnswers(prev => ({
      ...prev,
      [answerKey(questionId)]: value
    }))
  }

  const getWordSelectedForDefinition = definitionIndex => {
    const definitionLetter = getMatchingLetter(definitionIndex)

    return groupedQuestions.matching.find(
      question =>
        answers[answerKey(question.id)] === definitionLetter
    )?.id || ''
  }

  const getUsedMatchingWordIds = () => {
    return new Set(
      groupedQuestions.matching
        .filter(question =>
          Boolean(answers[answerKey(question.id)])
        )
        .map(question => question.id)
    )
  }

  const handleDefinitionWordMatch = (
    definitionIndex,
    selectedQuestionId
  ) => {
    if (locked) return
    const definitionLetter = getMatchingLetter(definitionIndex)
    if (!matchingDefinitionTexts[definitionIndex]) return
    if (selectedQuestionId && !groupedQuestions.matching.some(
      question => question.id === selectedQuestionId
    )) return

    setAnswers(prev => {
      const next = { ...prev }

      groupedQuestions.matching.forEach(question => {
        if (next[answerKey(question.id)] === definitionLetter) {
          delete next[answerKey(question.id)]
        }
      })

      if (selectedQuestionId) {
        next[answerKey(selectedQuestionId)] = definitionLetter
      }

      return next
    })
  }

  const isCorrect = (question, groupIndex = 0) => {
    const type = getQuestionType(question)
    const selected = answers[answerKey(question.id)]

    if (type === 'match_definition') {
      const selectedIndex = matchingDefinitionOrder.findIndex(
        (_, index) => getMatchingLetter(index) === selected
      )

      if (selectedIndex < 0) return false

      return matchingDefinitionOrder[selectedIndex]?.id === question.id
    }

    if (type === 'word_bank' || type === 'grammar_form') {
      return isTypedAnswerCorrect(
        selected,
        question.answerText || question.answer,
        question.acceptedAnswers || ''
      )
    }

    return Boolean(normalizeValue(selected)) && Boolean(normalizeValue(question.answer)) &&
      selected === question.answer
  }

  const getOptionText = (question, letter) => {
    const index = letters.indexOf(letter)
    return question.options?.[index] || ''
  }

  const getStudentAnswerText = (question, groupIndex = 0) => {
    const type = getQuestionType(question)
    const selected = answers[answerKey(question.id)]

    if (type === 'match_definition') {
      if (!selected) return 'No answer'
      const selectedIndex = matchingDefinitionOrder.findIndex(
        (_, index) => getMatchingLetter(index) === selected
      )
      const definition =
        matchingDefinitionOrder[selectedIndex]?.definition || ''

      return `${question.word || question.question} → ${definition}`
    }

    if (type === 'word_bank' || type === 'grammar_form') {
      return selected || 'No answer'
    }

    return selected ? `${selected}. ${getOptionText(question, selected)}` : 'No answer'
  }

  const getCorrectAnswerText = (question, groupIndex = 0) => {
    const type = getQuestionType(question)

    if (type === 'match_definition') {
      return `${question.word || question.question} → ${question.definition}`
    }

    if (type === 'word_bank' || type === 'grammar_form') {
      return question.answerText || question.answer
    }

    return `${question.answer}. ${getOptionText(question, question.answer)}`
  }

  const renderMatchingTask = () => {
    if (groupedQuestions.matching.length === 0) return null

    const heading =
      groupedQuestions.matching[0].taskTitle ||
      'Task A - Match the words with their definitions'

    const instruction =
      groupedQuestions.matching[0].instruction ||
      'Match the words with their definitions.'

    const matchingStartNumber =
      getGlobalQuestionNumber(groupedQuestions.matching[0])

    const usedWordIds = getUsedMatchingWordIds()

    return (
      <div className="bg-white border border-gray-100 rounded-2xl p-6 shadow-sm">
        <h2 className="text-xl font-bold text-gray-900 mb-2">
          {heading}
        </h2>

        <p className="text-sm text-gray-500">
          {instruction}
        </p>

        <p className="text-xs text-purple-600 font-medium mt-2 mb-5">
          Choose the correct word for each definition. Each word can be used once.
        </p>

        <div className="bg-purple-50 border border-purple-100 rounded-2xl p-4 mb-6">
          <p className="text-xs font-semibold text-purple-600 uppercase tracking-wider mb-3">
            Words
          </p>

          <div className="flex flex-wrap gap-2">
            {groupedQuestions.matching.map(question => {
              const isUsed = usedWordIds.has(question.id)

              return (
                <span
                  key={question.id}
                  className={`text-sm px-3 py-1.5 rounded-full border ${
                    isUsed
                      ? 'bg-green-50 border-green-200 text-green-700'
                      : 'bg-white border-purple-100 text-purple-700'
                  }`}
                >
                  {question.word || question.question}
                  {isUsed ? ' ✓' : ''}
                </span>
              )
            })}
          </div>
        </div>

        <div className="space-y-3">
          {matchingDefinitionTexts.map((definitionText, definitionIndex) => {
            const selectedQuestionId =
              getWordSelectedForDefinition(definitionIndex)

            return (
              <div
                key={`definition-${definitionIndex}`}
                className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_260px] gap-4 items-center border border-gray-100 rounded-2xl p-4"
              >
                <div className="flex items-start gap-3">
                  <span className="flex-shrink-0 w-8 h-8 rounded-full bg-purple-50 text-purple-600 text-sm font-semibold flex items-center justify-center">
                    {matchingStartNumber + definitionIndex}
                  </span>

                  <p className="text-sm text-gray-800 leading-7">
                    {definitionText}
                  </p>
                </div>

                <select
                  value={selectedQuestionId}
                  onChange={event =>
                    handleDefinitionWordMatch(
                      definitionIndex,
                      event.target.value
                    )
                  }
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-purple-400 bg-white"
                >
                  <option value="">Select word</option>

                  {groupedQuestions.matching.map(wordQuestion => {
                    const usedElsewhere =
                      usedWordIds.has(wordQuestion.id) &&
                      wordQuestion.id !== selectedQuestionId

                    return (
                      <option
                        key={wordQuestion.id}
                        value={wordQuestion.id}
                        disabled={usedElsewhere}
                      >
                        {wordQuestion.word || wordQuestion.question}
                        {usedElsewhere ? ' — Used' : ''}
                      </option>
                    )
                  })}
                </select>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const renderWordBankTask = group => {
    if (!group) return null

    const groupQuestions = group.questions
    const firstQuestion = groupQuestions[0]

    const heading =
      firstQuestion?.taskTitle ||
      'Task B - Complete the sentences'

    const instruction =
      firstQuestion?.instruction ||
      'Use the words in the box.'

    const words = Array.from(
      new Set(
        groupQuestions.flatMap(question =>
          parseWordBank(question.wordBank)
        )
      )
    )

    return (
      <div
        key={group.groupId}
        className="bg-white border border-gray-100 rounded-2xl p-6 shadow-sm"
      >
        <h2 className="text-xl font-bold text-gray-900 mb-2">
          {heading}
        </h2>

        <p className="text-sm text-gray-500 mb-4">
          {instruction}
        </p>

        {words.length > 0 && (
          <div className="bg-purple-50 border border-purple-100 rounded-2xl p-4 mb-5">
            <div className="flex flex-wrap gap-2">
              {words.map((word, index) => (
                <span
                  key={`${word}-${index}`}
                  className="text-sm bg-white border border-purple-100 text-purple-700 px-3 py-1.5 rounded-full"
                >
                  {word}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-4">
          {groupQuestions.map(question => (
            <div
              key={question.id}
              className="border border-gray-100 rounded-2xl p-4"
            >
              <p className="text-sm text-gray-800 leading-7 mb-3">
                <span className="font-semibold mr-2">
                  {getGlobalQuestionNumber(question)}.
                </span>

                {question.sentence || question.question}
              </p>

              <input
                value={answers[answerKey(question.id)] || ''}
                onChange={event =>
                  handleAnswer(
                    question.id,
                    event.target.value
                  )
                }
                placeholder="Type the correct word or phrase..."
                {...typedAnswerProps}
                className="exam-answer w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-purple-400"
              />
            </div>
          ))}
        </div>
      </div>
    )
  }

  const renderGrammarTask = () => {
    if (groupedQuestions.grammar.length === 0) return null

    const heading = groupedQuestions.grammar[0].taskTitle || 'Task C - Grammar Focus'
    const instruction = groupedQuestions.grammar[0].instruction || 'Complete the sentences using the correct form.'
    const grammarNote = normalizeMultilineText(
      groupedQuestions.grammar.find(question => question.grammarNote)?.grammarNote || ''
    )

    return (
      <div className="bg-white border border-gray-100 rounded-2xl p-6 shadow-sm">
        <h2 className="text-xl font-bold text-gray-900 mb-2">{heading}</h2>
        <p className="text-sm text-gray-500 mb-4">{instruction}</p>

        {grammarNote && (
          <div className="bg-blue-50 border border-blue-100 rounded-2xl p-5 text-sm text-gray-800 leading-7 whitespace-pre-wrap mb-5">
            {grammarNote}
          </div>
        )}

        <div className="space-y-4">
          {groupedQuestions.grammar.map((question, index) => (
            <div key={question.id} className="border border-gray-100 rounded-2xl p-4">
              <p className="text-sm text-gray-800 leading-7 mb-2">
                <span className="font-semibold mr-2">{getGlobalQuestionNumber(question)}.</span>
                {question.sentence || question.question}
              </p>

              <p className="text-sm font-semibold text-gray-900 mb-3 ml-6">
                {question.baseWord}
              </p>

              <input
                value={answers[answerKey(question.id)] || ''}
                onChange={event => handleAnswer(question.id, event.target.value)}
                placeholder="Type the correct form..."
                {...typedAnswerProps}
                className="exam-answer w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-purple-400"
              />
            </div>
          ))}
        </div>
      </div>
    )
  }

  const renderMcqTask = (mcqQuestions = groupedQuestions.mcq, sectionHeading = '') => {
    if (!mcqQuestions?.length) return null

    const firstQuestion = mcqQuestions[0]
    const heading =
      sectionHeading ||
      firstQuestion?.sectionTitle?.trim() ||
      firstQuestion?.taskTitle?.trim() ||
      'Vocabulary Multiple Choice'

    const instruction =
      firstQuestion?.instruction?.trim() ||
      'Choose the best answer.'

    return (
      <div className="bg-white border border-gray-100 rounded-2xl p-6 shadow-sm">
        <h2 className="text-xl font-bold text-gray-900 mb-2">
          {heading}
        </h2>
        <p className="text-sm text-gray-500 mb-6">{instruction}</p>

        <div className="flex flex-col gap-6">
          {mcqQuestions.map((question, index) => (
            <div key={question.id}>
              {question.sectionTitle?.trim() && question.sectionTitle.trim() !== heading && (
                <div className="mb-3 pt-1">
                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-gray-200" />
                    <h3 className="text-sm font-semibold text-gray-700 px-2 text-center">
                      {question.sectionTitle}
                    </h3>
                    <div className="h-px flex-1 bg-gray-200" />
                  </div>
                </div>
              )}

              <div className="border border-gray-100 rounded-2xl p-5">
                <div className="flex items-center gap-2 mb-4">
                  <span className="text-xs font-medium text-gray-400">Q{getGlobalQuestionNumber(question)}</span>
                  <span className="text-xs px-2 py-1 rounded-full bg-purple-50 text-purple-600">Vocabulary MCQ</span>
                </div>

                <p className="text-sm text-gray-800 mb-4">{question.question}</p>

                <div className="flex flex-col gap-2">
                  {question.options?.map((option, optionIndex) => {
                    const letter = letters[optionIndex]
                    const isSelected = answers[answerKey(question.id)] === letter

                    return (
                      <button
                        key={optionIndex}
                        type="button"
                        onClick={() => handleAnswer(question.id, letter)}
                        className={`text-left px-4 py-3 rounded-xl text-sm border transition-all ${
                          isSelected
                            ? 'bg-purple-600 text-white border-purple-600'
                            : 'border-gray-200 text-gray-700 hover:border-purple-300'
                        }`}
                      >
                        <span className="font-semibold mr-2">{letter}.</span>
                        {option}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  const getDefinitionReview = question => {
    if (matchingReviewVersion !== 1 || getQuestionType(question) !== 'match_definition') return null
    const index = groupedQuestions.matching.findIndex(item => item.id === question.id)
    const definition = matchingDefinitionOrder[index]
    if (!definition) return null
    const selectedId = getWordSelectedForDefinition(index)
    const word = groupedQuestions.matching.find(item => item.id === selectedId)
    return {
      correct: Boolean(word && word.id === definition.id),
      prompt: definition.definition || '',
      studentAnswer: word ? word.word || word.question : 'No answer',
      correctAnswer: definition.word || definition.question || ''
    }
  }

  const reviewGroups = () => {
    return displayBlocks.map(section => {
      if (section.type === 'matching') {
        return [
          groupedQuestions.matching[0]?.taskTitle ||
            'Task A - Matching',
          groupedQuestions.matching
        ]
      }

      if (section.type === 'wordBank') {
        return [
          section.group?.questions?.[0]?.taskTitle ||
            'Task B - Complete the sentences',
          section.group?.questions || []
        ]
      }

      if (section.type === 'grammar') {
        return [
          groupedQuestions.grammar[0]?.taskTitle ||
            'Task C - Grammar completion',
          groupedQuestions.grammar
        ]
      }

      return [
        section.title ||
          section.questions?.[0]?.taskTitle ||
          'Vocabulary Multiple Choice',
        section.questions || []
      ]
    })
  }

  if (submitted && result) {
    return (
      <div className="min-h-screen bg-[#faf9f6]">
        <nav className="flex justify-between items-center px-8 py-4 bg-white border-b border-gray-100 sticky top-0 z-10">
          <img src="/1.png" alt="Maxima" className="h-14 object-contain" />

          <button
            onClick={() => onExit()}
            className="text-sm text-gray-500 hover:text-gray-700"
          >
            Back to dashboard
          </button>
        </nav>

        {banner}

        <div className="max-w-5xl mx-auto px-6 py-10">
          <div className="bg-white border border-gray-100 rounded-2xl p-8 text-center shadow-sm mb-8">
            <div className="text-5xl font-bold text-purple-600 mb-2">
              {result.percentage}%
            </div>

            <p className="text-gray-400 text-sm mb-1">Vocabulary Practice Score</p>
            <p className="text-gray-600 text-sm mb-4">{result.correct} / {result.total} correct answers</p>

            <p className="text-green-600 text-sm bg-green-50 rounded-xl py-2 px-4 inline-block">
              {completedMessage || 'Submitted successfully. Review your answers below.'}
            </p>
          </div>

          <div className="space-y-6">
            {reviewGroups().map(([groupTitle, items], groupIndex) => (
              <div key={displayBlocks[groupIndex].key} className="bg-white border border-gray-100 rounded-2xl p-6 shadow-sm">
                <h2 className="font-semibold text-gray-800 mb-5">{groupTitle}</h2>

                <div className="flex flex-col gap-4">
                  {items.map((question, index) => {
                    const definitionReview = getDefinitionReview(question)
                    const correct = definitionReview ? definitionReview.correct : isCorrect(question)

                    return (
                      <div
                        key={question.id}
                        className={`border rounded-xl p-5 ${correct ? 'bg-green-50 border-green-100' : 'bg-red-50 border-red-100'}`}
                      >
                        <div className="flex items-center justify-between gap-3 mb-3">
                          <p className="text-xs font-semibold text-gray-400">
                            Question {getGlobalQuestionNumber(question)}
                          </p>
                          <span className={`text-xs font-semibold ${correct ? 'text-green-600' : 'text-red-600'}`}>
                            {correct ? 'Correct' : 'Wrong'}
                          </span>
                        </div>

                        {question.sectionTitle?.trim() && (
                          <p className="text-xs font-semibold text-purple-600 mb-2">
                            {question.sectionTitle}
                          </p>
                        )}

                        <p className="text-sm font-medium text-gray-800 mb-4">
                          {definitionReview ? definitionReview.prompt : getQuestionPrompt(question)}
                        </p>

                        <p className="text-xs text-gray-500 mb-1">Your answer:</p>
                        <p className="text-sm text-gray-800 mb-3">
                          {definitionReview ? definitionReview.studentAnswer : getStudentAnswerText(question, index)}
                        </p>

                        {!correct && (
                          <>
                            <p className="text-xs text-gray-500 mb-1">Correct answer:</p>
                            <p className="text-sm font-medium text-green-700">
                              {definitionReview ? definitionReview.correctAnswer : getCorrectAnswerText(question, index)}
                            </p>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          <button
            onClick={() => onExit()}
            className="w-full bg-purple-600 text-white rounded-xl py-3 text-sm font-medium hover:bg-purple-700 mt-8"
          >
            Back to dashboard
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#faf9f6]">
      <nav className="flex justify-between items-center gap-2 px-3 sm:px-8 py-4 bg-white border-b border-gray-100 sticky top-0 z-10">
        <img src="/1.png" alt="Maxima" className="h-10 w-20 sm:w-auto object-contain" />

        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          <span className="hidden min-w-0 truncate text-sm font-medium text-gray-700 uppercase tracking-wide sm:block">
            {test.title}
          </span>

          <div
            className={`shrink-0 whitespace-nowrap font-mono text-base sm:text-lg font-bold px-2 sm:px-4 py-1.5 rounded-xl ${
              timeLeft <= 60
                ? 'bg-red-50 text-red-600'
                : timeLeft <= 300
                  ? 'bg-amber-50 text-amber-600'
                  : 'bg-green-50 text-green-600'
            }`}
          >
            {formatTime(timeLeft)}
          </div>
        </div>
      </nav>
      {confirmDialog}
      {banner}

      <div className="max-w-5xl mx-auto px-6 py-8">
        {notice}

        <div className="bg-white border border-gray-100 rounded-2xl p-6 mb-6 shadow-sm">
          <h1 className="text-xl font-bold text-gray-900 mb-2">{test.title}</h1>

          {test.instructions && (
            <p className="text-sm text-gray-500 whitespace-pre-wrap">{test.instructions}</p>
          )}

          <p className="text-xs text-purple-600 mt-3 font-medium">
            Complete all vocabulary tasks below.
          </p>

          {cardNote}
        </div>

        {status}

        <fieldset disabled={locked} className="min-w-0 space-y-6">
          {displayBlocks.map(section => {
            if (section.type === 'matching') {
              return (
                <div key={section.key}>
                  {renderMatchingTask()}
                </div>
              )
            }

            if (section.type === 'wordBank') {
              return (
                <div key={section.key}>
                  {renderWordBankTask(section.group)}
                </div>
              )
            }

            if (section.type === 'grammar') {
              return (
                <div key={section.key}>
                  {renderGrammarTask()}
                </div>
              )
            }

            return (
              <div key={section.key}>
                {renderMcqTask(section.questions, section.title)}
              </div>
            )
          })}
        </fieldset>

        <div className={`grid grid-cols-1 gap-3 mt-8 ${saveButton ? 'md:grid-cols-2' : ''}`}>
          {saveButton}

          <button
            onClick={confirmAndSubmit}
            disabled={submitting || submitDisabled}
            className="w-full bg-purple-600 text-white rounded-xl py-4 text-sm font-medium hover:bg-purple-700 disabled:opacity-60"
          >
            {submitting ? 'Submitting...' : 'Submit answers'}
          </button>
        </div>
      </div>
    </div>
  )
}
