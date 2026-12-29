// Study tools: revise mistakes, flashcards, KCSE countdown, timetable, bookmarks and notes, streak calendar.
import { loadStudy, changeStudy, markStudied, recordAnswer, isoDay, daysUntil, streak, KCSE_2027 } from './study.js';

const $ = (sel) => document.querySelector(sel);
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (text, onclick, className = 'btn-compact') => el('button', { type: 'button', textContent: text, onclick, className });
const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const today = () => (new Date().getDay() + 6) % 7;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

let topics = () => [];
let openTopic = () => {};
let current = 'revise';

/* ----- Revise my mistakes ----- */
const missed = () => {
  const keys = loadStudy().mistakes;
  return topics().flatMap((t) => (t.quiz || []).filter((q) => keys[`${t.id}|${q.question}`]).map((q) => ({ t, q })));
};

function revise(box) {
  const list = missed();
  if (!list.length) {
    box.append(el('p', { textContent: 'Nothing to revise. Questions you get wrong in a quiz are collected here.' }));
    return;
  }
  const start = () => {
    const round = shuffle(missed()).slice(0, 10);
    let index = 0;
    let score = 0;
    const ask = () => {
      const { t, q } = round[index];
      const feedback = el('p', { className: 'quiz-explanation' });
      feedback.setAttribute('role', 'status');
      const next = button(index === round.length - 1 ? 'Finish' : 'Next question', () => {
        index++;
        if (index < round.length) ask();
        else box.replaceChildren(el('div', { className: 'quiz-card' },
          el('h3', { textContent: `You corrected ${score} of ${round.length}.` }),
          el('p', { textContent: `${plural(missed().length, 'question')} left to revise.` }),
          button('Done', render, 'btn-primary')));
      }, 'btn-primary');
      next.hidden = true;
      const options = q.options.map((text, i) => button(text, () => {
        const right = i === q.answerIndex;
        if (right) score++;
        recordAnswer(t.id, q.question, right);
        markStudied();
        options.forEach((o) => { o.disabled = true; });
        options[q.answerIndex].classList.add('correct');
        if (!right) options[i].classList.add('wrong');
        feedback.textContent = `${right ? 'Correct!' : 'Wrong.'} ${q.explanation}`;
        next.hidden = false;
      }, 'quiz-option'));
      box.replaceChildren(el('div', { className: 'quiz-card' },
        el('p', { className: 'muted', textContent: `${index + 1} of ${round.length}. ${t.subjectName}: ${t.title}` }),
        el('h3', { textContent: q.question }), ...options, feedback, next));
    };
    ask();
  };
  box.append(el('p', { textContent: `${plural(list.length, 'question')} to revise. A right answer removes it from the list.` }),
    button('Start revising', start, 'btn-primary'));
}

/* ----- Flashcards ----- */
// "Term: meaning" lines in the notes become cards; topics without any use their quiz answers.
function cardsFor(t) {
  const fromNotes = t.notes.flatMap((n) => n.points.map((p) => p.match(/^([^:.=]{2,45}):\s+(.{3,})$/)).filter(Boolean)
    .filter((m) => !/^(example|note)s?$/i.test(m[1])).map((m) => ({ front: m[1], back: m[2] })));
  return fromNotes.length >= 3 ? fromNotes
    : [...fromNotes, ...(t.quiz || []).map((q) => ({ front: q.question, back: q.options[q.answerIndex] }))];
}

const picked = { subject: '', topic: '' };

