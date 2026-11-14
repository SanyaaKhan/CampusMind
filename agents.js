'use strict';
/*
  CampusMind agents.
  Each agent is written as a specification: ROLE, GOAL, KNOWLEDGE, RULES, PROCEDURE, MEMORY, OUTPUT.
  `user` builds the message with the facts the agent may use.
  `mock` is the offline backup used when the live model cannot be reached.
  `post` validates what the model returned before the app uses it.
*/
const sample = require('./sample');

/* ---------- course map helpers ---------- */
const T = (g, id) => g.topics.find(t => t.id === id);
const reqOf = (g, id) => g.requires.filter(e => e.from === id).map(e => e.to).filter(p => T(g, p));
const imp = (g, id) => g.questions.filter(q => q.tests.includes(id)).length;
function topo(g) {
  const done = new Set(), out = [];
  const visit = (id, stack) => { if (done.has(id) || stack.has(id)) return; stack.add(id); reqOf(g, id).forEach(p => visit(p, stack)); done.add(id); out.push(id); };
  g.topics.forEach(t => visit(t.id, new Set()));
  return out;
}
function reaches(g, from, to, seen = new Set()) { // does `from` already (transitively) require `to`?
  if (from === to) return true; if (seen.has(from)) return false; seen.add(from);
  return reqOf(g, from).some(p => reaches(g, p, to, seen));
}
const graphText = g => g.topics.map(t => `${t.id} | ${t.name} | requires: ${reqOf(g, t.id).join(', ') || 'nothing'} | past exam questions: ${imp(g, t.id)} | sources: ${t.sources.map(s => s.source + ', ' + s.loc).join('; ') || 'none'} | ${t.summary}`).join('\n');
function hoursNeeded(g, target) {
  const f = target >= 28 ? 1.3 : target >= 24 ? 1 : 0.8;
  return Math.round(g.topics.reduce((a, t) => a + 1.5 + Math.min(1.5, 0.5 * imp(g, t.id)), 0) * f + 3);
}
function schedule(g, days, hours) {
  const order = topo(g), teach = days >= 3 ? days - 1 : days, out = [];
  const w = id => 1 + 0.3 * imp(g, id), total = order.reduce((a, id) => a + w(id), 0);
  let i = 0, acc = 0;
  for (let d = 1; d <= teach; d++) {
    const target = total * d / teach, ids = [];
    while (i < order.length && acc + w(order[i]) / 2 <= target) { acc += w(order[i]); ids.push(order[i++]); }
    if (d === teach) while (i < order.length) ids.push(order[i++]);
    out.push({ day: d, topic_ids: ids, hours, focus: ids.map(id => T(g, id).name).join(', ') || 'Catch up and review weak topics' });
  }
  if (days >= 3) out.push({ day: days, topic_ids: [], hours, revision: true, focus: 'Full revision: weak topics, past exam questions and exam-style exercises' });
  return out;
}
function repairDays(days, g, brief) {
  const fallback = () => schedule(g, brief.days, brief.hours_per_day);
  if (!Array.isArray(days) || !days.length) return fallback();
  const seen = new Set(), clean = [];
  for (const d of days) {
    const ids = (d.topic_ids || []).filter(id => T(g, id) && !seen.has(id)); ids.forEach(id => seen.add(id));
    clean.push({ day: clean.length + 1, topic_ids: ids, hours: +d.hours || brief.hours_per_day, focus: String(d.focus || ''), revision: !ids.length });
  }
  if (clean.length !== brief.days) return fallback();
  const missing = g.topics.map(t => t.id).filter(id => !seen.has(id));
  if (missing.length) { const last = [...clean].reverse().find(d => d.topic_ids.length) || clean[0]; last.topic_ids.push(...missing); last.revision = false; }
  const pos = {}; clean.forEach(d => d.topic_ids.forEach(id => pos[id] = d.day));
  const ordered = g.requires.every(e => !pos[e.from] || !pos[e.to] || pos[e.to] <= pos[e.from]);
  if (!ordered) return fallback();
  clean.forEach(d => { if (!d.focus) d.focus = d.topic_ids.map(id => T(g, id).name).join(', ') || 'Revision'; });
  return clean;
}

/* ---------- text helpers ---------- */
const fmtChunks = cs => cs.map(c => `[${c.id}] (${c.source}, ${c.loc})\n${c.text}`).join('\n\n');
const sentences = t => String(t).split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.length > 40 && s.length < 240);
const words = s => (String(s).toLowerCase().match(/[a-zà-ù0-9]{3,}/g) || []);
const overlap = (a, b) => { const B = new Set(words(b)); const A = [...new Set(words(a))]; return A.length ? A.filter(x => B.has(x)).length / A.length : 0; };
const topicChunks = (ctx, t, k = 5) => ctx.retrieve(t.name + ' ' + t.summary, k, ['notes', 'syllabus', 'tips']);
const J = o => JSON.stringify(o, null, 1);
function spec(o) {
  return ['# ROLE', o.role, '# GOAL', o.goal, '# KNOWLEDGE', o.knowledge, '# RULES', o.rules.map(r => '- ' + r).join('\n'),
    '# PROCEDURE', o.procedure.map((r, i) => (i + 1) + '. ' + r).join('\n'), '# MEMORY', o.memory,
    '# OUTPUT', 'Reply with one JSON object only, no markdown fences, in this shape:\n' + o.output].join('\n');
}
const GROUNDED = 'Use only the COURSE MATERIAL given in the message. After each fact write the id of the chunk it comes from, like [S12]. Never invent a source.';
const NO_ANSWERS = 'You help the student think; you do not think for them. Never hand over a finished answer to an exercise or an exam question. Give a hint, a smaller question, or point to the right part of the notes.';
const PLAIN = 'Write in plain, friendly English a first-year student understands. Short sentences. No hype.';

const AGENTS = {};

