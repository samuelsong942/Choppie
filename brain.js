// Choppie brain: a rule-based question analyser that works offline on lessons.json.
// Steps: split the question, work out what kind it is, find the concept, gather the
// matching notes, then arrange them into an answer. It never writes facts of its own.

const STOP = new Set(('a about an and any are as at be been being between both briefly by can choppie could define definition describe detail did difference differences differentiate distinguish do does each explain explanation for from give had has have how i in into is it its kindly know list me mean meaning mention more my name need notes of on one or other our outline please question short should simple so some state summarise summarize summary teach tell than that the their them there these they thing this those to two three four five six understand us use used uses using was we were what when where which who whom why will with would you your ' +
  'compare comparison contrast versus vs example examples type types kind kinds function functions role roles importance important factor factors effect effects cause causes advantage advantages disadvantage disadvantages feature features characteristic characteristics property properties part parts method methods formula formulae calculate find work works happen happens quiz test revise topic form subject ' +
  'travel travels move moves occur occurs ni ya na kwa za wa la nini gani eleza maana taja toa mifano aina tofauti kati fafanua').split(' '));

// Everyday words students use, mapped to the words the notes use.
const SYNONYMS = {
  breathing: ['respiration', 'gaseous', 'exchange'], heredity: ['genetics'], powerhouse: ['mitochondria'],
  speed: ['velocity'], forest: ['forestry'], food: ['nutrition'], germ: ['pathogen'], sickness: ['disease'], illness: ['disease'],
  farm: ['agriculture'], trading: ['trade'], lcm: ['least', 'common', 'multiple'], gcd: ['greatest', 'common', 'divisor'],
  hcf: ['greatest', 'common', 'divisor'], ict: ['computer'], ram: ['memory'], pythagorean: ['pythagoras']
};

const LIST_KINDS = [
  ['function', /\b(functions?|roles?|what (?:does|do) .+ do)\b/i],
  ['type', /\b(types?|kinds?|classes|aina)\b/i],
  ['example', /\b(examples?|mifano)\b/i],
  ['use', /\b(uses|use of|used for|application)/i],
  ['importance', /\b(importance|why .+ important|significance|benefits?)\b/i],
  ['advantage', /\b(dis)?advantages?\b/i],
  ['factor', /\bfactors?\b/i],
  ['effect', /\b(effects?|results?|consequences?)\b/i],
  ['cause', /\b(causes?|reasons?)\b/i],
  ['feature', /\b(features?|characteristics?|properties|qualities)\b/i],
  ['part', /\b(parts?|components?|structure of|organelles?)\b/i],
  ['method', /\b(methods?|ways|steps|how to|procedure)\b/i]
];

const stem = (w) => w
  .replace(/ies$/, 'y')
  .replace(/(ch|sh|x|ss)es$/, '$1')
  .replace(/(?<=..[^siu])s$/, '')
  .replace(/^mitochondrion$/, 'mitochondria');
const raw = (text) => (String(text).toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) || []);
const keywords = (text) => raw(text).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
const has = (set, list) => list.filter((w) => set.has(w)).length;

// Edit distance with swapped letters counting as one mistake; stops above `max`.
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let two = [];
  let one = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], two[j - 2] + 1);
    }
    two = one;
    one = row;
  }
  return one[b.length];
}

