const setupPanel = document.getElementById('setup-panel');
const quizPanel = document.getElementById('quiz-panel');
const summaryPanel = document.getElementById('summary-panel');
const modeSelect = document.getElementById('mode-select');
const countSelect = document.getElementById('count-select');
const canvasDomainInput = document.getElementById('canvas-domain');
const canvasTokenInput = document.getElementById('canvas-token');
const loadCanvasBtn = document.getElementById('load-canvas-btn');
const canvasStatus = document.getElementById('canvas-status');
const startBtn = document.getElementById('start-btn');
const loadingText = document.getElementById('loading-text');
const errorBox = document.getElementById('error-box');
const progressLabel = document.getElementById('progress-label');
const scoreLabel = document.getElementById('score-label');
const streakLabel = document.getElementById('streak-label');
const questionBadge = document.getElementById('question-badge');
const questionPrompt = document.getElementById('question-prompt');
const questionSubtext = document.getElementById('question-subtext');
const choicesGrid = document.getElementById('choices-grid');
const feedbackBox = document.getElementById('feedback-box');
const feedbackText = document.getElementById('feedback-text');
const nextBtn = document.getElementById('next-btn');
const finalScore = document.getElementById('final-score');
const finalAccuracy = document.getElementById('final-accuracy');
const playAgainBtn = document.getElementById('play-again-btn');

// fallback word list when Canvas words not loaded
const DEFAULT_WORD_BANK = [
    'ubiquitous', 'ephemeral', 'pragmatic', 'candid', 'ambiguous',
    'resilient', 'eloquent', 'frugal', 'meticulous', 'benevolent',
    'austere', 'concur', 'diligent', 'eminent', 'fortitude',
    'gregarious', 'impartial', 'lucid', 'obstinate', 'scrutinize'
];

// quiz state object
const state = {
    wordPool: [...DEFAULT_WORD_BANK],
    questions: [],
    currentIndex: 0,
    score: 0,
    streak: 0,
    answeredCurrent: false
};