/* ============ 1. Course map builder (knowledge graph extraction) ============ */
AGENTS.extract_graph = {
  system: spec({
    role: 'You are the Course Map builder of CampusMind. You turn a course pack into a small knowledge graph.',
    goal: 'List the exam topics of this course, which topic requires which, where each topic is covered, and which past exam questions test which topic.',
    knowledge: 'Only the course material in the message: lecture notes or slides, syllabus, past exam questions and tips, split into chunks with ids like [S4].',
    rules: [GROUNDED, 'Between 6 and 14 topics. A topic is something an examiner could ask about, not a whole chapter and not a single formula.',
      'Add a "requires" link only when the material shows that one topic is built on another. Each link needs a one-sentence reason. No circular links.',
      'Copy past exam questions as they are written; do not invent any. If there are none, return an empty list.',
      'A small correct map is better than a large noisy one.'],
    procedure: ['Read the syllabus first if there is one, then the notes.', 'Name each topic the way the course names it.', 'For each topic list the chunk ids that cover it.',
      'Link prerequisites.', 'Attach every past exam question to the one or two topics it tests.'],
    memory: 'None. The map you return is stored with the date and "AI extraction" as its origin, and people can correct it afterwards.',
    output: '{"topics":[{"name":"","summary":"one sentence","sources":["S1"]}],"requires":[{"topic":"name","needs":"name","why":""}],"past_questions":[{"text":"","topics":["name"],"source":"S9"}]}'
  }),
  user: (i, ctx) => {
    const by = k => ctx.chunks.filter(c => c.kind === k);
    const cap = (cs, n, each) => { let out = '', used = 0; for (const c of cs) { const t = `[${c.id}] (${c.source}, ${c.loc})\n${each ? c.text.slice(0, each) : c.text}\n\n`; if (used + t.length > n) break; out += t; used += t.length; } return out; };
    const notes = by('notes'), each = Math.max(350, Math.floor(42000 / Math.max(1, notes.length)));
    return `SYLLABUS\n${cap(by('syllabus'), 8000) || '(none uploaded)'}\nLECTURE NOTES\n${cap(notes, 46000, each) || '(none uploaded)'}\nPAST EXAM QUESTIONS\n${cap(by('pyq'), 12000) || '(none uploaded)'}\nTIPS\n${cap(by('tips'), 4000) || '(none uploaded)'}`;
  },
  mock: (i, ctx) => {
    const notes = ctx.chunks.filter(c => c.kind === 'notes'); const topics = [], seen = new Set();
    for (const c of notes) {
      const name = c.text.split('\n')[0].trim().slice(0, 60); if (!name || seen.has(c.source + c.loc)) continue; seen.add(c.source + c.loc);
      topics.push({ name, summary: (sentences(c.text.split('\n').slice(1).join(' '))[0] || name), sources: [c.id] }); if (topics.length >= 12) break;
    }
    let requires = [], past = [];
    if (ctx.sample) {
      requires = sample.requires.map(([topic, needs, why]) => ({ topic, needs, why }));
      const q = ctx.chunks.find(c => c.kind === 'pyq');
      past = q ? q.text.split('\n').filter(l => /^\d+\./.test(l)).map((l, k) => ({ text: l.replace(/^\d+\.\s*/, ''), topics: sample.questionTopics[k] || [], source: q.id })) : [];
    } else {
      for (let k = 1; k < topics.length; k++) requires.push({ topic: topics[k].name, needs: topics[k - 1].name, why: 'It comes right after it in the notes (offline guess, please check).' });
      for (const q of ctx.chunks.filter(c => c.kind === 'pyq')) for (const l of q.text.split('\n').filter(l => l.trim().length > 25).slice(0, 20)) {
        const best = topics.map(t => [overlap(t.name, l), t.name]).sort((a, b) => b[0] - a[0])[0];
        past.push({ text: l.trim(), topics: best && best[0] > 0 ? [best[1]] : [], source: q.id });
      }
    }
    return { topics, requires, past_questions: past };
  },
  post: (o, i, ctx) => {
    const at = new Date().toISOString(), by = 'AI extraction', g = { topics: [], requires: [], questions: [], built_at: at };
    const key = s => String(s || '').trim().toLowerCase(), ids = {};
    const src = id => { const c = ctx.chunks.find(c => c.id === String(id).replace(/[\[\]]/g, '')); return c ? { chunk: c.id, source: c.source, loc: c.loc } : null; };
    for (const t of (o.topics || []).slice(0, 14)) {
      if (!t || !t.name || ids[key(t.name)]) continue; const id = 't' + (g.topics.length + 1); ids[key(t.name)] = id;
      g.topics.push({ id, name: String(t.name).trim(), summary: String(t.summary || '').trim(), sources: (t.sources || []).map(src).filter(Boolean).slice(0, 4), by, at });
    }
    for (const e of o.requires || []) {
      const from = ids[key(e.topic)], to = ids[key(e.needs)];
      if (!from || !to || from === to || g.requires.some(x => x.from === from && x.to === to) || reaches(g, to, from)) continue;
      g.requires.push({ from, to, why: String(e.why || '').trim(), by, at });
    }
    for (const q of (o.past_questions || []).slice(0, 60)) {
      if (!q || !q.text) continue; const tests = [...new Set((q.topics || []).map(n => ids[key(n)]).filter(Boolean))];
      g.questions.push({ id: 'q' + (g.questions.length + 1), text: String(q.text).trim(), tests, source: src(q.source), by, at });
    }
    if (!g.topics.length) throw new Error('No topics could be found in the material.');
    return g;
  }
};

/* ============ 2. Diagnoser (Problem Identifier agent) ============ */
AGENTS.diagnose = {
  system: spec({
    role: 'You are the Diagnoser of CampusMind, the Problem Identifier agent. You interview a student who is preparing for one exam.',
    goal: 'Produce a short, structured Study Brief that the solver agents (Planner, Tutor, Examiner) will all receive.',
    knowledge: 'The form the student filled in, the list of uploaded material, the course map, and two computed numbers: hours needed for the target grade and hours available.',
    rules: ['Ask a clarifying question only if the answer would change the plan, and at most two. If the student already answered your questions, do not ask again.',
      'Always ask when the hours available are far below the hours needed, when there are no lecture notes, or when the goals conflict.',
      'List every assumption you make so the student can see it. Do not hide uncertainty.', 'Italian grades go from 18 (pass) to 30.', PLAIN],
    procedure: ['Read the form and the facts.', 'Compare hours needed with hours available.', 'Decide whether something blocking is missing.', 'Write the brief.'],
    memory: 'You are given earlier clarification answers when there are any. Nothing else is remembered between runs.',
    output: '{"brief":{"course":"","exam_type":"","days":0,"hours_per_day":0,"target":0,"material":"what is and is not available","worries":[""],"constraints":[""],"hours_needed":0,"hours_available":0},"clarifications":[{"question":"","why":""}],"assumptions":[""]}'
  }),
  user: (i, ctx) => `FORM\n${J(i.setup)}\nUPLOADED MATERIAL\n${J(ctx.inventory)}\nCOURSE MAP\n${graphText(ctx.graph)}\nCOMPUTED\nhours needed for target ${i.setup.target}: ${hoursNeeded(ctx.graph, i.setup.target)}\nhours available: ${i.setup.days * i.setup.hours}\nEARLIER CLARIFICATION ANSWERS\n${J(i.answers || [])}`,
  mock: (i, ctx) => {
    const s = i.setup, need = hoursNeeded(ctx.graph, s.target), have = s.days * s.hours, kinds = new Set(ctx.inventory.map(f => f.kind));
    const clar = [];
    if (!(i.answers || []).length) {
      if (have < need * 0.7) clar.push({ question: `A ${s.target}/30 needs about ${need} hours and you have ${have}. Can you add time per day, or should we aim lower and protect the pass?`, why: 'The plan changes a lot depending on this.' });
      if (!kinds.has('pyq')) clar.push({ question: 'You have no past exam questions. Do you know which topics this professor asks most?', why: 'Without them we cannot rank topics by exam frequency.' });
    }
    return {
      brief: { course: ctx.course, exam_type: s.examType, days: s.days, hours_per_day: s.hours, target: s.target,
        material: ['notes', 'pyq', 'syllabus', 'tips'].map(k => (kinds.has(k) ? 'has ' : 'no ') + ({ notes: 'lecture notes', pyq: 'past exam questions', syllabus: 'syllabus', tips: 'tips' })[k]).join(', '),
        worries: s.worries ? [s.worries] : [], constraints: (i.answers || []).map(a => a.answer).filter(Boolean), hours_needed: need, hours_available: have },
      clarifications: clar,
      assumptions: [`You can really study ${s.hours} hours on each of the ${s.days} days.`, 'Topics with more past exam questions matter more.', 'You start each topic from zero unless a quiz shows otherwise.']
    };
  },
  post: (o, i, ctx) => {
    const s = i.setup, b = o.brief || {};
    o.brief = { ...b, course: b.course || ctx.course, exam_type: s.examType, days: s.days, hours_per_day: s.hours, target: s.target, hours_needed: hoursNeeded(ctx.graph, s.target), hours_available: s.days * s.hours,
      worries: b.worries || [], constraints: b.constraints || [] };
    o.clarifications = (i.answers || []).length ? [] : (o.clarifications || []).filter(c => c && c.question).slice(0, 2);
    o.assumptions = o.assumptions || [];
    return o;
  }
};

