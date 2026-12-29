import { createBrain } from './brain.js';
import { currentAccount, applySettings, settings, setSetting, userKey, isLocked } from './account.js';
import { loadStudy, changeStudy, markStudied, recordAnswer, streak, isoDay } from './study.js';
import { initTools, render as renderTools, renderCalendar, renderLessonExtras, countdownText } from './tools.js';
import { initMenu, showLogin } from './menu.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// localStorage can throw (private mode, full storage), so every access is guarded.
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* keep running */ }
  }
};

/* =====================================================
   Speech engine (shared by Teacher, notes and Choppie AI)
   One utterance per sentence, so no onboundary events are needed.
   ===================================================== */
const synth = window.speechSynthesis;
let speechRun = 0;         // bumps on every cancel so old callbacks are ignored
let currentUtterance = null; // held so Chrome does not garbage-collect it mid-speech
let speechCleanup = null;

const splitSentences = (text) =>
  text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

function pickVoice(langs) {
  const voices = synth.getVoices();
  const norm = (v) => v.lang.replace('_', '-').toLowerCase();
  for (const lang of langs) {
    const match = voices.filter((v) => norm(v).startsWith(lang));
    const voice = match.find((v) => v.localService) || (navigator.onLine ? match[0] : null);
    if (voice) return voice;
  }
  return null;
}

function cancelSpeech() {
  speechRun++;
  synth?.cancel();
  const cleanup = speechCleanup;
  speechCleanup = null;
  cleanup?.();
}

function speak(sentences, { from = 0, rate = 1, langs = ['en-ke', 'en'], onSentence, onDone, onError, onCancel }) {
  cancelSpeech();
  if (!synth) { onError?.(); return; }
  const run = speechRun;
  speechCleanup = onCancel || null;
  const voice = pickVoice(langs);

  const next = (i) => {
    if (run !== speechRun) return;
    if (i >= sentences.length) { speechCleanup = null; onDone?.(); return; }
    const u = new SpeechSynthesisUtterance(sentences[i]);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else { u.lang = 'en-GB'; }
    u.rate = rate;
    u.onend = () => next(i + 1);
    u.onerror = () => {
      if (run !== speechRun) return;
      speechCleanup = null;
      onError?.();
    };
    currentUtterance = u;
    onSentence?.(i);
    synth.speak(u);
  };
  next(from);
}

/* =====================================================
   2. OFFLINE DATA & NAVIGATION
   ===================================================== */
const VIEWS = ['home', 'mode', 'quiz', 'ai', 'progress', 'explore'];
const state = { data: null, curriculum: '8-4-4', form: store.get(userKey('form'), currentAccount()?.form || 'form-1'), subject: null, topic: null };

const curriculum = () => state.data.curriculums.find((c) => c.id === state.curriculum);

function allTopics() {
  if (!state.data) return [];
  return state.data.curriculums.flatMap((c) =>
    c.forms.flatMap((f) =>
      f.subjects.flatMap((s) => s.topics.map((t) => ({ ...t, subjectName: s.name, formName: f.name })))));
}