// shuffle questions + answers in random order (Fisher-Yates algorithm, standard)
function shuffleArray(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function showError(message) {
    errorBox.textContent = message;
    errorBox.classList.remove('hidden');
}

function hideError() {
    errorBox.classList.add('hidden');
}

// load words from Canvas assignments + merge with fallback bank
async function handleLoadCanvasWords() {
    const domain = canvasDomainInput.value.trim();
    const token = canvasTokenInput.value.trim();

    if (!domain || !token) {
        canvasStatus.textContent = 'Enter both domain and token, or start with built-in word bank.';
        return;
    }

    loadCanvasBtn.disabled = true;
    canvasStatus.textContent = 'Loading words from Canvas assignments...';

    try {
        const res = await fetch(`/api/canvas-words?domain=${encodeURIComponent(domain)}`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json();

        if (!res.ok || !Array.isArray(data.words) || data.words.length === 0) {
            throw new Error(data.error || 'No usable words found in Canvas assignments');
        }

        state.wordPool = [...new Set([...data.words, ...DEFAULT_WORD_BANK])];
        canvasStatus.textContent = `Merged ${data.words.length} Canvas words into quiz pool.`;
    } catch (err) {
        canvasStatus.textContent = `${err.message}. Using built-in academic word bank.`;
    } finally {
        loadCanvasBtn.disabled = false;
    }
}

// build MCQs with distractors (from dictionary)
function buildQuestionFromEntries(targetEntry, allEntries, mode) {
    const otherEntries = allEntries.filter((item) => item.word !== targetEntry.word);

    if (mode === 'partOfSpeech') {
        const posChoices = shuffleArray(
            ['noun', 'verb', 'adjective', 'adverb'].filter((pos) => pos !== targetEntry.partOfSpeech)
        );
        const options = shuffleArray([targetEntry.partOfSpeech, ...posChoices.slice(0, 3)]);
        return {
            badge: 'Part of Speech',
            prompt: `Identify part of speech for "${targetEntry.word}" given definition: "${targetEntry.definition}"`,
            subtext: 'Select grammatical category',
            options,
            correctAnswer: targetEntry.partOfSpeech,
            explanation: `"${targetEntry.word}" acts as ${targetEntry.partOfSpeech}: ${targetEntry.definition}.`
        };
    }

    if (mode === 'synonym' && targetEntry.synonyms.length > 0) {
        const correctSyn = targetEntry.synonyms[0];
        const distractors = shuffleArray(
            otherEntries
                .flatMap((item) => item.synonyms)
                .filter((syn) => syn && syn !== correctSyn && !targetEntry.synonyms.includes(syn))
        ).slice(0, 3);

        while (distractors.length < 3) {
            distractors.push(`option_${distractors.length + 1}`);
        }

        return {
            badge: 'Synonym Match',
            prompt: `Which word is closest in meaning to "${targetEntry.word}"?`,
            subtext: `Definition (${targetEntry.partOfSpeech}): ${targetEntry.definition}`,
            options: shuffleArray([correctSyn, ...distractors]),
            correctAnswer: correctSyn,
            explanation: `"${correctSyn}" matches "${targetEntry.word}" (${targetEntry.definition}).`
        };
    }

    // default: match definition to word
    const distractors = shuffleArray(otherEntries.map((item) => item.word)).slice(0, 3);
    return {
        badge: 'Definition Match',
        prompt: targetEntry.definition,
        subtext: `Part of speech: ${targetEntry.partOfSpeech}`,
        options: shuffleArray([targetEntry.word, ...distractors]),
        correctAnswer: targetEntry.word,
        explanation: `Correct word: "${targetEntry.word}" (${targetEntry.partOfSpeech}) — ${targetEntry.definition}.`
    };
}

// fetch dictionary entries + start quiz round
async function startQuiz() {
    hideError();
    const mode = modeSelect.value;
    const targetCount = Number(countSelect.value);

    // request extra words (in case missing dictionary entries, still leaves enough valid questions)
    const candidates = shuffleArray(state.wordPool).slice(0, targetCount + 6);

    setupPanel.classList.add('hidden');
    summaryPanel.classList.add('hidden');
    quizPanel.classList.add('hidden');
    loadingText.classList.remove('hidden');

    try {
        const results = await Promise.all(
            candidates.map(async (word) => {
                const res = await fetch(`/api/quiz-word?word=${encodeURIComponent(word)}`);
                if (!res.ok) return null;
                return res.json();
            })
        );

        const validEntries = results.filter(Boolean);
        if (validEntries.length < 4) {
            throw new Error('Could not retrieve enough dictionary entries to create four-choice questions.');
        }

        const selected = validEntries.slice(0, Math.min(targetCount, validEntries.length));
        state.questions = selected.map((entry) => buildQuestionFromEntries(entry, validEntries, mode));
        state.currentIndex = 0;
        state.score = 0;
        state.streak = 0;

        loadingText.classList.add('hidden');
        quizPanel.classList.remove('hidden');
        renderCurrentQuestion();
    } catch (err) {
        loadingText.classList.add('hidden');
        setupPanel.classList.remove('hidden');
        showError(err.message);
    }
}

function updateStatsBar() {
    progressLabel.textContent = `Question ${state.currentIndex + 1} / ${state.questions.length}`;
    scoreLabel.textContent = `Score: ${state.score}`;
    streakLabel.textContent = `Streak: ${state.streak}`;
}

function renderCurrentQuestion() {
    const q = state.questions[state.currentIndex];
    state.answeredCurrent = false;

    updateStatsBar();
    questionBadge.textContent = q.badge;
    questionPrompt.textContent = q.prompt;
    questionSubtext.textContent = q.subtext;
    feedbackBox.classList.add('hidden');
    choicesGrid.innerHTML = '';

    q.options.forEach((optionText, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn';
        btn.dataset.option = optionText;
        btn.textContent = `${idx + 1}. ${optionText}`;
        btn.addEventListener('click', () => handleAnswerSelection(optionText, btn));
        choicesGrid.appendChild(btn);
    });
}

function handleAnswerSelection(selectedOption, clickedBtn) {
    if (state.answeredCurrent) return;
    state.answeredCurrent = true;

    const q = state.questions[state.currentIndex];
    const isCorrect = selectedOption === q.correctAnswer;

    if (isCorrect) {
        state.score += 1;
        state.streak += 1;
        clickedBtn.classList.add('correct');
        feedbackText.textContent = `Correct! ${q.explanation}`;
    } else {
        state.streak = 0;
        clickedBtn.classList.add('wrong');
        feedbackText.textContent = `Incorrect. ${q.explanation}`;
    }

    // lock answer buttons + highlight correct answer
    document.querySelectorAll('.choice-btn').forEach((btn) => {
        btn.disabled = true;
        if (btn.dataset.option === q.correctAnswer) {
            btn.classList.add('correct');
        }
    });

    updateStatsBar();
    nextBtn.textContent = state.currentIndex + 1 === state.questions.length ? 'View Summary' : 'Next Question';
    feedbackBox.classList.remove('hidden');
}

function handleNextQuestion() {
    if (!state.answeredCurrent) return;

    state.currentIndex += 1;
    if (state.currentIndex < state.questions.length) {
        renderCurrentQuestion();
    } else {
        showSummaryScreen();
    }
}

function showSummaryScreen() {
    quizPanel.classList.add('hidden');
    summaryPanel.classList.remove('hidden');

    const total = state.questions.length;
    const accuracy = total > 0 ? Math.round((state.score / total) * 100) : 0;
    finalScore.textContent = `Final Score: ${state.score} / ${total}`;
    finalAccuracy.textContent = `Accuracy: ${accuracy}%`;
}

// keyboard shortcuts: keys 1-4 = answer choices, enter = next question
document.addEventListener('keydown', (event) => {
    if (quizPanel.classList.contains('hidden')) return;

    if (!state.answeredCurrent && ['1', '2', '3', '4'].includes(event.key)) {
        const index = Number(event.key) - 1;
        const buttons = document.querySelectorAll('.choice-btn');
        if (buttons[index]) {
            buttons[index].click();
        }
    } else if (state.answeredCurrent && event.key === 'Enter') {
        handleNextQuestion();
    }
});

loadCanvasBtn.addEventListener('click', handleLoadCanvasWords);
startBtn.addEventListener('click', startQuiz);
nextBtn.addEventListener('click', handleNextQuestion);
playAgainBtn.addEventListener('click', () => {
    summaryPanel.classList.add('hidden');
    setupPanel.classList.remove('hidden');
});