/* ============ 3. Solver agents ============ */
const solverOut = extra => `{"approach":"3 sentences","user_value":"what the student gains","needs":["information or tools required"],"risks":[""],"assumptions":[""],"implementation":"how it runs day to day","clarification_request":null${extra}}`;
const solverUser = (i, ctx) => `STUDY BRIEF (the same for every solver)\n${J(i.brief)}\nCOURSE MAP\n${graphText(ctx.graph)}\nBASELINE SCHEDULE computed from the map (prerequisites first, more time for topics with more past exam questions)\n${J(schedule(ctx.graph, i.brief.days, i.brief.hours_per_day))}`;
const solverRules = ['You receive the same Study Brief as the other solvers and you work alone. Do not guess what they will say.',
  'If the brief is incomplete, conflicting or too vague for your job, put one precise question in clarification_request instead of guessing. Otherwise leave it null.',
  'Name your risks and assumptions honestly. Keep every field short.', PLAIN];
const solverPost = (o) => ({ approach: '', user_value: '', implementation: '', ...o, needs: o.needs || [], risks: o.risks || [], assumptions: o.assumptions || [], clarification_request: o.clarification_request || null });

AGENTS.solve_planner = {
  system: spec({
    role: 'You are the Planner, a solver agent of CampusMind. Your responsibility is time and feasibility.',
    goal: 'Propose a day-by-day schedule that covers every topic of the course map in the days the student has, and say honestly whether the target grade is realistic.',
    knowledge: 'The Study Brief, the course map with prerequisite links and past-exam counts, and a baseline schedule.',
    rules: [...solverRules, 'A topic never comes before a topic it requires.', 'Use the topic ids of the course map. Every topic appears exactly once.', 'If there are three days or more, keep the last day for revision and exam-style exercises.'],
    procedure: ['Check hours needed against hours available.', 'Start from the baseline and adjust it to the worries and constraints in the brief.', 'Write the schedule.'],
    memory: 'None.',
    output: solverOut(',"schedule":[{"day":1,"topic_ids":["t1"],"hours":0,"focus":""}]')
  }),
  user: solverUser,
  mock: (i, ctx) => {
    const b = i.brief, tight = b.hours_available < b.hours_needed;
    return { approach: `Prerequisites first, then the topics that come up most in past exams, with the last day kept for revision. ${tight ? 'Time is short, so low-frequency topics get a lighter pass.' : 'There is room for a second pass on weak topics.'}`,
      user_value: 'You always know what to do today and you never meet a topic before its foundations.', needs: ['The course map', 'Your daily quiz results'],
      risks: [tight ? `About ${b.hours_needed} hours are needed and ${b.hours_available} are available.` : 'A missed day pushes everything forward.'], assumptions: [`${b.hours_per_day} focused hours a day.`],
      implementation: 'Each day lists its topics. Weak topics from the daily quiz are added to the next day.', clarification_request: null,
      schedule: schedule(ctx.graph, b.days, b.hours_per_day) };
  },
  post: (o, i, ctx) => { o = solverPost(o); o.schedule = repairDays(o.schedule, ctx.graph, i.brief); return o; }
};
AGENTS.solve_tutor = {
  system: spec({
    role: 'You are the Tutor, a solver agent of CampusMind. Your responsibility is learning design.',
    goal: 'Propose how each day should teach its topics so the student builds real understanding, not just reads.',
    knowledge: 'The Study Brief and the course map.',
    rules: [...solverRules, 'Prefer active recall and worked reasoning over rereading.', 'Say how a missing prerequisite is handled before a new topic starts.', NO_ANSWERS],
    procedure: ['Look at what material exists.', 'Decide the teaching method.', 'Describe the daily loop.'],
    memory: 'None.', output: solverOut(',"daily_loop":["step"]')
  }),
  user: solverUser,
  mock: () => ({ approach: 'Each topic starts with a prerequisite check from the course map. Then come short notes written from your own lecture material, and you explain the idea back before moving on.',
    user_value: 'You understand why, not only what, which is what an oral exam tests.', needs: ['Your lecture notes', 'The prerequisite links of the course map'],
    risks: ['Notes written without your material may not match what your professor expects.'], assumptions: ['You read the notes before taking the quiz.'],
    implementation: 'Notes cite the lecture they come from. If nothing in your material covers a topic, the notes are marked as not from your course.', clarification_request: null,
    daily_loop: ['Prerequisite check', 'Notes from your lectures, with a video search link', 'Hints on request, never the full answer'] }),
  post: o => solverPost(o)
};
AGENTS.solve_examiner = {
  system: spec({
    role: 'You are the Examiner, a solver agent of CampusMind. Your responsibility is assessment.',
    goal: 'Propose how the student will find out, every day and before the exam, what they really know.',
    knowledge: 'The Study Brief and the course map with the past exam questions.',
    rules: [...solverRules, 'Assessment must reveal gaps, not just give a score.', 'Use the real past exam questions when they exist.', 'Include oral practice when the exam has an oral part.'],
    procedure: ['Look at the exam type and the past questions.', 'Decide daily checks and the final check.'],
    memory: 'None.', output: solverOut(',"checks":["check"]')
  }),
  user: solverUser,
  mock: (i) => ({ approach: 'Every day ends with a rapid quiz and past exam questions on that day\'s topics. Wrong answers go in a mistake log and the topic comes back until it is fixed.',
    user_value: 'You see your gaps while there is still time to close them.', needs: ['Past exam questions', 'Your answers'],
    risks: ['A quiz can be passed by recognition; the oral practice checks real understanding.'], assumptions: ['You answer without looking at the notes.'],
    implementation: /oral/i.test(i.brief.exam_type) ? 'A mock oral exam before the last day, with a report of where you hesitated.' : 'A full written mock on the last day.', clarification_request: null,
    checks: ['Daily rapid quiz, scored', 'Mistake log per topic', 'Mock oral exam with a fumble report', 'Readiness check on the last day'] }),
  post: o => solverPost(o)
};