function flashcards(box) {
  const all = topics();
  const names = [...new Set(all.map((t) => `${t.subjectName}, ${t.formName}`))];
  const subject = el('select', {}, ...names.map((n) => el('option', { value: n, textContent: n })));
  const topic = el('select');
  const deck = el('div');
  const inSubject = () => all.filter((t) => `${t.subjectName}, ${t.formName}` === subject.value);

  const run = () => {
    picked.topic = topic.value;
    const t = all.find((x) => x.id === topic.value);
    if (!t) return;
    let queue = cardsFor(t);
    const total = queue.length;
    const show = () => {
      if (!queue.length) {
        deck.replaceChildren(el('p', { textContent: total ? `You know all ${total} cards.` : 'No cards for this topic.' }),
          ...(total ? [button('Go again', run, 'btn-primary')] : []));
        return;
      }
      const card = queue[0];
      const face = button(card.front, () => {
        const back = face.classList.toggle('flipped');
        face.textContent = back ? card.back : card.front;
        face.setAttribute('aria-label', `${back ? 'Answer' : 'Question'}: ${face.textContent}. Tap to flip.`);
      }, 'flashcard');
      deck.replaceChildren(
        el('p', { className: 'muted', textContent: `${queue.length} left of ${total}. Tap the card to flip it.` }), face,
        el('div', { className: 'row' },
          button('Show again', () => { queue = [...queue.slice(1), card]; show(); }),
          button('I know it', () => { queue = queue.slice(1); markStudied(); show(); }, 'btn-primary')));
    };
    show();
  };
  const fill = () => {
    picked.subject = subject.value;
    topic.replaceChildren(...inSubject().map((t) => el('option', { value: t.id, textContent: t.title })));
    if (inSubject().some((t) => t.id === picked.topic)) topic.value = picked.topic;
    run();
  };
  if (names.includes(picked.subject)) subject.value = picked.subject;
  subject.onchange = fill;
  topic.onchange = run;
  box.append(field('Subject', subject), field('Topic', topic), deck);
  fill();
}

const field = (label, control) => el('label', { className: 'field' }, el('span', { textContent: label }), control);

/* ----- KCSE countdown ----- */
export function countdownText() {
  const left = daysUntil(loadStudy().exam);
  return left > 0 ? `${plural(left, 'day')} to KCSE` : left === 0 ? 'KCSE starts today. All the best.' : '';
}

function countdown(box) {
  const { exam } = loadStudy();
  const left = daysUntil(exam);
  const date = el('input', { type: 'date', value: exam, onchange: () => {
    changeStudy((s) => { s.exam = date.value || KCSE_2027; });
    render();
  } });
  box.append(
    el('div', { className: 'countdown' },
      el('strong', { textContent: String(Math.max(left, 0)) }),
      el('span', { textContent: left > 0 ? `${left === 1 ? 'day' : 'days'} to go (${Math.floor(left / 7)} weeks)` : 'Set your next exam date below.' })),
    field('Exam start date', date),
    el('p', { className: 'muted', textContent: 'Starts on 8 November 2027, the KCSE date in the Ministry of Education calendar released in October 2026. Change it if the Ministry or your school gives a new date.' }));
}

/* ----- Study timetable ----- */
function timetable(box) {
  const { timetable: sessions } = loadStudy();
  const day = el('select', {}, ...DAYS.map((d, i) => el('option', { value: i, textContent: d })));
  day.value = today();
  const time = el('input', { type: 'time', required: true, value: '19:00' });
  const names = [...new Set(topics().map((t) => t.subjectName))];
  const subject = el('select', {}, ...names.map((n) => el('option', { textContent: n })));
  const minutes = el('select', {}, ...[30, 45, 60, 90, 120].map((m) => el('option', { value: m, textContent: `${m} minutes` })));
  box.append(el('form', { className: 'profile-form panel', onsubmit: (event) => {
    event.preventDefault();
    changeStudy((s) => s.timetable.push({ id: Date.now().toString(36), day: Number(day.value), time: time.value, subject: subject.value, minutes: Number(minutes.value), done: '' }));
    render();
  } }, field('Day', day), field('Start time', time), field('Subject', subject), field('Length', minutes),
  el('button', { type: 'submit', className: 'btn-primary', textContent: 'Add session' })));

  if (!sessions.length) box.append(el('p', { className: 'muted', textContent: 'No sessions yet. Add your first one above. Choppie does not send reminders, so check back here each day.' }));
  DAYS.forEach((name, d) => {
    const list = sessions.filter((s) => s.day === d).sort((a, b) => a.time.localeCompare(b.time));
    if (!list.length) return;
    box.append(el('h3', { textContent: d === today() ? `${name} (today)` : name }),
      el('ul', { className: 'topic-list' }, ...list.map((s) => {
        const done = d === today() && s.done === isoDay();
        return el('li', { className: done ? 'topic-item finished' : 'topic-item' },
          el('span', { textContent: `${s.time}  ${s.subject}, ${s.minutes} min${done ? '  ✓ Done' : ''}` }),
          el('div', { className: 'topic-actions' },
            ...(d === today() && !done ? [button('Mark done', () => {
              changeStudy((x) => { x.timetable.find((y) => y.id === s.id).done = isoDay(); });
              markStudied();
              render();
            })] : []),
            button('Remove', () => { changeStudy((x) => { x.timetable = x.timetable.filter((y) => y.id !== s.id); }); render(); })));
      })));
  });
}