function showView() {
  const name = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  stopNotes();
  mode.index = 0;
  highlight(-1);
  $$('.view').forEach((v) => {
    const active = v.id === `view-${name}`;
    v.hidden = !active;
    v.classList.toggle('active', active);
  });
  $$('.nav-link').forEach((a) => {
    const active = a.dataset.view === name;
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  if (name === 'progress') renderProgress();
  if (name === 'home' && state.data) renderHome();
  if (name === 'explore' && state.data) renderTools();
  window.scrollTo(0, 0);
}

function goTo(view) {
  if (location.hash === `#${view}`) showView();
  else location.hash = view;
}

function chip(label, pressed, onClick) {
  const b = el('button', { type: 'button', className: 'chip', textContent: label, onclick: onClick });
  b.setAttribute('aria-pressed', String(pressed));
  return b;
}

function renderHome() {
  $('#home-countdown').textContent = countdownText();
  $('#curriculum-picker').replaceChildren(...state.data.curriculums.map((c) => {
    const b = chip(c.name, c.id === state.curriculum, () => { state.curriculum = c.id; renderHome(); });
    if (c.comingSoon) {
      b.disabled = true;
      b.append(el('span', { className: 'badge', textContent: c.badge || 'Coming Soon' }));
    }
    return b;
  }));

  const forms = curriculum().forms;
  const form = forms.find((f) => f.id === state.form) || forms[0];
  $('#form-picker').replaceChildren(...forms.map((f) => chip(f.name, f === form, () => {
    state.form = f.id;
    state.subject = null;
    store.set(userKey('form'), f.id);
    renderHome();
  })));

  const scores = loadProgress().topics;
  $('#subject-grid').replaceChildren(...form.subjects.map((s) => {
    const b = chip(s.name, s.id === state.subject, () => {
      state.subject = s.id;
      renderHome();
      $('#topic-heading').scrollIntoView({ block: 'nearest' });
    });
    b.className = 'subject-card';
    const done = s.topics.filter((t) => scores[t.id]).length;
    b.append(el('small', { textContent: !s.topics.some((t) => !t.placeholder) ? 'Coming soon'
      : done ? `${done} of ${s.topics.length} finished (${Math.round((done / s.topics.length) * 100)}%)` : `${s.topics.length} topics` }));
    return b;
  }));

  const subject = form.subjects.find((s) => s.id === state.subject);
  $('#topic-heading').hidden = !subject;
  $('#topic-list').replaceChildren(...(subject?.topics || []).map((t) => {
    const item = { ...t, subjectName: subject.name, formName: form.name };
    const result = scores[t.id];
    return el('li', { className: result ? 'topic-item finished' : 'topic-item' },
      el('span', {}, t.title, ...(result ? [el('span', { className: 'done-mark', textContent: `✓ Finished, best ${result.best}%` })] : [])),
      el('div', { className: 'topic-actions' },
        el('button', { type: 'button', className: 'btn-compact btn-primary', textContent: 'Lesson', onclick: () => openTopic(item, 'mode') }),
        el('button', { type: 'button', className: 'btn-compact', textContent: 'Quiz', onclick: () => openTopic(item, 'quiz') })));
  }));
}

function setTopic(topic) {
  cancelSpeech();
  state.topic = topic;
  renderLesson();
  startQuiz();
}

function openTopic(topic, view) {
  setTopic(topic);
  if (!topic.placeholder) recordStudy(topic);
  goTo(view);
}

// Home search: every word must appear in the topic's title, subject or notes.
function initSearch() {
  const input = $('#search-input');
  input.addEventListener('input', () => {
    const terms = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const list = $('#search-results');
    if (input.value.trim().length < 2) {
      list.replaceChildren();
      $('#search-status').textContent = '';
      return;
    }
    const matches = allTopics().filter((t) => !t.placeholder).map((t) => {
      const lines = t.notes.flatMap((n) => [n.heading, ...n.points]);
      const title = t.title.toLowerCase();
      const text = [title, t.subjectName, t.formName, ...lines].join(' ').toLowerCase();
      if (!terms.every((w) => text.includes(w))) return null;
      return {
        t,
        rank: terms.filter((w) => title.includes(w)).length,
        line: lines.find((l) => terms.some((w) => l.toLowerCase().includes(w)))
      };
    }).filter(Boolean).sort((a, b) => b.rank - a.rank);

    $('#search-status').textContent = !matches.length ? 'No topics match. Try one word, such as “cell” or “trade”.'
      : matches.length > 8 ? `Showing 8 of ${matches.length} topics. Add a word to narrow it down.`
        : `${matches.length} ${matches.length === 1 ? 'topic' : 'topics'} found.`;
    list.replaceChildren(...matches.slice(0, 8).map(({ t, line }) => el('li', {},
      el('button', { type: 'button', className: 'result', onclick: () => openTopic(t, 'mode') },
        el('strong', { textContent: t.title }),
        el('small', { textContent: `${t.subjectName}, ${t.formName}` }),
        ...(line ? [el('span', { textContent: line })] : [])))));
  });
}

/* =====================================================
   3. TEACHER (listen-only Mwalimu) and notes reader
   ===================================================== */
const mode = { lang: 'en', rate: settings().rate, index: 0 };
const modeStatus = el('p', { className: 'muted' });
modeStatus.setAttribute('role', 'status');

function showPlaying(playing) {
  $('#tts-listen').textContent = playing ? 'Teacher is speaking' : 'Listen to Teacher';
  $('.player').classList.toggle('playing', playing);
}

function highlight(i) {
  $$('#summary-text .sentence').forEach((s, n) => s.classList.toggle('active', n === i));
  if (i >= 0) $$('#summary-text .sentence')[i]?.scrollIntoView({ block: 'nearest' });
}

function playMode(from = mode.index) {
  const sentences = $$('#summary-text .sentence').map((s) => s.textContent);
  if (!sentences.length) return;
  modeStatus.textContent = '';
  speak(sentences, {
    from,
    rate: mode.rate,
    langs: mode.lang === 'sheng' ? ['sw-ke', 'sw', 'en-ke', 'en'] : ['en-ke', 'en-gb', 'en'],
    onSentence: (i) => { mode.index = i; highlight(i); showPlaying(true); },
    onDone: () => { mode.index = 0; highlight(-1); showPlaying(false); },
    onCancel: () => showPlaying(false),
    onError: () => {
      showPlaying(false);
      modeStatus.textContent = 'Audio could not play. Check that a text-to-speech voice is installed on this device.';
    }
  });
}

// Pause cancels and remembers the sentence: speechSynthesis.pause() is unreliable on Android.
function pauseMode() { cancelSpeech(); }

function stopMode() {
  cancelSpeech();
  mode.index = 0;
  highlight(-1);
  highlight(-1);
}

// Notes reader: reads heading by heading and marks the line being spoken.
let notesItems = []; // { text, node }
let notesReading = false;

function markNote(node) {
  notesItems.forEach((item) => item.node.classList.toggle('reading', item.node === node));
  node?.scrollIntoView({ block: 'nearest' });
}

function notesIdle() {
  notesReading = false;
  markNote(null);
  $('#notes-stop').hidden = true;
  $('#notes-listen').textContent = 'Listen to notes';
}

function stopNotes() { cancelSpeech(); }

let notesPosition = 0;
function readNotes(items, from = 0) {
  if (!items.length) return;
  $('#notes-status').textContent = '';
  speak(items.map((i) => i.text), {
    from,
    rate: mode.rate,
    onSentence: (i) => {
      notesReading = items;
      notesPosition = i;
      markNote(items[i].node);
      $('#notes-stop').hidden = false;
      $('#notes-listen').textContent = 'Reading notes';
    },
    onDone: notesIdle,
    onCancel: notesIdle,
    onError: () => {
      notesIdle();
      $('#notes-status').textContent = 'Audio could not play. Check that a text-to-speech voice is installed on this device.';
    }
  });
}

// Spoken form of the symbols used in the notes.
const speakable = (text) => text.replace(/⇌/g, ' reversibly gives ').replace(/→/g, ' gives ').replace(/÷/g, ' divided by ').replace(/=/g, ' equals ').replace(/ x /g, ' times ').replace(/[.!?]?$/, '.');

function renderNotes(t) {
  notesItems = [];
  const item = (node, text) => { const entry = { node, text: speakable(text) }; notesItems.push(entry); return entry; };
  const sections = t.notes.map((n, index) => {
    const title = el('h3', { textContent: n.heading });
    const own = [item(title, n.heading)];
    const points = n.points.map((p) => {
      const node = el('li', { textContent: p });
      own.push(item(node, p));
      return node;
    });
    const button = el('button', { type: 'button', className: 'btn-compact btn-quiet', textContent: 'Listen', onclick: () => readNotes(own) });
    button.setAttribute('aria-label', `Listen to ${n.heading}`);
    const section = el('section', { className: 'note-section' }, el('div', { className: 'note-head' }, title, button), el('ul', {}, ...points));
    section.style.setProperty('--i', index);
    return section;
  });
  $('#notes-body').replaceChildren(...(sections.length ? sections : [el('p', { className: 'muted', textContent: 'Notes coming soon.' })]));
  $('.reader-bar').hidden = !sections.length;
}

function renderSummary() {
  stopMode();
  modeStatus.textContent = '';
  const text = state.topic?.summary?.[mode.lang] || '';
  const spans = splitSentences(text).flatMap((s) => [el('span', { className: 'sentence', textContent: s }), ' ']);
  $('#summary-text').replaceChildren(...(spans.length ? spans : ['Summary coming soon.']));
  $('.player').hidden = !spans.length;
}

function renderLesson() {
  const t = state.topic;
  $('#mode-empty').hidden = Boolean(t);
  $('#lesson-content').hidden = !t;
  if (!t) return;
  $('#mode-title').textContent = t.title;
  renderNotes(t);
  renderLessonExtras(t);
  renderSummary();
}

function selectTab(name) {
  if (name === 'notes') stopMode();
  else stopNotes();
  ['notes', 'mode'].forEach((n) => {
    $(`#tab-${n}`).setAttribute('aria-selected', String(n === name));
    $(`#panel-${n}`).hidden = n !== name;
  });
}

function pressOnly(buttons, chosen) {
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === chosen)));
}