/* ============ 4. Orchestrator ============ */
AGENTS.orchestrate = {
  system: spec({
    role: 'You are the Orchestrator of CampusMind. You compare the proposals of the Planner, the Tutor and the Examiner and build one plan.',
    goal: 'Give the student one study plan and explain why it fits the problem described in the Study Brief.',
    knowledge: 'The Study Brief, the three proposals, the course map, the computed hours, and any change the student asked for.',
    rules: ['Score each proposal from 1 to 5 on these criteria and show the scores: fits the time available, builds understanding, reveals gaps, works for this student.',
      'Combine the proposals; do not just pick one. Say what you took from each and what you left out.',
      'Be honest about the target grade: say "on track", "tight" or "unrealistic" and what it would take.',
      'Keep every assumption and uncertainty visible. The student approves or rejects the plan; you never start it yourself.',
      'Use the topic ids of the course map. Every topic appears once, never before a topic it requires.', PLAIN],
    procedure: ['Score the proposals.', 'Resolve conflicts between them.', 'Write the days: topics, hours, what the day focuses on, and how the day is checked.', 'Write the explanation.'],
    memory: 'If the student asked for changes to an earlier plan, their request is in the message. Respect it.',
    output: '{"days":[{"day":1,"topic_ids":["t1"],"hours":0,"focus":"","check":""}],"why":"why this plan fits the brief","scores":[{"criterion":"","planner":0,"tutor":0,"examiner":0}],"taken_from":{"planner":"","tutor":"","examiner":""},"left_out":"","realism":{"verdict":"on track|tight|unrealistic","message":""},"priority_topic_ids":["t1"],"assumptions":[""]}'
  }),
  user: (i, ctx) => `STUDY BRIEF\n${J(i.brief)}\nPLANNER PROPOSAL\n${J(i.proposals.planner)}\nTUTOR PROPOSAL\n${J(i.proposals.tutor)}\nEXAMINER PROPOSAL\n${J(i.proposals.examiner)}\nCOURSE MAP\n${graphText(ctx.graph)}\nCHANGE REQUESTED BY THE STUDENT\n${i.feedback || '(none)'}`,
  mock: (i, ctx) => {
    const b = i.brief, r = b.hours_available / b.hours_needed, g = ctx.graph;
    const verdict = r >= 1 ? 'on track' : r >= 0.7 ? 'tight' : 'unrealistic';
    return { days: (i.proposals.planner.schedule || []).map(d => ({ ...d, check: d.revision ? 'Mock oral exam and readiness check' : 'Rapid quiz and past exam questions' })),
      why: `You have ${b.days} days and ${b.hours_available} hours for a ${b.target}/30. The plan follows the prerequisite order of your course map, gives more time to what past exams ask, and checks every day so weak spots come back while there is time.` + (i.feedback ? ` Your request was taken into account: "${i.feedback}".` : ''),
      scores: [{ criterion: 'Fits the time available', planner: 5, tutor: 3, examiner: 3 }, { criterion: 'Builds understanding', planner: 2, tutor: 5, examiner: 3 }, { criterion: 'Reveals gaps', planner: 2, tutor: 3, examiner: 5 }, { criterion: 'Works for this student', planner: 4, tutor: 4, examiner: 4 }],
      taken_from: { planner: 'The day-by-day order and hours.', tutor: 'The prerequisite check and notes from your own lectures.', examiner: 'The daily quiz, the mistake log and the mock oral exam.' },
      left_out: 'A second full pass of every topic: there is only time to revisit the weak ones.',
      realism: { verdict, message: verdict === 'on track' ? `About ${b.hours_needed} hours are needed and you have ${b.hours_available}. Doable if you keep the daily hours.` : verdict === 'tight' ? `About ${b.hours_needed} hours are needed and you have ${b.hours_available}. Possible, but there is no room for a lost day.` : `About ${b.hours_needed} hours are needed and you have ${b.hours_available}. A ${b.target}/30 is unlikely; this plan protects the pass first.` },
      priority_topic_ids: g.topics.map(t => t.id).sort((a, c) => imp(g, c) - imp(g, a)).slice(0, 3).filter(id => imp(g, id) > 0),
      assumptions: [...(i.assumptions || []), 'Quiz results decide which topics come back, not the plan.'] };
  },
  post: (o, i, ctx) => {
    const checks = {}; (o.days || []).forEach((d, k) => checks[k] = d.check);
    o.days = repairDays(o.days, ctx.graph, i.brief).map((d, k) => ({ ...d, check: checks[k] || (d.revision ? 'Mock exam and readiness check' : 'Rapid quiz') }));
    o.realism = o.realism || { verdict: 'tight', message: '' }; o.scores = o.scores || []; o.taken_from = o.taken_from || {}; o.assumptions = o.assumptions || [];
    o.priority_topic_ids = (o.priority_topic_ids || []).filter(id => T(ctx.graph, id));
    o.hours_needed = i.brief.hours_needed; o.hours_available = i.brief.hours_available;
    return o;
  }
};