export function createBrain(data) {
  const topics = data.curriculums.flatMap((c) => c.forms.flatMap((f) => f.subjects.flatMap((s) =>
    s.topics.filter((t) => !t.placeholder).map((t) => ({ ...t, subjectName: s.name, formName: f.name })))));

  const sections = topics.flatMap((t) => t.notes.map((n) => {
    const points = n.points.map((text) => {
      const colon = text.match(/^([^:.=]{2,45}):\s+(.+)$/);
      const is = text.match(/^(?:A |An |The )?([A-Za-z][A-Za-z '-]{1,40}?) (?:is|are|refers to|means) (.+)$/);
      const label = colon?.[1] || is?.[1] || '';
      return { text, label: new Set(keywords(label)), words: new Set(keywords(text)), defines: Boolean(colon || is) };
    });
    return {
      topic: t, heading: n.heading, points,
      title: new Set(keywords(t.title)),
      head: new Set([...keywords(n.heading), ...raw(n.heading).map(stem)]),
      body: new Set(points.flatMap((p) => [...p.words]))
    };
  }));

  const frequency = new Map();
  sections.forEach((s) => new Set([...s.title, ...s.head, ...s.body]).forEach((w) => frequency.set(w, (frequency.get(w) || 0) + 1)));
  // A word the notes never use counts heavily against a match.
  const rarity = (w) => Math.log(1 + sections.length / (frequency.get(w) || 1));
  const vocabulary = [...frequency.keys()].filter((w) => w.length > 3);

  function correct(word, fixes) {
    if (frequency.has(word) || SYNONYMS[word] || word.length < 4 || /\d/.test(word)) return word;
    const max = word.length > 5 ? 2 : 1;
    let best = null;
    for (const v of vocabulary) {
      if (v[0] !== word[0]) continue;
      const d = distance(word, v, max);
      if (d <= max && (!best || d < best.d || (d === best.d && frequency.get(v) > frequency.get(best.v)))) best = { v, d };
    }
    if (!best) return word;
    fixes.push(`${word} → ${best.v}`);
    return best.v;
  }

  function split(question) {
    return question
      .split(/\?+|;|\b(?:and also|also|then)\b|,?\s+and\s+(?=(?:what|why|how|when|where|who|list|give|explain|state|define|name|compare|differentiate|distinguish|summari[sz]e|describe|quiz)\b)/i)
      .map((s) => s.trim()).filter((s) => raw(s).length > 0).slice(0, 4);
  }

  function intentOf(text) {
    if (/\b(quiz|test) me\b|\bquiz (on|about)\b/i.test(text)) return { type: 'quiz' };
    if (/\b(differ\w*|distinguish|compare|contrast|versus|vs|tofauti)\b/i.test(text)) return { type: 'compare' };
    if (/\b(summar\w+|overview|revise|teach me)\b/i.test(text)) return { type: 'summary' };
    if (/\b(formula\w*|calculate|how do (you|i) find)\b/i.test(text)) return { type: 'formula' };
    const kind = LIST_KINDS.find(([, re]) => re.test(text));
    if (kind) return { type: 'list', kind: kind[0] };
    if (/^\s*why\b|\bhow (does|do|is|are)\b|\bexplain\b|\bdescribe\b/i.test(text)) return { type: 'explain' };
    if (/\b(what (is|are|was)|who (is|was)|define|definition|meaning|maana)\b/i.test(text)) return { type: 'define' };
    return { type: 'general' };
  }

  // Score one section for a set of concept words.
  function scoreSection(s, wanted, intent, hint) {
    let score = 0;
    let found = 0;
    let total = 0;
    for (const w of wanted) {
      const options = [w, ...(SYNONYMS[w] || []).map(stem)];
      const where = Math.max(...options.map((o) => Math.max(
        s.head.has(o) ? 4 : 0, s.points.some((p) => p.label.has(o)) ? 4 : 0, s.title.has(o) ? 3 : 0, s.body.has(o) ? 1.5 : 0)));
      const weight = Math.max(...options.map(rarity));
      total += weight;
      if (where) { found += weight; score += where * weight; }
    }
    if (!score) return { s, score: 0, cover: 0 };
    const cover = found / total;
    score *= cover * cover;
    // A topic named exactly after the concept is the best place to look.
    if (s.title.size && has(s.title, wanted) === s.title.size) score *= 1.5;
    if (has(s.title, wanted) === wanted.length) score *= 1.6;
    const head = s.heading.toLowerCase();
    if (intent.type === 'define' && /meaning|definition|maana|what is|law/.test(head)) score *= 1.5;
    if (intent.type === 'list' && head.includes(intent.kind)) score *= 1.8;
    if (intent.type === 'formula' && s.points.some((p) => /[=≈]/.test(p.text))) score *= 1.8;
    if (hint.subject && s.topic.subjectName === hint.subject) score *= 2;
    if (hint.form && s.topic.formName === hint.form) score *= 1.5;
    if (hint.topicId && s.topic.id === hint.topicId) score *= 1.2;
    return { s, score, cover };
  }

  const search = (wanted, intent, hint) => sections
    .map((s) => scoreSection(s, wanted, intent, hint))
    .filter((h) => h.score > 0).sort((a, b) => b.score - a.score);

  const source = (t) => `${t.subjectName}, ${t.formName}: ${t.title}`;
  const all = (s) => s.points.map((p) => p.text);

  // Keep only the lines about the concept when the section covers many things.
  function focus(section, wanted) {
    if (has(section.head, wanted) || (section.title.size && has(section.title, wanted) === wanted.length)) return all(section);
    const scored = section.points.map((p) => ({ p, n: has(p.label, wanted) * 3 + has(p.words, wanted) }));
    const top = Math.max(...scored.map((x) => x.n));
    return top ? scored.filter((x) => x.n === top).map((x) => x.p.text) : all(section);
  }

  function definitionOf(wanted, hits) {
    const lines = [];
    hits.slice(0, 25).forEach(({ s, score }) => s.points.forEach((p) => {
      if (!p.defines || !p.label.size) return;
      const match = has(p.label, wanted);
      if (match === wanted.length && p.label.size <= wanted.length + 1) lines.push({ s, p, rank: score + (p.label.size === wanted.length ? 100 : 0) });
    }));
    return lines.sort((a, b) => b.rank - a.rank)[0];
  }

  const block = (heading, points, topic) => ({ heading, points, source: source(topic), topicId: topic.id });
  const missing = (words) => ({
    note: `Your notes do not cover ${words.length ? `“${words.join(' ')}”` : 'that'} well enough for me to answer. Check the spelling, name the subject, or ask your teacher.`,
    blocks: [], confidence: 'none'
  });

  const findById = (id) => topics.find((t) => t.id === id);

  function answerPart(text, context) {
    if (/^\s*(hi|hello|hey|niaje|sasa|mambo|habari|thanks?|thank you|asante)\b[\s!.]*$/i.test(text)) {
      return { text, blocks: [], confidence: 'chat', note: 'Karibu. Ask me about any topic in your notes: define a term, compare two things, list types or uses, or ask for a summary.' };
    }
    const fixes = [];
    const intent = intentOf(text);
    const hint = { topicId: context.openTopicId };
    const lower = text.toLowerCase();
    const subject = [...new Set(topics.map((t) => t.subjectName))].find((n) => lower.includes(`in ${n.toLowerCase()}`));
    const form = text.match(/\bform\s*([1-4])\b/i);
    if (subject) hint.subject = subject;
    if (form) hint.form = `Form ${form[1]}`;

    let cleaned = text.replace(/\bform\s*[1-4]\b/ig, ' ');
    if (subject) cleaned = cleaned.replace(new RegExp(`\\bin ${subject}\\b`, 'i'), ' ');

    let sides = [];
    if (intent.type === 'compare') {
      sides = cleaned
        .replace(/^.*?\b(between|compare|contrast|differentiate|distinguish|kati ya)\b/i, ' ')
        .split(/\b(?:and|from|versus|vs\.?|with|na)\b/i)
        .map((part) => keywords(part).map((w) => correct(w, fixes))).filter((w) => w.length);
    }
    let wanted = [...new Set(intent.type === 'compare' && sides.length ? sides.flat() : keywords(cleaned).map((w) => correct(w, fixes)))];

    // "What are its uses?" refers to the previous concept.
    let followUp = false;
    if (context.concept?.length && (!wanted.length || /\b(it|its|they|them|their)\b/i.test(text))) {
      wanted = [...new Set([...context.concept, ...wanted])];
      followUp = true;
    }

    // Show the student their own words, not the shortened forms used for matching.
    const spoken = new Map(raw(text).map((w) => [stem(w), w]));
    const read = { type: intent.type, kind: intent.kind, concept: wanted.map((w) => spoken.get(w) || w).join(' '), fixes, followUp };
    if (!wanted.length) return { text, read, ...missing([]) };

    if (intent.type === 'compare' && sides.length >= 2) {
      const blocks = sides.slice(0, 2).map((side) => {
        const hits = search(side, { type: 'define' }, hint);
        if (!hits.length || hits[0].cover < 0.99) return null;
        const def = definitionOf(side, hits);
        const s = def?.s || hits[0].s;
        return block(side.join(' '), def && !has(s.head, side) ? [def.p.text] : focus(s, side), s.topic);
      });
      // Often one section already sets both side by side.
      const together = search(wanted, intent, hint).find((h) => h.cover > 0.99 && sides.every((side) => has(new Set([...h.s.head, ...h.s.body]), side)));
      if (together) return { text, read, blocks: [block(together.s.heading, all(together.s), together.s.topic)], confidence: 'strong', concept: wanted, topic: together.s.topic };
      if (blocks.some((b) => !b)) return { text, read, ...missing(sides[blocks.indexOf(null)]) };
      return { text, read, blocks, compare: true, confidence: 'strong', concept: wanted, topic: findById(blocks[0].topicId) };
    }

    const hits = search(wanted, intent, hint);
    if (!hits.length || hits[0].cover < 0.6) return { text, read, ...missing(read.concept.split(' ')) };
    const best = hits[0];
    const topic = best.s.topic;
    const confidence = best.cover > 0.99 ? 'strong' : 'partial';
    const done = (blocks, extra = {}) => ({ text, read, blocks, confidence, concept: wanted, topic, ...extra });

    if (intent.type === 'quiz') return done([], { note: `Ready when you are. The quiz for ${source(topic)} is below.`, quiz: true });
    if (intent.type === 'summary') return done([block(topic.title, [topic.summary.en], topic)]);
    if (intent.type === 'define') {
      const def = definitionOf(wanted, hits);
      if (def) return done([block(def.s.heading, [def.p.text], def.s.topic)], { topic: def.s.topic, confidence: 'strong' });
      if (best.s.title.size && has(best.s.title, wanted) === wanted.length) return done([block(topic.title, [topic.summary.en], topic)]);
    }
    if (intent.type === 'formula') {
      const lines = best.s.points.filter((p) => /[=≈]/.test(p.text)).map((p) => p.text);
      if (lines.length) return done([block(best.s.heading, lines, topic)], { note: 'Here is what the notes give. Put your own values into it; I do not do the calculation for you.' });
    }
    if (intent.type === 'list') {
      // "Functions of X" is often a single "X: does this" line.
      if (intent.kind === 'function') {
        const def = definitionOf(wanted, hits);
        if (def) return done([block(def.s.heading, [def.p.text], def.s.topic)], { topic: def.s.topic });
      }
      const match = hits.slice(0, 15).find((h) => h.s.heading.toLowerCase().includes(intent.kind) && h.cover >= best.cover);
      const s = match?.s || best.s;
      const blocks = [block(s.heading, focus(s, wanted), s.topic)];
      if (match || has(s.head, wanted) === wanted.length) return done(blocks, { topic: s.topic });
      blocks.push(block('Topic summary', [s.topic.summary.en], s.topic));
      return done(blocks, { topic: s.topic, confidence: 'partial', note: `The notes do not list this under “${intent.kind}”. These are the closest sections.` });
    }
    const blocks = [block(best.s.heading, focus(best.s, wanted), topic)];
    if (intent.type === 'explain' || intent.type === 'general') {
      hits.slice(1).filter((h) => h.s.topic.id === topic.id && h.cover >= best.cover && h.score > best.score * 0.35)
        .slice(0, 2).forEach((h) => blocks.push(block(h.s.heading, focus(h.s, wanted), topic)));
    }
    return done(blocks);
  }

  return {
    ask(question, context = {}) {
      let concept = context.concept;
      return split(question).map((part) => {
        const result = answerPart(part, { ...context, concept });
        if (result.concept) concept = result.concept;
        return result;
      });
    }
  };
}