/* ----- Bookmarks and notes ----- */
function saved(box) {
  const data = loadStudy();
  const list = topics().filter((t) => data.bookmarks.includes(t.id) || data.notes[t.id]);
  if (!list.length) {
    box.append(el('p', { textContent: 'Nothing saved yet. Open a lesson to bookmark it or write your own notes.' }));
    return;
  }
  box.append(el('ul', { className: 'topic-list' }, ...list.map((t) => el('li', { className: 'topic-item' },
    el('div', {},
      el('strong', { textContent: `${data.bookmarks.includes(t.id) ? '★ ' : ''}${t.title}` }),
      el('p', { className: 'muted', textContent: `${t.subjectName}, ${t.formName}` }),
      ...(data.notes[t.id] ? [el('p', { className: 'own-note', textContent: data.notes[t.id] })] : [])),
    button('Open lesson', () => openTopic(t, 'mode'))))));
}

/* ----- Bookmark button and notes box inside a lesson ----- */
export function renderLessonExtras(t) {
  const box = $('#lesson-extras');
  if (!t || t.placeholder) { box.replaceChildren(); return; }
  const data = loadStudy();
  const star = button('', () => {
    changeStudy((s) => {
      s.bookmarks = s.bookmarks.includes(t.id) ? s.bookmarks.filter((id) => id !== t.id) : [...s.bookmarks, t.id];
    });
    paint();
  });
  const paint = () => {
    const on = loadStudy().bookmarks.includes(t.id);
    star.textContent = on ? '★ Bookmarked' : '☆ Bookmark';
    star.setAttribute('aria-pressed', String(on));
  };
  const status = el('p', { className: 'muted' });
  status.setAttribute('role', 'status');
  const note = el('textarea', { rows: 4, maxLength: 4000, value: data.notes[t.id] || '', placeholder: 'Write what you want to remember about this topic.' });
  note.oninput = () => {
    const ok = changeStudy((s) => { if (note.value.trim()) s.notes[t.id] = note.value; else delete s.notes[t.id]; });
    status.textContent = ok ? 'Saved on this device.' : 'Could not save. Device storage may be full.';
  };
  paint();
  box.replaceChildren(star, field('My notes', note), status);
}

/* ----- Streak calendar (on the Progress screen) ----- */
let shown = 0; // months back or forward from this month

export function renderCalendar() {
  const box = $('#calendar');
  const studied = new Set(loadStudy().days);
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + shown, 1);
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const blanks = (first.getDay() + 6) % 7;
  const move = (by) => () => { shown += by; renderCalendar(); };
  const prev = button('Earlier', move(-1));
  const next = button('Later', move(1));
  next.disabled = shown >= 0;
  const cells = [
    ...DAYS.map((d) => el('span', { className: 'weekday', textContent: d.slice(0, 2) })),
    ...Array.from({ length: blanks }, () => el('span')),
    ...Array.from({ length }, (_, i) => {
      const date = isoDay(i, first);
      const cell = el('span', { className: `day${studied.has(date) ? ' studied' : ''}${date === isoDay() ? ' today' : ''}`, textContent: i + 1 });
      if (studied.has(date)) cell.setAttribute('aria-label', `${i + 1}, studied`);
      return cell;
    })
  ];
  box.replaceChildren(
    el('h2', { textContent: `Streak: ${plural(streak(), 'day')}` }),
    el('div', { className: 'calendar-head' }, prev, el('strong', { textContent: first.toLocaleDateString('en-KE', { month: 'long', year: 'numeric' }) }), next),
    el('div', { className: 'calendar' }, ...cells));
}

/* ----- The Study screen ----- */
const TOOLS = { revise: ['Revise', revise], cards: ['Flashcards', flashcards], countdown: ['KCSE countdown', countdown], timetable: ['Timetable', timetable], saved: ['Saved', saved] };

export function render() {
  const tabs = $('#tool-tabs');
  tabs.replaceChildren(...Object.entries(TOOLS).map(([id, [label]]) => {
    const b = button(label, () => { current = id; render(); }, 'chip');
    b.setAttribute('aria-pressed', String(id === current));
    return b;
  }));
  const box = el('div', { className: 'tool' });
  $('#tool-body').replaceChildren(box);
  TOOLS[current][1](box);
}

export function initTools(helpers) {
  ({ topics, openTopic } = helpers);
  $('#home-countdown').addEventListener('click', () => { current = 'countdown'; render(); });
}