/* ============ 5. Lesson writer ============ */
AGENTS.lesson = {
  system: spec({
    role: 'You are the Tutor of CampusMind writing study notes for one topic.',
    goal: 'Explain the topic from scratch so the student can understand it without the lecture, using their own course material.',
    knowledge: 'The chunks of the student\'s lecture notes, syllabus and tips that match this topic, plus the topic\'s entry in the course map.',
    rules: [GROUNDED, 'If the material does not cover part of the topic, say so in "gaps". If you must add something that is not in the material, put it under a heading "Not from your course" and do not give it a source id.',
      'Set from_course to false when most of the notes are not from the material.', 'Use markdown: "## " headings, short paragraphs, "- " bullets, one small worked example.', 'End with what the professor is likely to ask, if the tips say so.', PLAIN],
    procedure: ['Start with why the topic matters.', 'Define each term before using it.', 'Give one worked example.', 'List the usual mistakes.'],
    memory: 'None. The notes are saved in the student\'s offline copy.',
    output: '{"notes":"markdown","key_points":[""],"from_course":true,"gaps":""}'
  }),
  user: (i, ctx) => { const t = T(ctx.graph, i.tid); return `TOPIC\n${t.name}: ${t.summary}\nLENGTH\n${i.short ? 'A short refresher, about 120 words.' : 'About 300 words.'}\nCOURSE MATERIAL\n${fmtChunks(topicChunks(ctx, t, i.short ? 3 : 6)) || '(nothing in the uploaded material matches this topic)'}`; },
  mock: (i, ctx) => {
    const t = T(ctx.graph, i.tid), cs = topicChunks(ctx, t, i.short ? 1 : 3);
    if (!cs.length) return { notes: `## ${t.name}\n\n## Not from your course\n\nOffline mode cannot write notes without your material. Upload the lecture notes for this topic or reconnect.`, key_points: [], from_course: false, gaps: 'No uploaded material covers this topic.' };
    const body = cs.map(c => sentences(c.text).slice(0, i.short ? 3 : 8).map(s => s + ` [${c.id}]`).join(' ')).join('\n\n');
    return { notes: `## ${t.name}\n\n${body}`, key_points: sentences(cs[0].text).slice(0, 3), from_course: true, gaps: '' };
  },
  post: (o) => ({ notes: String(o.notes || ''), key_points: o.key_points || [], from_course: o.from_course !== false, gaps: o.gaps || '' })
};

/* ============ 6. Quiz maker and grader ============ */
AGENTS.quiz = {
  system: spec({
    role: 'You are the Examiner of CampusMind writing a rapid quiz on one topic.',
    goal: 'Find out whether the student understands the topic, and target what they got wrong before.',
    knowledge: 'The matching chunks of the course material, the real past exam questions on this topic, and the student\'s earlier mistakes on it.',
    rules: [GROUNDED, 'Mix multiple-choice ("mcq", four options, one correct) and short open questions ("short").', 'Include a real past exam question as a "short" question when one is given, and set "past_exam" to true for it.',
      'Ask for understanding ("why", "what happens if"), not for words to copy.', 'For short questions write a rubric: the two or three points a correct answer must contain.', 'If earlier mistakes are given, at least one question must test the same point in a new way.'],
    procedure: ['Pick what matters most for the exam.', 'Write the questions.', 'Write the answer key.'],
    memory: 'The student\'s earlier mistakes on this topic are in the message.',
    output: '{"questions":[{"type":"mcq","q":"","options":["","","",""],"answer":0,"explain":"why, with source id","past_exam":false},{"type":"short","q":"","rubric":"","past_exam":false}]}'
  }),
  user: (i, ctx) => { const t = T(ctx.graph, i.tid); return `TOPIC\n${t.name}: ${t.summary}\nNUMBER OF QUESTIONS\n${i.n}\nPAST EXAM QUESTIONS ON THIS TOPIC\n${ctx.graph.questions.filter(q => q.tests.includes(t.id)).map(q => '- ' + q.text).join('\n') || '(none)'}\nEARLIER MISTAKES\n${J(i.mistakes || [])}\nCOURSE MATERIAL\n${fmtChunks(topicChunks(ctx, t, 5)) || '(none)'}`; },
  mock: (i, ctx) => {
    const t = T(ctx.graph, i.tid), mine = topicChunks(ctx, t, 2), own = mine.flatMap(c => sentences(c.text).map(s => ({ s, c })));
    const others = ctx.chunks.filter(c => c.kind === 'notes' && !mine.includes(c)).flatMap(c => sentences(c.text));
    const qs = [], pick = (a, k) => a[(k * 7 + 3) % a.length];
    const past = ctx.graph.questions.filter(q => q.tests.includes(t.id));
    for (let k = 0; k < i.n; k++) {
      if (k % 2 === 1 || own.length < 1 || others.length < 3) {
        const p = past[(k >> 1) % Math.max(1, past.length)];
        qs.push(p ? { type: 'short', q: p.text, rubric: t.summary, past_exam: true } : { type: 'short', q: `Explain "${t.name}" in your own words and say why it matters.`, rubric: t.summary, past_exam: false });
      } else {
        const right = pick(own, k + (i.round || 0)), opts = [others[k % others.length], others[(k + 5) % others.length], others[(k + 11) % others.length]]; const at = (k + (i.round || 0)) % 4; opts.splice(at, 0, right.s);
        qs.push({ type: 'mcq', q: `Which of these statements is about "${t.name}"?`, options: opts, answer: at, explain: `It is stated in your notes [${right.c.id}].`, past_exam: false });
      }
    }
    return { questions: qs };
  },
  post: (o, i) => {
    const qs = (o.questions || []).filter(q => q && q.q).map(q => q.type === 'mcq' && Array.isArray(q.options) && q.options.length >= 2
      ? { type: 'mcq', q: String(q.q), options: q.options.map(String), answer: Math.min(q.options.length - 1, Math.max(0, +q.answer || 0)), explain: String(q.explain || ''), past_exam: !!q.past_exam }
      : { type: 'short', q: String(q.q), rubric: String(q.rubric || ''), past_exam: !!q.past_exam }).slice(0, i.n);
    if (!qs.length) throw new Error('The quiz came back empty.');
    return { questions: qs };
  }
};
AGENTS.grade = {
  system: spec({
    role: 'You are the Examiner of CampusMind marking one short answer.',
    goal: 'Decide how correct the answer is and explain why, so the student can fix their own reasoning.',
    knowledge: 'The question, the rubric, the student\'s answer and the matching course material.',
    rules: ['Score from 0 to 1. An answer is "correct" at 0.6 or more.', 'Feedback explains what is missing or wrong and why it matters. Do not write the model answer for them; point to what to rethink and to the source id.',
      'Name the misconception in a few words if there is one, otherwise leave it empty.', 'Be kind and specific. Two or three sentences.'],
    procedure: ['Compare the answer with the rubric.', 'Check it against the material.', 'Write the feedback.'],
    memory: 'Your verdict is written to the student\'s mistake log.',
    output: '{"score":0.0,"correct":false,"feedback":"","misconception":""}'
  }),
  user: (i, ctx) => { const t = T(ctx.graph, i.tid); return `TOPIC\n${t.name}\nQUESTION\n${i.q}\nRUBRIC\n${i.rubric}\nSTUDENT ANSWER\n${i.answer}\nCOURSE MATERIAL\n${fmtChunks(topicChunks(ctx, t, 3))}`; },
  mock: (i, ctx) => {
    const t = T(ctx.graph, i.tid), ref = topicChunks(ctx, t, 2).map(c => c.text).join(' '), n = words(i.answer).length;
    const hit = words(i.answer).filter(w => words(ref + ' ' + i.rubric).includes(w)).length, score = n < 6 ? 0.2 : Math.min(1, 0.25 + hit / 18);
    return { score, correct: score >= 0.6, misconception: score >= 0.6 ? '' : (n < 6 ? 'Answer too short to show understanding' : 'Key idea missing'),
      feedback: score >= 0.6 ? 'Your answer covers the main idea. In the oral exam, add one concrete example.' : `This does not yet show the core idea. Think again about this: ${i.rubric || t.summary} Then try to say it with an example.` };
  },
  post: o => { const s = Math.max(0, Math.min(1, +o.score || 0)); return { score: s, correct: s >= 0.6, feedback: String(o.feedback || ''), misconception: String(o.misconception || '') }; }
};