const showSpeed = () => $$('[data-speed]').forEach((x) => x.setAttribute('aria-pressed', String(Number(x.dataset.speed) === mode.rate)));

function initMode() {
  showSpeed();
  document.addEventListener('settingschange', () => { mode.rate = settings().rate; showSpeed(); });
  $('.player').append(modeStatus);
  $('#tab-notes').onclick = () => selectTab('notes');
  $('#tab-mode').onclick = () => selectTab('mode');
  $$('[data-lang]').forEach((b) => b.onclick = () => {
    mode.lang = b.dataset.lang;
    pressOnly($$('[data-lang]'), b);
    renderSummary();
  });
  $$('[data-speed]').forEach((b) => b.onclick = () => {
    const resumeNotes = notesReading;
    const resumeTeacher = !resumeNotes && speechCleanup && $('.player').classList.contains('playing');
    mode.rate = Number(b.dataset.speed);
    showSpeed();
    setSetting('rate', mode.rate);
    if (resumeNotes) readNotes(resumeNotes, notesPosition);
    if (resumeTeacher) playMode();
  });
  $('#notes-listen').onclick = () => readNotes(notesItems);
  $('#notes-stop').onclick = stopNotes;
  $('#tts-listen').onclick = () => playMode(0);
  $('#tts-play').onclick = () => playMode();
  $('#tts-pause').onclick = pauseMode;
  $('#tts-stop').onclick = stopMode;
}