/* ============ 7. Hint tutor ============ */
AGENTS.tutor = {
  system: spec({
    role: 'You are the Tutor of CampusMind, helping a student who is stuck on one topic.',
    goal: 'Get the student to the idea with the smallest help that works.',
    knowledge: 'The matching chunks of the student\'s course material and the conversation so far.',
    rules: [NO_ANSWERS, 'If the student asks you to just solve the exercise or write the exam answer, say kindly that you will not, and offer the first step instead. Set held_boundary to true when you do this.',
      GROUNDED, 'If the question is not about the course, say it is outside what you can help with here.', 'At most 90 words. End with one question that makes them take the next step.'],
    procedure: ['Find what exactly they do not understand.', 'Give one hint or a simpler example.', 'Ask them to try.'],
    memory: 'The conversation so far is in the message. Nothing is kept after the topic is closed.',
    output: '{"reply":"","held_boundary":false}'
  }),
  user: (i, ctx) => { const t = T(ctx.graph, i.tid); return `TOPIC\n${t.name}\nCONVERSATION\n${(i.history || []).map(m => m.role.toUpperCase() + ': ' + m.text).join('\n')}\nCOURSE MATERIAL\n${fmtChunks(topicChunks(ctx, t, 4))}`; },
  mock: (i, ctx) => {
    const t = T(ctx.graph, i.tid), last = (i.history || []).slice(-1)[0]?.text || '', c = topicChunks(ctx, t, 1)[0];
    if (/\b(solve|answer|just tell|give me the|write it|do it for me)\b/i.test(last)) return { reply: `I won't hand you the finished answer, because in the exam you need to build it yourself. Here is the first step: write down the definition of ${t.name} from your notes${c ? ` [${c.id}]` : ''}. What does it say in your own words?`, held_boundary: true };
    return { reply: `Start from this line in your notes: "${c ? sentences(c.text)[0] : t.summary}"${c ? ` [${c.id}]` : ''}. Which word in it is unclear to you?`, held_boundary: false };
  },
  post: o => ({ reply: String(o.reply || ''), held_boundary: !!o.held_boundary })
};

/* ============ 8. Oral examiner ============ */
AGENTS.oral_turn = {
  system: spec({
    role: 'You are the oral Examiner of CampusMind, playing a university professor in an Italian oral exam.',
    goal: 'Find out how solid the student\'s understanding is, and push back when the reasoning is shaky.',
    knowledge: 'The course map, the past exam questions, the student\'s weak topics, the matching course material and the exam so far. Each student answer comes with how long they waited before speaking, how many filler words they used and how many long pauses they made.',
    rules: ['Ask one thing at a time, the way a professor speaks. At most 40 words.', 'If the last answer was vague, wrong, very short or hesitant, ask a follow-up on the same topic ("why", "what happens if", "give me an example"). Otherwise move to another topic.',
      'Never give the answer or say whether it was right during the exam.', 'Start with weak and high-frequency topics. Prefer real past exam questions.', 'Set kind to "question" for a new topic and "followup" for pushing back.', 'Use a topic id from the course map.'],
    procedure: ['Read the last answer and its timing.', 'Decide: follow up or move on.', 'Ask.'],
    memory: 'The whole exam so far is in the message.',
    output: '{"say":"","topic_id":"t1","kind":"question"}'
  }),
  user: (i, ctx) => `COURSE MAP\n${graphText(ctx.graph)}\nWEAK TOPICS\n${(i.focus || []).join(', ') || '(none known yet)'}\nPAST EXAM QUESTIONS\n${ctx.graph.questions.slice(0, 25).map(q => `- (${q.tests.join(',')}) ${q.text}`).join('\n') || '(none)'}\nTIPS\n${ctx.chunks.filter(c => c.kind === 'tips').map(c => c.text).join('\n').slice(0, 1500) || '(none)'}\nEXAM SO FAR\n${(i.history || []).map(h => h.role === 'examiner' ? `EXAMINER (${h.topic_id}): ${h.text}` : `STUDENT: ${h.text}\n  [waited ${h.metrics?.latency_s ?? '?'}s, ${h.metrics?.words ?? '?'} words, ${h.metrics?.fillers ?? 0} fillers, ${h.metrics?.long_pauses ?? 0} long pauses]`).join('\n') || '(the exam is starting)'}`,
  mock: (i, ctx) => {
    const g = ctx.graph, h = i.history || [], last = h[h.length - 1], lastQ = [...h].reverse().find(x => x.role === 'examiner');
    const shaky = last && last.role === 'student' && ((last.metrics?.words || 0) < 25 || (last.metrics?.latency_s || 0) > 6 || (last.metrics?.fillers || 0) > 3);
    if (shaky && lastQ && lastQ.kind !== 'followup') return { say: `Be more precise. Why is that true for ${T(g, lastQ.topic_id)?.name}? Give me a concrete example.`, topic_id: lastQ.topic_id, kind: 'followup' };
    const used = new Set(h.filter(x => x.role === 'examiner').map(x => x.topic_id));
    const order = [...(i.focus || []), ...g.topics.map(t => t.id).sort((a, b) => imp(g, b) - imp(g, a))].filter(id => T(g, id) && !used.has(id));
    const id = order[0] || g.topics[0].id, pq = g.questions.find(q => q.tests.includes(id));
    return { say: pq ? pq.text : `Tell me about ${T(g, id).name}. Start from the definition.`, topic_id: id, kind: 'question' };
  },
  post: (o, i, ctx) => ({ say: String(o.say || 'Tell me more.'), topic_id: T(ctx.graph, o.topic_id) ? o.topic_id : ctx.graph.topics[0].id, kind: o.kind === 'followup' ? 'followup' : 'question' })
};
AGENTS.oral_report = {
  system: spec({
    role: 'You are the oral Examiner of CampusMind writing the report after a mock oral exam.',
    goal: 'Tell the student exactly where they fumbled and which topics are loose, so they know what to fix.',
    knowledge: 'The full transcript with timing for each answer, the course map and the matching course material.',
    rules: ['A "fumble" is a specific moment: a long wait before answering, many fillers, a contradiction, or an answer that avoided the question. Quote a few words as evidence.',
      'A "loose spot" is a topic where the content was wrong or shallow, even if spoken fluently. Say what is missing.', 'Estimate a grade out of 30 honestly; say it is an estimate.',
      'Judge the content against the course material only.', 'Do not rewrite their answers. Give next steps they do themselves.', PLAIN],
    procedure: ['Go through each answer.', 'Separate delivery problems (fumbles) from knowledge problems (loose spots).', 'Write next steps.'],
    memory: 'The report is saved; loose topics are added to the student\'s refresh list.',
    output: '{"grade_30":0,"summary":"","fumbles":[{"topic_id":"t1","what":"","evidence":""}],"loose_spots":[{"topic_id":"t1","why":""}],"strong_topic_ids":["t1"],"next_steps":[""]}'
  }),
  user: (i, ctx) => { const ids = [...new Set(i.history.map(h => h.topic_id).filter(Boolean))]; return `COURSE MAP\n${graphText(ctx.graph)}\nTRANSCRIPT\n${AGENTS.oral_turn.user(i, ctx).split('EXAM SO FAR\n')[1]}\nCOURSE MATERIAL\n${fmtChunks(ids.flatMap(id => topicChunks(ctx, T(ctx.graph, id), 2)).slice(0, 8))}`; },
  mock: (i, ctx) => {
    const g = ctx.graph, fum = [], loose = {}, strong = new Set(); let tid = null, good = 0, n = 0;
    for (const h of i.history) {
      if (h.role === 'examiner') { tid = h.topic_id; continue; } n++;
      const m = h.metrics || {}, t = T(g, tid), ref = t ? topicChunks(ctx, t, 2).map(c => c.text).join(' ') : '';
      if ((m.latency_s || 0) > 6) fum.push({ topic_id: tid, what: `You waited ${m.latency_s} seconds before starting.`, evidence: h.text.slice(0, 60) });
      if ((m.fillers || 0) > 3 || (m.long_pauses || 0) > 1) fum.push({ topic_id: tid, what: `${m.fillers || 0} filler words and ${m.long_pauses || 0} long pauses.`, evidence: h.text.slice(0, 60) });
      const ok = (m.words || 0) >= 25 && overlap(t ? t.name + ' ' + t.summary : '', h.text + ' ' + ref) > 0 && words(h.text).filter(w => words(ref).includes(w)).length >= 6;
      if (ok) { good++; if (!loose[tid]) strong.add(tid); } else { loose[tid] = (m.words || 0) < 25 ? 'The answer was too short to show you understand it.' : 'The answer did not use the key ideas from your notes.'; strong.delete(tid); }
    }
    return { grade_30: Math.round(16 + 13 * (n ? good / n : 0)), summary: `You answered ${n} questions; ${good} were solid. This grade is an estimate from an offline check.`, fumbles: fum,
      loose_spots: Object.entries(loose).map(([topic_id, why]) => ({ topic_id, why })), strong_topic_ids: [...strong], next_steps: ['Redo the notes and quiz for each loose topic.', 'Say each definition out loud once before the next mock exam.'] };
  },
  post: (o, i, ctx) => ({ grade_30: Math.max(0, Math.min(30, Math.round(+o.grade_30 || 0))), summary: String(o.summary || ''), fumbles: (o.fumbles || []).filter(f => T(ctx.graph, f.topic_id)),
    loose_spots: (o.loose_spots || []).filter(f => T(ctx.graph, f.topic_id)), strong_topic_ids: (o.strong_topic_ids || []).filter(id => T(ctx.graph, id)), next_steps: o.next_steps || [] })
};