/* =====================================================
   4. QUIZ & PROGRESS DASHBOARD
   ===================================================== */
const PROGRESS_KEY = userKey('progress');
const loadProgress = () => ({ topics: {}, streak: 0, lastDay: null, last: null, ...store.get(PROGRESS_KEY, {}) });

// Local calendar date (not UTC), so the streak changes at midnight in Kenya.
function dayKey(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function recordStudy(topic, percent) {
  markStudied();
  const p = loadProgress();
  if (p.lastDay !== dayKey()) {
    p.streak = p.lastDay === dayKey(-1) ? p.streak + 1 : 1;
    p.lastDay = dayKey();
  }
  p.last = { id: topic.id, title: topic.title, form: topic.formName };
  if (percent !== undefined) {
    const old = p.topics[topic.id];
    p.topics[topic.id] = {
      subject: topic.subjectName,
      score: percent,
      best: Math.max(percent, old?.best || 0),
      attempts: (old?.attempts || 0) + 1
    };
  }
  store.set(PROGRESS_KEY, p);
}

function startQuiz() {
  const topic = state.topic;
  const questions = (topic?.quiz || []).slice(0, 10);
  const box = $('#quiz-container');
  $('#quiz-title').textContent = topic ? `Quiz: ${topic.title}` : 'Quiz';
  $('#quiz-empty').hidden = questions.length > 0;
  $('#quiz-empty').textContent = topic ? 'Quiz coming soon for this topic.' : 'Choose a topic on Home to take its quiz.';
  box.replaceChildren();
  if (!questions.length) return;

  let index = 0;
  let score = 0;

  const ask = () => {
    const item = questions[index];
    const feedback = el('p', { className: 'quiz-explanation' });
    feedback.setAttribute('role', 'status');
    const next = el('button', {
      type: 'button', className: 'btn-primary', hidden: true,
      textContent: index === questions.length - 1 ? 'See score' : 'Next question',
      onclick: () => { index++; index < questions.length ? ask() : finish(); }
    });
    const options = item.options.map((text, i) => el('button', {
      type: 'button', className: 'quiz-option', textContent: text,
      onclick: () => {
        const right = i === item.answerIndex;
        if (right) score++;
        recordAnswer(topic.id, item.question, right);
        options.forEach((o) => { o.disabled = true; });
        options[item.answerIndex].classList.add('correct');
        if (!right) options[i].classList.add('wrong');
        feedback.textContent = `${right ? 'Correct!' : 'Wrong.'} ${item.explanation}`;
        next.hidden = false;
      }
    }));
    box.replaceChildren(el('div', { className: 'quiz-card' },
      el('p', { className: 'muted', textContent: `Question ${index + 1} of ${questions.length}` }),
      el('h3', { textContent: item.question }),
      ...options, feedback, next));
  };

  const finish = () => {
    const percent = Math.round((score / questions.length) * 100);
    recordStudy(topic, percent);
    box.replaceChildren(el('div', { className: 'quiz-card' },
      el('h3', { textContent: `You scored ${score}/${questions.length} (${percent}%)` }),
      el('button', { type: 'button', className: 'btn-primary', textContent: 'Try again', onclick: startQuiz })));
  };

  ask();
}

function renderProgress() {
  renderCalendar();
  const p = loadProgress();
  const entries = Object.values(p.topics);
  const average = (list) => Math.round(list.reduce((a, b) => a + b, 0) / list.length);

  const bySubject = {};
  entries.forEach((e) => (bySubject[e.subject] ||= []).push(e.score));
  const ranked = Object.entries(bySubject)
    .map(([name, scores]) => ({ name, avg: average(scores) }))
    .sort((a, b) => b.avg - a.avg);
  const label = (s) => `${s.name} (${s.avg}%)`;

  $('#subject-progress-title').hidden = !ranked.length;
  $('#subject-progress').replaceChildren(...ranked.map((s) => {
    const fill = el('i');
    fill.style.width = `${s.avg}%`;
    return el('li', {}, el('span', { textContent: s.name }), el('span', { textContent: `${s.avg}%` }), el('b', {}, fill));
  }));

  $('#stat-completed').textContent = entries.length;
  $('#stat-average').textContent = entries.length ? `${average(entries.map((e) => e.score))}%` : '-';
  $('#stat-streak').textContent = `${streak()} ${streak() === 1 ? 'day' : 'days'}`;
  $('#stat-strongest').textContent = ranked.length ? label(ranked[0]) : '-';
  $('#stat-weakest').textContent = ranked.length > 1 ? label(ranked[ranked.length - 1]) : '-';
  $('#stat-last').textContent = p.last ? `${p.last.title} (${p.last.form})` : '-';
}

/* =====================================================
   5. ASK CHOPPIE AI (brain.js: answers only from lessons.json, works offline)
   ===================================================== */
let brain = null;
let concept = []; // what the last question was about, for follow-ups like "its uses"

const TYPE_NAMES = {
  define: 'a definition', list: 'a list', compare: 'a comparison', explain: 'an explanation',
  summary: 'a summary', formula: 'a formula', quiz: 'a quiz', general: 'information'
};

function listenButton(text) {
  const button = el('button', { type: 'button', className: 'btn-compact', textContent: 'Listen' });
  const reset = () => { button.textContent = 'Listen'; };
  button.onclick = () => {
    if (button.textContent === 'Stop') { cancelSpeech(); return; }
    speak(splitSentences(text), { onDone: reset, onCancel: reset, onError: reset });
    if (speechCleanup) button.textContent = 'Stop';
  };
  return button;
}

const findTopic = (id) => allTopics().find((t) => t.id === id);

function answerView(part, parts) {
  const box = el('div', { className: 'answer' });
  if (parts.length > 1) box.append(el('h3', { textContent: part.text }));
  if (part.read) {
    const { type, kind, concept: about, fixes, followUp } = part.read;
    const steps = [
      `You want ${type === 'list' ? `a list (${kind})` : TYPE_NAMES[type]}${about ? ` about “${about}”` : ''}.`,
      ...(fixes.length ? [`Spelling read as: ${fixes.join(', ')}.`] : []),
      ...(followUp ? ['I carried the subject over from your last question.'] : []),
      part.confidence === 'strong' ? 'Found a close match in your notes.'
        : part.confidence === 'partial' ? 'Found only a partial match, so check it against the lesson.' : 'Found no good match.'
    ];
    box.append(el('ol', { className: 'trace' }, ...steps.map((text, i) => {
      const step = el('li', { textContent: text });
      step.style.setProperty('--i', i);
      return step;
    })));
  }
  if (part.note) box.append(el('p', { className: part.confidence === 'chat' ? '' : 'notice', textContent: part.note }));
  if (part.blocks.length) {
    box.append(el('div', { className: part.compare ? 'compare' : 'blocks' }, ...part.blocks.map((b) =>
      el('section', {},
        el('h4', { textContent: b.heading }),
        b.points.length > 1 ? el('ul', {}, ...b.points.map((p) => el('li', { textContent: p }))) : el('p', { textContent: b.points[0] }),
        el('p', { className: 'source', textContent: b.source })))));
  }
  return box;
}

function askBrain(question) {
  if (!question || !brain) return;
  const parts = brain.ask(question, { concept, openTopicId: state.topic?.id });
  parts.forEach((p) => { if (p.concept) concept = p.concept; });

  const card = el('article', { className: 'ai-card' },
    el('p', { className: 'asked', textContent: question }), ...parts.map((p) => answerView(p, parts)));

  const spoken = parts.flatMap((p) => [p.note || '', ...p.blocks.flatMap((b) => [b.heading, ...b.points])])
    .filter(Boolean).map(speakable).join('\n');
  const actions = el('div', { className: 'ai-actions' }, listenButton(spoken));
  const found = parts.find((p) => p.topic);
  if (found) {
    const open = (view) => () => openTopic(findTopic(found.topic.id), view);
    actions.append(
      el('button', { type: 'button', className: 'btn-compact', textContent: 'Open lesson', onclick: open('mode') }),
      el('button', { type: 'button', className: 'btn-compact', textContent: 'Take quiz', onclick: open('quiz') }));
    if (!parts.some((p) => p.read?.type === 'summary')) {
      actions.append(el('button', { type: 'button', className: 'btn-compact', textContent: 'Summarise topic', onclick: () => askBrain(`Summarise ${found.topic.title}`) }));
    }
  }
  card.append(actions);
  $('#ai-responses').append(card);
  card.scrollIntoView({ block: 'start' });
}

function initAI() {
  const submit = (formSel, inputSel) => $(formSel).addEventListener('submit', (event) => {
    event.preventDefault();
    const question = $(inputSel).value.trim();
    if (!question || !brain) return;
    $(inputSel).value = '';
    if (formSel === '#home-ask') {
      goTo('ai');
      setTimeout(() => askBrain(question), 60);
    } else askBrain(question);
  });
  submit('#ai-form', '#ai-input');
  submit('#home-ask', '#home-input');
  $('#ai-suggestions').replaceChildren(...[
    'What is a cell?', 'Difference between weather and climate', 'Summarise photosynthesis', 'Types of business units'
  ].map((q) => el('button', { type: 'button', className: 'chip', textContent: q, onclick: () => askBrain(q) })));
}

/* =====================================================
   Startup
   ===================================================== */
// Carry a streak earned before the calendar existed into it.
function seedStreak() {
  const p = loadProgress();
  if (loadStudy().days.length || !p.lastDay || !p.streak) return;
  const [y, m, d] = p.lastDay.split('-').map(Number);
  changeStudy((s) => { s.days = Array.from({ length: p.streak }, (_, i) => isoDay(-i, new Date(y, m - 1, d))); });
}

async function init() {
  applySettings();
  if (!currentAccount() || isLocked()) {
    showLogin(Boolean(currentAccount()));
    registerWorker();
    return;
  }
  initMenu();
  initSearch();
  seedStreak();
  initTools({ topics: () => allTopics().filter((t) => !t.placeholder), openTopic });
  initMode();
  initAI();
  synth?.getVoices(); // start loading voices early
  window.addEventListener('hashchange', showView);
  window.addEventListener('pagehide', cancelSpeech);

  try {
    const res = await fetch('./lessons.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.data = await res.json();
    brain = createBrain(state.data);
    renderHome();
    const lastId = loadProgress().last?.id;
    const last = allTopics().find((t) => t.id === lastId);
    if (last) setTopic(last);
  } catch (error) {
    console.error(error);
    $('#subject-grid').replaceChildren(el('p', { textContent: 'Lessons could not load. Open the app from a web server or GitHub Pages, then try again.' }));
  }

  showView();
  registerWorker();
}

function registerWorker() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

init();