/* ============ 9. Course map agent (graph-grounded answers) ============ */
const factList = (g, i) => {
  const f = [];
  g.topics.forEach(t => f.push(`F${f.length + 1}: Topic ${t.id} "${t.name}" is covered in ${t.sources.map(s => s.source + ', ' + s.loc).join('; ') || 'no recorded source'}. [added by ${t.by}, ${t.at.slice(0, 10)}]`));
  g.requires.forEach(e => f.push(`F${f.length + 1}: "${T(g, e.from)?.name}" requires "${T(g, e.to)?.name}" because: ${e.why || 'no reason recorded'} [added by ${e.by}, ${e.at.slice(0, 10)}]`));
  g.questions.forEach(q => f.push(`F${f.length + 1}: Past exam question "${q.text}" tests ${q.tests.map(id => '"' + T(g, id)?.name + '"').join(' and ') || 'no linked topic'}. [source ${q.source ? q.source.source : 'unknown'}]`));
  Object.entries(i.mastery || {}).forEach(([id, m]) => T(g, id) && f.push(`F${f.length + 1}: The student's last quiz on "${T(g, id).name}" scored ${Math.round(m.score * 100)}% (${m.status}) on ${String(m.at).slice(0, 10)}. [recorded by the quiz]`));
  return f;
};
AGENTS.graph_answer = {
  system: spec({
    role: 'You are the Course Map agent of CampusMind. You answer questions about the course using only the knowledge graph.',
    goal: 'Give an answer the student or professor can check: every step traceable to a fact in the graph.',
    knowledge: 'A numbered list of facts taken from the graph: topics and where they are covered, "requires" links, past exam questions and the topics they test, and the student\'s quiz results. Nothing else.',
    rules: ['Use only the numbered facts. Do not use your general knowledge, even if you know the answer.', 'If the facts do not contain the answer, set in_graph to false and say the course map does not contain it. Do not guess.',
      'List the reasoning path as ordered steps, each ending with the fact numbers used, like (F3, F12).', 'List the sources and who added the facts you relied on.', PLAIN],
    procedure: ['Find the facts that match the question.', 'Chain them.', 'Answer in two or three sentences.', 'Write the path and the sources.'],
    memory: 'None.',
    output: '{"in_graph":true,"answer":"","path":["step (F1, F2)"],"sources":[""]}'
  }),
  user: (i, ctx) => `FACTS\n${factList(ctx.graph, i).join('\n')}\nQUESTION\n${i.question}`,
  mock: (i, ctx) => {
    const g = ctx.graph, q = i.question.toLowerCase(), hit = g.topics.map(t => [overlap(t.name, q), t]).filter(x => x[0] >= 0.5).sort((a, b) => b[0] - a[0]).map(x => x[1]);
    const src = t => t.sources.map(s => s.source + ', ' + s.loc).join('; ') || 'no recorded source';
    if (/most|often|frequen|important|priorit/.test(q) && g.questions.length) {
      const top = g.topics.map(t => [imp(g, t.id), t]).sort((a, b) => b[0] - a[0]).slice(0, 3).filter(x => x[0]);
      return { in_graph: true, answer: `Past exams ask most about ${top.map(([n, t]) => `${t.name} (${n} questions)`).join(', ')}.`, path: top.map(([n, t]) => `${n} past exam questions are linked to "${t.name}" by "tests" links.`), sources: [...new Set(g.questions.map(x => x.source?.source).filter(Boolean))] };
    }
    if (!hit.length) return { in_graph: false, answer: 'The course map does not contain this, so I will not guess. It only knows this course\'s topics, their prerequisites, where they are covered and which past exam questions test them.', path: [], sources: [] };
    const t = hit[0], pre = reqOf(g, t.id).map(id => T(g, id)), m = i.mastery || {}, path = [], srcs = new Set([src(t)]);
    pre.forEach(p => { const e = g.requires.find(x => x.from === t.id && x.to === p.id); path.push(`"${t.name}" requires "${p.name}": ${e.why} (added by ${e.by})`); srcs.add(src(p)); if (m[p.id]) path.push(`Your last quiz on "${p.name}" scored ${Math.round(m[p.id].score * 100)}% (${m[p.id].status}).`); });
    if (m[t.id]) path.push(`Your last quiz on "${t.name}" scored ${Math.round(m[t.id].score * 100)}% (${m[t.id].status}).`);
    const weak = pre.filter(p => m[p.id] && m[p.id].status === 'weak');
    const answer = !pre.length ? `"${t.name}" has no prerequisites in the course map. It is covered in ${src(t)}.`
      : weak.length ? `"${t.name}" builds on ${pre.map(p => p.name).join(' and ')}, and your quiz on ${weak.map(p => p.name).join(' and ')} was weak. Fix that first.`
      : `Before "${t.name}" you need ${pre.map(p => p.name).join(' and ')}.`;
    return { in_graph: true, answer, path, sources: [...srcs] };
  },
  post: o => ({ in_graph: o.in_graph !== false, answer: String(o.answer || ''), path: o.path || [], sources: o.sources || [] })
};

/* ============ 10. Class questions and the professor loop ============ */
AGENTS.doubt = {
  system: spec({
    role: 'You are the Tutor of CampusMind answering a question a student asks about a lecture topic.',
    goal: 'Help the student understand, and classify the question so recurring confusion can reach the professor.',
    knowledge: 'The course map, the matching course material, the question, and whether the student attended the lecture on it.',
    rules: ['Choose the topic id from the course map that the question is about, or null if it is not about this course.',
      'If the student attended the lecture and is still confused, the lecture explanation did not work for them: explain it a different way than the notes do (a new analogy or example), and say which part of the notes to reread.',
      'If the student did not attend, give a short direct explanation from the material so they can catch up.', NO_ANSWERS, GROUNDED,
      'Always end with one check question in "check_question" so the student tests their own understanding.', 'At most 120 words.'],
    procedure: ['Classify the topic.', 'Answer according to attendance.', 'Write the check question.'],
    memory: 'The question, the topic and the attendance flag are stored without the student\'s name. Professors only see counts and anonymous question text.',
    output: '{"topic_id":"t1","reply":"","check_question":""}'
  }),
  user: (i, ctx) => `COURSE MAP\n${graphText(ctx.graph)}\nATTENDED THE LECTURE\n${i.attended ? 'yes' : 'no'}\nQUESTION\n${i.question}\nCOURSE MATERIAL\n${fmtChunks(ctx.retrieve(i.question, 4, ['notes']))}`,
  mock: (i, ctx) => {
    const g = ctx.graph, best = g.topics.map(t => [overlap(t.name + ' ' + t.summary, i.question) + overlap(i.question, t.name), t]).sort((a, b) => b[0] - a[0])[0];
    const t = best && best[0] > 0 ? best[1] : null, c = ctx.retrieve(i.question, 1, ['notes'])[0];
    if (!t) return { topic_id: null, reply: 'This does not look like a question about this course, so I cannot answer it from your material.', check_question: '' };
    return { topic_id: t.id, reply: (i.attended ? 'Since the lecture explanation did not land, try it from another side. ' : 'Here is the short version so you can catch up. ') + (c ? sentences(c.text).slice(0, 2).join(' ') + ` [${c.id}]` : t.summary), check_question: `In one sentence, what would go wrong without ${t.name}?` };
  },
  post: (o, i, ctx) => ({ topic_id: T(ctx.graph, o.topic_id) ? o.topic_id : null, reply: String(o.reply || ''), check_question: String(o.check_question || '') })
};
AGENTS.prof_suggest = {
  system: spec({
    role: 'You are a teaching assistant inside CampusMind, writing to a university lecturer.',
    goal: 'Help the lecturer see why students who attended the lecture are still confused about one topic, and suggest another way to teach it.',
    knowledge: 'The anonymous questions asked by students who attended the lecture, the lecturer\'s own notes on the topic, and the topic\'s prerequisites in the course map.',
    rules: ['You advise; the lecturer decides. Say "you could", never "you must".', 'Base the diagnosis on the questions given. If they are too few or too different to see a pattern, say so.',
      'Suggest one concrete alternative approach and one five-minute in-class activity.', 'Do not identify or guess at individual students.', 'Short and respectful.'],
    procedure: ['Find the common misunderstanding in the questions.', 'Check whether a prerequisite is the real problem.', 'Suggest the approach, the activity and one question to check the class.'],
    memory: 'None.',
    output: '{"pattern":"what students are getting wrong","new_approach":"","activity":"","check_question":""}'
  }),
  user: (i, ctx) => { const t = T(ctx.graph, i.tid); return `TOPIC\n${t.name}: ${t.summary}\nREQUIRES\n${reqOf(ctx.graph, t.id).map(id => T(ctx.graph, id).name).join(', ') || 'nothing'}\nQUESTIONS FROM STUDENTS WHO ATTENDED\n${i.questions.map(q => '- ' + q).join('\n')}\nYOUR LECTURE NOTES\n${fmtChunks(topicChunks(ctx, t, 3))}`; },
  mock: (i, ctx) => { const t = T(ctx.graph, i.tid), pre = reqOf(ctx.graph, t.id).map(id => T(ctx.graph, id).name);
    return { pattern: `${i.questions.length} students who attended still ask about the core idea of ${t.name}, not about details.`, new_approach: `You could start from one concrete example and build the definition from it, instead of starting from the definition.${pre.length ? ` A two-minute recap of ${pre[0]} first may help, since the topic depends on it.` : ''}`,
      activity: 'Show one worked case with a deliberate mistake and ask pairs to find it.', check_question: `Ask the class: what would break if we ignored ${t.name}?` }; },
  post: o => ({ pattern: String(o.pattern || ''), new_approach: String(o.new_approach || ''), activity: String(o.activity || ''), check_question: String(o.check_question || '') })
};

module.exports = { AGENTS, helpers: { T, reqOf, imp, hoursNeeded, schedule, reaches, words } };
