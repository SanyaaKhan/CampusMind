'use strict';
/* CampusMind interface. Plain JavaScript, no framework. */
const S0 = () => ({ role: null, view: 'plan', setup: { days: 7, hours: 4, target: 27, examType: 'Written and oral', worries: '' }, graph: null, brief: null, assumptions: [],
  proposals: null, decision: null, approved: false, mastery: {}, mistakes: [], lessons: {}, oral: [], cites: {}, examples: [] });
let S = S0(), UI = {}, STATUS = { live: false, files: [] }, MODE = '', DOUBTS = [];
const FLAG_AT = 5; // attending students confused about one topic before the professor is told

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const req = async (p, method, body) => (await fetch(p, { method: method || 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
const save = () => req('/api/state', 'PUT', { state: S }).catch(() => { });
async function ai(task, input) {
  const r = await req('/api/ai', 'POST', { task, input: { ...input, graph: S.graph, mastery: S.mastery } });
  if (r.error) throw new Error(r.error);
  MODE = r.mode; Object.assign(S.cites, r.cites || {}); paintMode(); return r.out;
}
const T = id => S.graph.topics.find(t => t.id === id);
const reqOf = id => S.graph.requires.filter(e => e.from === id).map(e => e.to).filter(T);
const imp = id => S.graph.questions.filter(q => q.tests.includes(id)).length;
const st = id => (S.mastery[id] || {}).status || 'new';
const known = id => ['ok', 'strong'].includes(st(id));
const statusChip = id => ({ new: '<span class="chip">Not started</span>', weak: '<span class="chip crit">Needs work</span>', ok: '<span class="chip acc">Good</span>', strong: '<span class="chip good">Solid</span>' })[st(id)];
const yt = name => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(name + ' ' + (S.brief?.course || '').replace(/\(.*\)/, '') + ' explained');
const cite = id => { const c = S.cites[id]; return c ? `<span class="cite" title="${esc(c.source)}, ${esc(c.loc)}">${esc(c.loc || c.source)}</span>` : ''; };
const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\[(S\d+)\]/g, (m, id) => cite(id));
function md(src) {
  let out = '', list = false; const close = () => { if (list) { out += '</ul>'; list = false; } };
  for (const raw of String(src).split('\n')) {
    const l = raw.trim();
    if (!l) { close(); continue; }
    if (/^#{1,4}\s/.test(l)) { close(); out += `<h3>${inline(l.replace(/^#+\s*/, ''))}</h3>`; }
    else if (/^[-*]\s/.test(l)) { if (!list) { out += '<ul>'; list = true; } out += `<li>${inline(l.slice(2))}</li>`; }
    else { close(); out += `<p>${inline(l)}</p>`; }
  }
  close(); return out;
}
const busy = t => `<div class="card"><div class="step now" style="border:0;padding:0"><span class="dot"></span><div>${esc(t)}</div></div></div>`;
const logExample = (kind, data) => { S.examples.push({ kind, at: new Date().toISOString(), ...data }); if (S.examples.length > 40) S.examples.shift(); };
function paintMode() { const el = $('#mode'); if (!el) return; const live = MODE ? MODE === 'live' : STATUS.live; el.className = 'pill' + (live ? '' : ' off'); el.innerHTML = `<i></i>${live ? 'Online' : MODE === 'backup' ? 'Backup mode' : 'Offline mode'}`; el.title = live ? 'Answers come from the live model.' : 'The live model is not reachable. CampusMind keeps working from your saved material with simpler answers.'; }

/* ---------- reading uploaded files in the browser ---------- */
const loadScript = src => new Promise((ok, bad) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => bad(new Error('Could not load a file reader. Check your connection.')); document.head.appendChild(s); });
const xmlText = (xml, tag, breakTag) => xml.split(breakTag).map(p => [...p.matchAll(new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, 'g'))].map(m => m[1]).join('')).filter(Boolean).join('\n').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
async function readFile(file) {
  const ext = file.name.split('.').pop().toLowerCase(), pages = [];
  if (ext === 'pdf') {
    if (!window.pdfjsLib) { await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'); pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; }
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    for (let i = 1; i <= pdf.numPages; i++) { const tc = await (await pdf.getPage(i)).getTextContent(); pages.push({ loc: 'p. ' + i, text: tc.items.map(x => x.str + (x.hasEOL ? '\n' : ' ')).join('') }); }
  } else if (ext === 'pptx' || ext === 'docx') {
    if (!window.JSZip) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    if (ext === 'pptx') {
      const names = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
      for (const n of names) pages.push({ loc: 'slide ' + n.match(/\d+/)[0], text: xmlText(await zip.files[n].async('string'), 'a:t', '</a:p>') });
    } else { const t = xmlText(await zip.files['word/document.xml'].async('string'), 'w:t', '</w:p>'); for (let i = 0, p = 1; i < t.length; i += 3000, p++) pages.push({ loc: 'part ' + p, text: t.slice(i, i + 3000) }); }
  } else { const t = await file.text(); const parts = t.split(/\n(?=#{1,3}\s)|\f/); parts.forEach((x, i) => pages.push({ loc: parts.length > 1 ? 'section ' + (i + 1) : 'text', text: x })); }
  if (!pages.some(p => p.text.trim().length > 20)) throw new Error(`No text found in ${file.name}. If it is a scanned PDF, export it with text first.`);
  return pages;
}

/* ---------- shell ---------- */
const NAV = { student: [['plan', 'Plan'], ['learn', 'Learn'], ['oral', 'Oral exam'], ['map', 'Course map'], ['questions', 'Questions']], professor: [['insights', 'Class insights'], ['map', 'Course map']] };
function render() {
  const root = $('#root');
  if (!S.role) { root.innerHTML = viewLogin(); return; }
  const weak = S.graph ? S.graph.topics.filter(t => st(t.id) === 'weak').length : 0;
  const flagged = S.role === 'professor' ? flaggedTopics().length : 0;
  root.innerHTML = `<div class="app"><aside class="side">
    <div class="brand"><i></i><b>CampusMind</b></div>
    ${NAV[S.role].map(([id, name]) => `<button class="nav ${S.view === id ? 'on' : ''}" data-act="go" data-view="${id}">${name}${id === 'learn' && weak ? `<span class="n">${weak} to fix</span>` : ''}${id === 'insights' && flagged ? `<span class="n">${flagged}</span>` : ''}</button>`).join('')}
    <div class="grow"></div>
    <div class="who"><b>${S.role === 'student' ? 'Student' : 'Professor'}</b><span class="muted">${esc(S.brief?.course || (STATUS.sample ? 'Databases (sample course)' : 'No course yet'))}</span>
      <div class="row" style="margin-top:10px;gap:14px"><button class="link" data-act="signout">Switch role</button><button class="link" data-act="reset">Reset</button></div></div>
  </aside><main class="main" id="main">${view()}</main></div>`;
  paintMode();
}
const head = (title, sub) => `<div class="top"><div><h1>${title}</h1><p>${sub}</p></div><span class="pill" id="mode"></span></div>`;
function view() {
  try { return ({ plan: viewPlan, learn: viewLearn, oral: viewOral, map: viewMap, questions: viewQuestions, insights: viewInsights })[S.view](); }
  catch (e) { console.error(e); return `<div class="banner crit">Something went wrong on this screen: ${esc(e.message)}</div>`; }
}
const needPlan = what => `<div class="card"><h3>No study plan yet</h3><p class="muted" style="margin:6px 0 14px">${what} needs your course map. Build your plan first.</p><button class="btn" data-act="go" data-view="plan">Go to Plan</button></div>`;
function viewLogin() {
  return `<div class="login"><div class="box"><div class="brand" style="padding-left:0"><i></i><b>CampusMind</b></div>
    <h1>Know what you really know before the exam.</h1><p class="muted" style="margin:10px 0 26px;max-width:560px">A study coach built on your own course material. Students get a plan, daily checks and oral exam practice. Professors see which topics the class is stuck on.</p>
    <div class="grid2"><button class="rolecard" data-act="role" data-role="student"><h2>I'm a student</h2><p class="muted" style="margin-top:6px">Prepare for an exam with your own notes and past questions.</p></button>
    <button class="rolecard" data-act="role" data-role="professor"><h2>I'm a professor</h2><p class="muted" style="margin-top:6px">See where your class is confused, without names.</p></button></div>
    <p class="muted small" style="margin-top:18px">Prototype sign-in. The real service uses the university single sign-on, so only Sapienza students and staff get in.</p></div></div>`;
}

/* ================= PLAN ================= */
function viewPlan() {
  if (UI.build) return head('Building your plan', 'Four agents work from the same brief. You approve the result.') + viewBuild();
  if (S.approved) return viewPlanDays();
  if (S.decision) return viewReview();
  return viewSetup();
}
const KINDS = { notes: ['Lecture notes or slides', 'PDF, PPTX, DOCX, TXT'], pyq: ['Past exam questions', 'Any year'], syllabus: ['Syllabus', 'Course programme'], tips: ['Tips', 'From the professor or older students'] };
function viewSetup() {
  const f = STATUS.files || [], s = S.setup;
  return head('Plan', 'Upload what you have for one course, tell us your exam goal, and get a day-by-day plan you can check and change.') + `
  <div class="grid2"><div class="card"><h3>1. Your course material</h3>
    <div style="margin-top:10px">${f.length ? f.map(x => `<div class="file"><span>${esc(x.name)}</span><span class="muted mono">${KINDS[x.kind][0]}</span></div>`).join('') : '<p class="muted">Nothing uploaded yet. Lecture notes are the minimum; past exam questions make the plan much sharper.</p>'}</div>
    ${UI.upErr ? `<div class="banner crit" style="margin-top:12px">${esc(UI.upErr)}</div>` : ''}${UI.uploading ? `<p class="muted" style="margin-top:12px">Reading ${esc(UI.uploading)}…</p>` : ''}
    <div class="up">${Object.entries(KINDS).map(([k, [n, d]]) => `<label>${n}<small>${d}</small><input type="file" multiple accept=".pdf,.pptx,.docx,.txt,.md" data-kind="${k}"></label>`).join('')}</div>
    <div class="row" style="margin-top:14px"><button class="btn ghost sm" data-act="sample">Use the sample course</button>${f.length ? '<button class="link" data-act="clearMat">Remove all</button>' : ''}</div>
    <p class="muted small" style="margin-top:12px">No notes for a topic? CampusMind can still explain it, and it marks that part clearly as not from your course.</p></div>
  <div class="card"><h3>2. Your exam</h3>
    <div class="grid2" style="margin-top:12px"><div><label for="days">Days until the exam</label><input id="days" type="number" min="1" max="60" value="${s.days}"></div><div><label for="hours">Hours you can study per day</label><input id="hours" type="number" min="1" max="14" value="${s.hours}"></div></div>
    <div class="grid2" style="margin-top:14px"><div><label for="target">Grade you want (18 to 30)</label><input id="target" type="number" min="18" max="30" value="${s.target}"></div><div><label for="examType">Exam type</label><select id="examType">${['Written and oral', 'Oral only', 'Written only'].map(o => `<option ${o === s.examType ? 'selected' : ''}>${o}</option>`).join('')}</select></div></div>
    <div class="field"><label for="worries">What worries you most? (optional)</label><textarea id="worries" placeholder="e.g. I freeze in oral exams, I never understood normalization">${esc(s.worries)}</textarea></div>
    <button class="btn" style="margin-top:16px;width:100%" data-act="build" ${f.length ? '' : 'disabled'}>Build my plan</button></div></div>`;
}
function viewBuild() {
  const b = UI.build;
  if (UI.ask) return `<div class="card"><h3>${esc(UI.ask.title)}</h3><p class="muted" style="margin:6px 0 4px">The agents stop and ask instead of guessing.</p>
    ${UI.ask.questions.map((q, i) => `<div class="field"><label for="ask${i}">${esc(q.question)}</label><p class="muted small" style="margin:-2px 0 6px">${esc(q.why || '')}</p><input type="text" id="ask${i}"></div>`).join('')}
    <button class="btn" style="margin-top:16px" data-act="answerAsk">Continue</button></div>`;
  return `<div class="card">${b.steps.map((s, i) => `<div class="step ${i < b.at ? 'done' : i === b.at && !b.error ? 'now' : 'wait'}"><span class="dot">${i < b.at ? '✓' : ''}</span><div><b>${s[0]}</b><div class="muted small">${s[1]}</div></div></div>`).join('')}</div>
  ${b.error ? `<div class="banner crit" style="margin-top:14px">${esc(b.error)} <button class="link" data-act="cancelBuild">Back</button></div>` : ''}`;
}
const list = a => (a && a.length ? `<ul class="clean">${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted small">None stated.</p>');
function realismBanner(d) { const v = d.realism.verdict, c = /unreal/.test(v) ? 'crit' : /tight/.test(v) ? 'warn' : 'good'; return `<div class="banner ${c}"><b>${c === 'good' ? 'On track' : c === 'warn' ? 'Tight' : 'Unrealistic as it stands'}</b> · about ${d.hours_needed} hours needed, ${d.hours_available} available.<br><span class="soft">${esc(d.realism.message)}</span></div>`; }
function daysHTML(days, actions) {
  return days.map(d => `<div class="day"><div><div class="d">Day ${d.day}</div><div class="h">${d.hours} h</div></div><div>
    ${d.topic_ids.length ? d.topic_ids.map(id => `<div class="topic"><b>${esc(T(id).name)}</b>${imp(id) ? `<span class="chip warn">In ${imp(id)} past exam question${imp(id) > 1 ? 's' : ''}</span>` : ''}${reqOf(id).length ? `<span class="muted small">after ${reqOf(id).map(p => esc(T(p).name)).join(', ')}</span>` : ''}<span class="sp"></span>${actions ? statusChip(id) + `<button class="btn ghost sm" data-act="study" data-tid="${id}">${st(id) === 'new' ? 'Study' : 'Review'}</button>` : ''}</div>`).join('') : `<div class="topic"><b>${esc(d.focus)}</b></div>`}
    <p class="muted small" style="margin-top:4px">Check: ${esc(d.check || '')}</p>${actions && d.revision ? '<div class="row" style="margin-top:10px"><button class="btn ghost sm" data-act="go" data-view="oral">Mock oral exam</button></div>' : ''}</div></div>`).join('');
}
function viewReview() {
  const d = S.decision, p = S.proposals, b = S.brief, names = { planner: ['Planner', 'Time and feasibility'], tutor: ['Tutor', 'Learning design'], examiner: ['Examiner', 'Assessment'] };
  return head('Review your plan', 'Nothing starts until you approve. Every assumption is shown so you can correct it.') + `
  ${realismBanner(d)}
  <h2 class="sec">Study brief <span class="muted small" style="font-family:var(--ft);font-weight:400">written by the Diagnoser, sent to every solver</span></h2>
  <div class="card"><div class="row wrap"><span class="chip acc">${esc(b.course)}</span><span class="chip">${b.days} days × ${b.hours_per_day} h</span><span class="chip">Target ${b.target}/30</span><span class="chip">${esc(b.exam_type)}</span></div>
    <p class="soft" style="margin-top:10px">${esc(b.material || '')}</p>${b.worries?.length ? `<p class="soft" style="margin-top:6px">Worries: ${esc(b.worries.join('; '))}</p>` : ''}${b.constraints?.length ? `<p class="soft" style="margin-top:6px">You told us: ${esc(b.constraints.join('; '))}</p>` : ''}
    <p class="small" style="margin-top:12px;font-weight:600">Assumptions</p>${list(S.assumptions)}</div>
  <h2 class="sec">Three independent proposals</h2>
  <div class="grid3">${Object.entries(names).map(([k, [n, r]]) => `<div class="card"><div class="row between"><h3>${n}</h3><span class="chip">${r}</span></div><p class="soft" style="margin-top:10px">${esc(p[k].approach)}</p>
    <p class="small" style="margin-top:12px;font-weight:600">What you gain</p><p class="soft small">${esc(p[k].user_value)}</p><p class="small" style="margin-top:12px;font-weight:600">Risks</p>${list(p[k].risks)}<p class="small" style="margin-top:12px;font-weight:600">Assumes</p>${list(p[k].assumptions)}</div>`).join('')}</div>
  <h2 class="sec">How they were combined <span class="muted small" style="font-family:var(--ft);font-weight:400">by the Orchestrator</span></h2>
  <div class="card"><p class="soft">${esc(d.why)}</p>
    ${d.scores.length ? `<table style="margin-top:14px"><tr><th>Criterion (1 to 5)</th><th class="num">Planner</th><th class="num">Tutor</th><th class="num">Examiner</th></tr>${d.scores.map(s => `<tr><td>${esc(s.criterion)}</td><td class="num">${esc(s.planner)}</td><td class="num">${esc(s.tutor)}</td><td class="num">${esc(s.examiner)}</td></tr>`).join('')}</table>` : ''}
    <ul class="clean"><li><b>From the Planner:</b> ${esc(d.taken_from.planner || '')}</li><li><b>From the Tutor:</b> ${esc(d.taken_from.tutor || '')}</li><li><b>From the Examiner:</b> ${esc(d.taken_from.examiner || '')}</li>${d.left_out ? `<li><b>Left out:</b> ${esc(d.left_out)}</li>` : ''}</ul></div>
  <h2 class="sec">The plan</h2><div class="card">${daysHTML(d.days, false)}</div>
  <div class="card"><h3>Your decision</h3><div class="field" style="margin-top:10px"><label for="feedback">Want something changed? Say it in your own words.</label><textarea id="feedback" placeholder="e.g. I already know SQL well, give me more time on normalization"></textarea></div>
    ${UI.reErr ? `<div class="banner crit" style="margin-top:10px">${esc(UI.reErr)}</div>` : ''}
    <div class="row wrap" style="margin-top:14px"><button class="btn" data-act="approve">Approve and start</button><button class="btn ghost" data-act="change" ${UI.changing ? 'disabled' : ''}>${UI.changing ? 'Updating…' : 'Ask for changes'}</button><button class="link" data-act="restart">Start over</button></div></div>`;
}
function viewPlanDays() {
  const d = S.decision, weak = S.graph.topics.filter(t => st(t.id) === 'weak'), done = S.graph.topics.filter(t => known(t.id)).length;
  return head('Plan', `${esc(S.brief.course)} · ${S.brief.days} days · target ${S.brief.target}/30`) + `
  ${realismBanner(d)}
  <div class="grid2" style="margin-top:14px"><div class="card"><div class="row between"><h3>Progress</h3><span class="mono muted">${done} of ${S.graph.topics.length} topics</span></div><div class="bar" style="margin-top:12px"><i style="width:${Math.round(100 * done / S.graph.topics.length)}%"></i></div>
    <p class="muted small" style="margin-top:10px">A topic counts when you pass its quiz, not when you read it.</p></div>
  <div class="card"><div class="row between"><h3>To fix</h3><span class="mono muted">${weak.length}</span></div>${weak.length ? weak.map(t => `<div class="topic"><b>${esc(t.name)}</b><span class="sp"></span><button class="btn ghost sm" data-act="study" data-tid="${t.id}">Fix it</button></div>`).join('') : '<p class="muted small" style="margin-top:10px">Topics you get wrong in a quiz or in the oral exam come back here until they are fixed.</p>'}</div></div>
  <div class="card">${daysHTML(d.days, true)}</div>
  <div class="row wrap" style="margin-top:16px"><button class="btn ghost" data-act="offline">Download offline copy</button><button class="btn ghost" data-act="examples">Export example interactions</button><button class="link" data-act="rebuild">Rebuild the plan</button></div>
  <p class="muted small" style="margin-top:8px">The offline copy has your plan, your notes and your list of weak topics, so you can keep studying if the service or your connection goes down.</p>`;
}

/* ---------- plan pipeline ---------- */
const askUser = (title, questions) => new Promise(res => { UI.ask = { title, questions, res }; render(); });
async function buildPlan() {
  UI.build = { at: 0, error: null, steps: [['Course map', 'Reading your material: topics, prerequisites, past exam questions'], ['Diagnoser', 'Turning your answers into a study brief'], ['Planner, Tutor and Examiner', 'Three proposals from the same brief, written independently'], ['Orchestrator', 'Scoring the proposals and combining them into one plan']] };
  const step = n => { UI.build.at = n; render(); }; render();
  try {
    if (!S.graph) S.graph = await ai('extract_graph', {});
    step(1);
    let d = await ai('diagnose', { setup: S.setup });
    if (d.clarifications.length) { const answers = await askUser('Before we plan', d.clarifications); logExample('clarification', { asked_by: 'Diagnoser', answers }); d = await ai('diagnose', { setup: S.setup, answers }); }
    S.brief = d.brief; S.assumptions = d.assumptions; step(2);
    const solve = async () => { const [planner, tutor, examiner] = await Promise.all(['solve_planner', 'solve_tutor', 'solve_examiner'].map(t => ai(t, { brief: S.brief }))); return { planner, tutor, examiner }; };
    let props = await solve();
    const asks = Object.entries(props).filter(([, p]) => p.clarification_request);
    if (asks.length) { const answers = await askUser('A solver needs more detail', asks.map(([n, p]) => ({ question: p.clarification_request, why: 'Asked by the ' + n[0].toUpperCase() + n.slice(1) + ' agent.' }))); logExample('clarification', { asked_by: asks.map(a => a[0]).join(', '), answers }); S.brief.constraints.push(...answers.map(a => `${a.question} ${a.answer}`)); props = await solve(); Object.values(props).forEach(p => p.clarification_request = null); }
    S.proposals = props; step(3);
    S.decision = await ai('orchestrate', { brief: S.brief, proposals: props, assumptions: S.assumptions });
    UI.build = null; save(); render();
  } catch (e) { UI.build.error = e.message; UI.ask = null; render(); }
}

/* ================= LEARN ================= */
function viewLearn() {
  if (!S.approved) return head('Learn', 'One topic at a time: check the foundations, read, then prove it.') + needPlan('Learning');
  const L = UI.learn;
  if (!L) return head('Learn', 'One topic at a time: check the foundations, read, then prove it.') + `<div class="card">${S.graph.topics.map(t => `<div class="topic"><b>${esc(t.name)}</b>${imp(t.id) ? `<span class="chip warn">In ${imp(t.id)} past exam questions</span>` : ''}<span class="sp"></span>${statusChip(t.id)}<button class="btn ghost sm" data-act="study" data-tid="${t.id}">${st(t.id) === 'new' ? 'Study' : 'Review'}</button></div>`).join('')}</div>`;
  const t = T(L.tid), crumb = `<button class="link" data-act="closeLearn">All topics</button>${L.parent ? ` · <span class="muted small">needed for ${esc(T(L.parent).name)}</span>` : ''}`;
  let body = '';
  if (L.error) body = `<div class="banner crit">${esc(L.error)} <button class="link" data-act="study" data-tid="${L.parent || L.tid}">Try again</button></div>`;
  else if (L.stage === 'loading') body = busy(L.msg);
  else if (L.stage === 'prereq') {
    const p = T(L.pre), e = S.graph.requires.find(x => x.from === L.tid && x.to === L.pre), m = S.mastery[L.pre];
    body = `<div class="card"><span class="chip acc">Foundation check</span><h2 style="margin-top:12px">This topic builds on ${esc(p.name)}</h2>
      <p class="soft" style="margin-top:8px">${esc(e.why || '')}</p><p class="muted small" style="margin-top:8px">From your course map (${esc(e.by)})${m ? ` · your last quiz on it: ${Math.round(m.score * 100)}%` : ' · you have not been tested on it yet'}</p>
      <p style="margin-top:16px;font-weight:600">Do you already know ${esc(p.name)}?</p>
      <div class="row wrap" style="margin-top:10px"><button class="btn" data-act="preKnow">Yes, test me quickly</button><button class="btn ghost" data-act="preExplain">Not really, explain it first</button></div></div>`;
  } else if (L.stage === 'notes') {
    const n = L.lesson;
    body = `${n.from_course ? '' : '<div class="banner warn">These notes are not based on your course material, because nothing you uploaded covers this topic. Check them against your professor\'s version.</div>'}
      <div class="card notes" style="margin-top:14px">${md(n.notes)}${n.gaps ? `<p class="muted small" style="margin-top:14px">Not covered by your material: ${esc(n.gaps)}</p>` : ''}</div>
      <div class="card"><div class="row between wrap"><div><b>Prefer a video?</b><p class="muted small">Opens a YouTube search for this topic.</p></div><a class="btn ghost sm" href="${yt(t.name)}" target="_blank" rel="noopener">Search "${esc(t.name)}"</a></div></div>
      ${hintBox()}
      <div class="row" style="margin-top:16px"><button class="btn" data-act="startQuiz">I've read it, test me</button></div>`;
  } else if (L.stage === 'quiz') {
    const q = L.quiz.qs[L.quiz.i], a = L.quiz.ans[L.quiz.i];
    body = `<div class="card"><div class="row between"><span class="mono muted">Question ${L.quiz.i + 1} of ${L.quiz.qs.length}</span>${q.past_exam ? '<span class="chip warn">Past exam question</span>' : ''}</div>
      <h2 style="margin-top:12px;font-size:20px">${inline(q.q)}</h2>
      ${q.type === 'mcq' ? q.options.map((o, i) => `<button class="opt ${a ? (i === q.answer ? 'right' : i === a.pick ? 'wrong' : '') : ''}" data-act="pick" data-i="${i}" ${a ? 'disabled' : ''}>${inline(o)}</button>`).join('')
        : `<textarea id="short" style="margin-top:12px" placeholder="Answer in your own words, without looking at the notes" ${a ? 'disabled' : ''}>${esc(a?.text || '')}</textarea>${a ? '' : `<button class="btn" style="margin-top:10px" data-act="submitShort" ${L.grading ? 'disabled' : ''}>${L.grading ? 'Checking…' : 'Submit'}</button>`}`}
      ${a ? `<div class="banner ${a.correct ? 'good' : 'crit'}" style="margin-top:14px"><b>${a.correct ? 'Correct' : 'Not yet'}</b><br><span class="soft">${inline(a.feedback || '')}</span></div><button class="btn" style="margin-top:14px" data-act="nextQ">${L.quiz.i + 1 < L.quiz.qs.length ? 'Next' : 'See result'}</button>` : ''}</div>`;
  } else if (L.stage === 'result') {
    const r = L.result, pass = r.score >= 0.6;
    body = `<div class="card"><div class="row between wrap"><div><div class="big">${r.right}/${r.total}</div><p class="soft" style="margin-top:8px">${pass ? `${esc(t.name)} is marked as ${r.score >= 0.8 ? 'solid' : 'good'}.` : `${esc(t.name)} needs another pass. It is on your list of topics to fix.`}</p></div>${statusChip(L.tid)}</div>
      ${r.wrong.length ? `<p class="small" style="margin-top:16px;font-weight:600">What to rethink</p><ul class="clean">${r.wrong.map(w => `<li>${inline(w.q)}<br><span class="muted">${inline(w.why)}</span></li>`).join('')}</ul>` : ''}
      <div class="row wrap" style="margin-top:18px">${L.parent ? `<button class="btn" data-act="study" data-tid="${L.parent}" data-skip="${L.tid}">Continue to ${esc(T(L.parent).name)}</button>` : pass ? '<button class="btn" data-act="nextTopic">Next topic</button>' : ''}
      ${pass ? '' : `<button class="btn ${L.parent ? 'ghost' : ''}" data-act="retry">New questions on this topic</button><button class="btn ghost" data-act="reread">Read the notes again</button>`}</div></div>${pass ? '' : hintBox()}`;
  }
  return head(esc(t.name), crumb) + body;
}
const hintBox = () => { const L = UI.learn; return `<div class="card"><b>Stuck?</b><p class="muted small">Ask for a hint. You get a nudge, not the answer.</p><div class="chat" id="chat">${(L.chat || []).map(m => `<div class="msg ${m.role === 'student' ? 'me' : 'it'}">${m.role === 'student' ? esc(m.text) : inline(m.text)}</div>`).join('')}</div>
  <div class="row"><input type="text" id="hint" placeholder="What part is unclear?"><button class="btn ghost" data-act="hint">Ask</button></div></div>`; };
function openTopic(tid, skip) {
  UI.skip = UI.skip || {}; if (skip) UI.skip[tid + '>' + skip] = true;
  const unmet = reqOf(tid).filter(p => !known(p) && !UI.skip[tid + '>' + p]);
  S.view = 'learn';
  if (unmet.length) { UI.learn = { tid, stage: 'prereq', pre: unmet[0] }; render(); return; }
  loadLesson(tid, null);
}
async function loadLesson(tid, parent) {
  UI.learn = { tid, parent, stage: 'loading', msg: 'Writing notes from your lecture material…', chat: [] }; render();
  try { const key = tid + (parent ? ':short' : ''); if (!S.lessons[key]) { S.lessons[key] = await ai('lesson', { tid, short: !!parent }); save(); } if (UI.learn.tid !== tid) return; UI.learn.lesson = S.lessons[key]; UI.learn.stage = 'notes'; }
  catch (e) { UI.learn.error = e.message; } render();
}
async function startQuiz(tid, parent) {
  const prev = UI.learn && UI.learn.tid === tid ? UI.learn : {};
  UI.learn = { tid, parent, stage: 'loading', msg: 'Preparing your questions…', chat: prev.chat || [], lesson: prev.lesson }; render();
  try { const mistakes = S.mistakes.filter(m => m.tid === tid).slice(-4).map(m => ({ question: m.q, problem: m.why })); const out = await ai('quiz', { tid, n: parent ? 2 : 5, mistakes, round: (S.mastery[tid]?.attempts || 0) }); if (UI.learn.tid !== tid) return; UI.learn.quiz = { qs: out.questions, i: 0, ans: [] }; UI.learn.stage = 'quiz'; }
  catch (e) { UI.learn.error = e.message; } render();
}
function finishQuiz() {
  const L = UI.learn, total = L.quiz.qs.length, right = L.quiz.ans.filter(a => a.correct).length, score = right / total, now = new Date().toISOString();
  const wrong = L.quiz.qs.map((q, i) => ({ q: q.q, why: L.quiz.ans[i].misconception || L.quiz.ans[i].feedback || '', ok: L.quiz.ans[i].correct })).filter(x => !x.ok);
  wrong.forEach(w => S.mistakes.push({ tid: L.tid, q: w.q, why: w.why, at: now }));
  S.mastery[L.tid] = { score, status: score >= 0.8 ? 'strong' : score >= 0.6 ? 'ok' : 'weak', attempts: (S.mastery[L.tid]?.attempts || 0) + 1, at: now };
  L.result = { right, total, score, wrong }; L.stage = 'result'; save(); render();
}

/* ================= ORAL EXAM ================= */
const FILLERS = /\b(um+|uh+|erm+|ehm+|like|you know|basically|sort of|kind of|i mean|cioè|allora|tipo)\b/gi;
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function viewOral() {
  const sub = 'A mock oral exam on your course. The examiner pushes back when an answer is shaky, and the report shows where you fumbled.';
  if (!S.approved) return head('Oral exam', sub) + needPlan('The oral exam');
  const o = UI.oral;
  if (!o) return head('Oral exam', sub) + `<div class="card"><h3>How do you want to answer?</h3>
    <div class="row wrap" style="margin-top:12px"><button class="btn" data-act="oralStart" data-mode="voice" ${SR ? '' : 'disabled'}>Speak my answers</button><button class="btn ghost" data-act="oralStart" data-mode="text">Type my answers</button></div>
    <p class="muted small" style="margin-top:12px">${SR ? 'Voice uses your microphone. Only the transcript of what you say is kept, never the audio.' : 'Voice needs Chrome or Edge. Typing works everywhere.'} Typing is always available if you have no microphone or prefer not to speak. Five questions, about ten minutes.</p></div>
    ${S.oral.length ? `<h2 class="sec">Past mock exams</h2><div class="card">${S.oral.slice().reverse().map(r => `<div class="topic"><b>${r.grade_30}/30</b><span class="muted small">${new Date(r.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span class="sp"></span><span class="muted small">${r.fumbles.length} fumbles · ${r.loose_spots.length} loose topics</span></div>`).join('')}</div>` : ''}`;
  if (o.error) return head('Oral exam', sub) + `<div class="banner crit">${esc(o.error)} <button class="link" data-act="oralQuit">Back</button></div>`;
  if (o.state === 'report') { const r = o.report;
    return head('Your oral exam report', 'An estimate from one mock exam, not a prediction.') + `<div class="grid2"><div class="card"><div class="big">${r.grade_30}<span class="muted" style="font-size:22px">/30</span></div><p class="soft" style="margin-top:10px">${esc(r.summary)}</p></div>
      <div class="card"><h3>Next steps</h3>${list(r.next_steps)}</div></div>
      <h2 class="sec">Where you fumbled</h2><div class="card">${r.fumbles.length ? r.fumbles.map(f => `<div class="topic"><span class="chip warn">${esc(T(f.topic_id).name)}</span><span>${esc(f.what)}</span>${f.evidence ? `<span class="muted small">“${esc(f.evidence)}”</span>` : ''}</div>`).join('') : '<p class="muted">No hesitation worth flagging.</p>'}</div>
      <h2 class="sec">Loose topics</h2><div class="card">${r.loose_spots.length ? r.loose_spots.map(f => `<div class="topic"><b>${esc(T(f.topic_id).name)}</b><span class="soft small">${esc(f.why)}</span><span class="sp"></span><button class="btn ghost sm" data-act="study" data-tid="${f.topic_id}">Fix it</button></div>`).join('') + '<p class="muted small" style="margin-top:10px">These are now on your list of topics to fix.</p>' : '<p class="muted">Nothing loose in this session.</p>'}</div>
      <div class="row" style="margin-top:16px"><button class="btn" data-act="oralQuit">Done</button></div>`; }
  const q = [...o.turns].reverse().find(x => x.role === 'examiner'), n = o.turns.filter(x => x.role === 'examiner').length;
  return head('Oral exam', `Question ${Math.max(1, n)} of about ${o.total}${q ? ' · ' + esc(T(q.topic_id).name) : ''}`) + (o.state === 'thinking' ? busy(n ? 'The examiner is thinking…' : 'The examiner is getting ready…') : o.state === 'finishing' ? busy('Writing your report…') : `
    <div class="card"><p class="muted small">${q.kind === 'followup' ? 'The examiner pushes back' : 'Examiner'}</p><p class="examiner" style="margin-top:8px">${esc(q.text)}</p></div>
    <div class="card">${o.mode === 'voice' ? `<div class="row between"><span class="rec" id="rec"><i></i>${o.speaking ? 'Listen to the question…' : 'Listening. Speak when you are ready.'}</span></div><div class="heard" id="heard" style="margin-top:12px">${esc(o.heard || '')}</div>`
      : `<label for="oralText">Your answer</label><textarea id="oralText" style="min-height:120px" placeholder="Answer as you would out loud"></textarea>`}
      <div class="row wrap" style="margin-top:14px"><button class="btn" data-act="oralDone">I'm done answering</button><button class="link" data-act="oralQuit">Stop the exam</button></div></div>`);
}
const speak = text => new Promise(ok => { try { const u = new SpeechSynthesisUtterance(text); u.lang = 'en-GB'; u.rate = 1; u.onend = u.onerror = () => ok(); speechSynthesis.cancel(); speechSynthesis.speak(u); setTimeout(ok, 20000); } catch { ok(); } });
function listen() {
  const o = UI.oral; if (!o || !SR) return; o.base = o.base || '';
  const r = o.rec = new SR(); r.continuous = true; r.interimResults = true; r.lang = 'en-US';
  r.onresult = e => { const now = Date.now(); if (!o.first) o.first = now; if (o.last && now - o.last > 3000) o.pauses++; o.last = now; let t = ''; for (const x of e.results) t += x[0].transcript + ' '; o.cur = t; o.heard = (o.base + ' ' + t).trim(); const el = $('#heard'); if (el) el.textContent = o.heard; };
  r.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { o.listening = false; o.error = 'The microphone is blocked. Allow it in the browser, or type your answers instead.'; render(); } };
  r.onend = () => { if (o.listening && UI.oral === o) { o.base = o.heard || ''; o.cur = ''; try { r.start(); } catch { } } };
  o.listening = true; try { r.start(); } catch { }
}
async function oralNext() {
  const o = UI.oral, asked = o.turns.filter(x => x.role === 'examiner').length;
  if (asked >= o.total + 2 || (asked >= o.total && o.turns[o.turns.length - 2]?.kind !== 'question')) return oralFinish();
  o.state = 'thinking'; render();
  try {
    const out = await ai('oral_turn', { history: o.turns, focus: S.graph.topics.filter(t => st(t.id) === 'weak').map(t => t.id) }); if (UI.oral !== o) return;
    if (asked >= o.total && out.kind !== 'followup') return oralFinish();
    o.turns.push({ role: 'examiner', text: out.say, topic_id: out.topic_id, kind: out.kind });
    Object.assign(o, { state: 'answering', heard: '', base: '', cur: '', first: null, last: null, pauses: 0, speaking: o.mode === 'voice' }); render();
    if (o.mode === 'voice') { await speak(out.say); if (UI.oral !== o) return; o.speaking = false; o.t0 = Date.now(); const el = $('#rec'); if (el) el.innerHTML = '<i></i>Listening. Speak when you are ready.'; listen(); }
    else { o.t0 = Date.now(); const ta = $('#oralText'); if (ta) { ta.focus(); ta.addEventListener('keydown', () => { if (!o.first) o.first = Date.now(); }, { once: true }); } }
  } catch (e) { o.error = e.message; render(); }
}
async function oralFinish() {
  const o = UI.oral; o.state = 'finishing'; render();
  try { const r = await ai('oral_report', { history: o.turns }); if (UI.oral !== o) return; r.at = new Date().toISOString(); S.oral.push(r);
    r.loose_spots.forEach(l => { S.mastery[l.topic_id] = { score: Math.min(S.mastery[l.topic_id]?.score ?? 0.4, 0.4), status: 'weak', attempts: S.mastery[l.topic_id]?.attempts || 0, at: r.at }; S.mistakes.push({ tid: l.topic_id, q: 'Oral exam', why: l.why, at: r.at }); });
    logExample('oral exam', { transcript: o.turns, report: r }); o.report = r; o.state = 'report'; save(); }
  catch (e) { o.error = e.message; } render();
}

/* ================= COURSE MAP ================= */
function layout() {
  const g = S.graph, lvl = {}, depth = (id, seen = new Set()) => { if (lvl[id] != null) return lvl[id]; if (seen.has(id)) return 0; seen.add(id); return lvl[id] = reqOf(id).length ? 1 + Math.max(...reqOf(id).map(p => depth(p, seen))) : 0; };
  g.topics.forEach(t => depth(t.id)); const rows = []; g.topics.forEach(t => (rows[lvl[t.id]] = rows[lvl[t.id]] || []).push(t));
  const W = Math.max(960, Math.max(...rows.map(r => r.length)) * 220), pos = {};
  rows.forEach((r, y) => r.forEach((t, i) => pos[t.id] = { x: W * (i + 1) / (r.length + 1), y: 46 + y * 108 }));
  return { pos, W, H: 46 + (rows.length - 1) * 108 + 54 };
}
function viewMap() {
  const sub = 'Every topic, what it builds on, where it is covered and how often it is examined. The plan, the foundation checks and the answers below all come from this map.';
  if (!S.graph) return head('Course map', sub) + (S.role === 'student' ? needPlan('The course map') : '<div class="card"><p class="muted">No course map yet. It is built when material is uploaded and a plan is created.</p></div>');
  const g = S.graph, { pos, W, H } = layout(), sel = UI.sel && T(UI.sel) ? UI.sel : null, cut = s => s.length > 24 ? s.slice(0, 23) + '…' : s;
  const edges = g.requires.filter(e => pos[e.from] && pos[e.to]).map(e => { const a = pos[e.to], b = pos[e.from]; return `<path class="edge ${sel && (e.from === sel || e.to === sel) ? 'hot' : ''}" marker-end="url(#arr)" d="M${a.x},${a.y + 22} C${a.x},${a.y + 62} ${b.x},${b.y - 66} ${b.x},${b.y - 26}"/>`; }).join('');
  const nodes = g.topics.map(t => { const p = pos[t.id]; return `<g class="node ${st(t.id)} ${sel === t.id ? 'sel' : ''}" data-act="sel" data-tid="${t.id}" tabindex="0" role="button" aria-label="${esc(t.name)}"><rect x="${p.x - 92}" y="${p.y - 22}" width="184" height="44" rx="11"/><text x="${p.x}" y="${p.y + 5}" text-anchor="middle" style="pointer-events:none">${esc(cut(t.name))}</text>${imp(t.id) ? `<text x="${p.x + 84}" y="${p.y - 27}" text-anchor="end" style="font-size:11px;fill:var(--warn);pointer-events:none">${imp(t.id)} exam q.</text>` : ''}</g>`; }).join('');
  let panel = '<p class="muted">Select a topic to see its facts, where they come from, and to correct them.</p>';
  if (sel) { const t = T(sel), others = g.topics.filter(x => x.id !== sel && !reqOf(sel).includes(x.id));
    panel = `<div class="row between wrap"><h3>${esc(t.name)}</h3>${statusChip(sel)}</div><p class="soft" style="margin-top:6px">${esc(t.summary)}</p>
      <p class="muted small" style="margin-top:8px">Covered in: ${t.sources.map(s => esc(s.source + ', ' + s.loc)).join(' · ') || 'no source recorded'} · added by ${esc(t.by)}, ${t.at.slice(0, 10)}</p>
      <p class="small" style="margin-top:14px;font-weight:600">Requires</p>${g.requires.filter(e => e.from === sel && T(e.to)).map(e => `<div class="topic"><b>${esc(T(e.to).name)}</b><span class="soft small">${esc(e.why)}</span><span class="muted small">(${esc(e.by)}, ${e.at.slice(0, 10)})</span><span class="sp"></span><button class="link" data-act="rmEdge" data-to="${e.to}">Remove link</button></div>`).join('') || '<p class="muted small">Nothing.</p>'}
      <div class="row" style="margin-top:8px"><select id="addPre" style="max-width:300px"><option value="">Add a missing prerequisite…</option>${others.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><button class="btn ghost sm" data-act="addEdge">Add</button></div>
      <p class="small" style="margin-top:14px;font-weight:600">Past exam questions that test it</p>${list(g.questions.filter(q => q.tests.includes(sel)).map(q => q.text))}`; }
  const weak = g.topics.find(t => st(t.id) === 'weak'), top = [...g.topics].sort((a, b) => reqOf(b.id).length - reqOf(a.id).length)[0];
  const sugg = [`What do I need before ${top.name}?`, weak ? `Why am I struggling with ${weak.name}?` : 'Which topics come up most in past exams?', 'What is the pass rate of this exam?'];
  const a = UI.mapAns;
  return head('Course map', sub) + `<div class="mapwrap"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Course map"><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,1 L9,5 L0,9 Z" fill="#56617a"/></marker></defs>${edges}${nodes}</svg></div>
  <p class="muted small" style="margin-top:8px">Arrows point from a foundation to the topic built on it. ${g.topics.length} topics, ${g.requires.length} links, ${g.questions.length} past exam questions. Border colour shows your last quiz result.</p>
  <div class="card" style="margin-top:14px">${panel}</div>
  <h2 class="sec">Ask the course map</h2><div class="card"><p class="muted small">Answers use only the facts in the map and show their path. If the map does not know, it says so.</p>
    <div class="row" style="margin-top:10px"><input type="text" id="mapQ" placeholder="e.g. What do I need before normalization?" value="${esc(UI.mapQ || '')}"><button class="btn" data-act="askMap" ${UI.mapBusy ? 'disabled' : ''}>${UI.mapBusy ? 'Checking…' : 'Ask'}</button></div>
    <div class="row wrap" style="margin-top:10px">${sugg.map(s => `<button class="btn ghost sm" data-act="askMap" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div>
    ${a ? (a.error ? `<div class="banner crit" style="margin-top:14px">${esc(a.error)}</div>` : `<div class="banner ${a.in_graph ? '' : 'warn'}" style="margin-top:14px">${a.in_graph ? '' : '<b>Not in the course map.</b><br>'}<span class="soft">${esc(a.answer)}</span></div>
      ${a.path.length ? `<p class="small" style="margin-top:14px;font-weight:600">Reasoning path</p><ol class="clean path">${a.path.map(p => `<li>${esc(p)}</li>`).join('')}</ol>` : ''}${a.sources.length ? `<p class="muted small" style="margin-top:10px">Sources: ${a.sources.map(esc).join(' · ')}</p>` : ''}`) : ''}</div>`;
}

/* ================= QUESTIONS and PROFESSOR ================= */
const byTopic = (attended) => { const m = {}; DOUBTS.filter(d => d.topic_id && S.graph && T(d.topic_id) && !d.resolved && (attended == null || d.attended === attended)).forEach(d => (m[d.topic_id] = m[d.topic_id] || []).push(d)); return Object.entries(m).sort((a, b) => b[1].length - a[1].length); };
const flaggedTopics = () => byTopic(true).filter(([, ds]) => ds.length >= FLAG_AT);
function viewQuestions() {
  const sub = 'Ask anything about a lecture topic. When many students who were in the lecture ask about the same topic, the professor is told, without names.';
  if (!S.graph) return head('Questions', sub) + needPlan('Asking questions');
  const a = UI.doubt, faq = byTopic(true);
  return head('Questions', sub) + `<div class="card"><div class="field"><label for="dq">Your question</label><textarea id="dq" placeholder="e.g. I don't get why BCNF is stricter than 3NF">${esc(UI.dq || '')}</textarea></div>
    <div class="field"><label>Were you at the lecture on this topic?</label><div class="row"><label class="row" style="margin:0;font-weight:400;gap:6px"><input type="radio" name="att" value="yes" ${UI.att !== 'no' ? 'checked' : ''}> Yes</label><label class="row" style="margin:0;font-weight:400;gap:6px"><input type="radio" name="att" value="no" ${UI.att === 'no' ? 'checked' : ''}> No</label></div></div>
    <button class="btn" style="margin-top:14px" data-act="askDoubt" ${UI.doubtBusy ? 'disabled' : ''}>${UI.doubtBusy ? 'Thinking…' : 'Ask'}</button>
    ${a ? (a.error ? `<div class="banner crit" style="margin-top:14px">${esc(a.error)}</div>` : `<div class="banner" style="margin-top:14px">${a.topic_id ? `<span class="chip acc">${esc(T(a.topic_id).name)}</span><br>` : ''}<span class="soft">${inline(a.reply)}</span>${a.check_question ? `<p style="margin-top:10px"><b>Check yourself:</b> ${esc(a.check_question)}</p>` : ''}</div>
      ${a.topic_id ? `<p class="muted small" style="margin-top:8px">${a.attended ? 'Saved without your name. If enough classmates who attended ask about this topic, your professor will see the count.' : 'Saved without your name. Questions from students who missed the lecture do not count against the lecture.'}</p>` : ''}`) : ''}</div>
  <h2 class="sec">What the class is asking</h2><div class="card">${faq.length ? faq.map(([id, ds]) => `<div style="padding:10px 0;border-bottom:1px solid var(--line)"><div class="row between"><b>${esc(T(id).name)}</b><span class="chip ${ds.length >= FLAG_AT ? 'warn' : ''}">${ds.length} question${ds.length > 1 ? 's' : ''}</span></div>${list(ds.slice(-3).map(d => d.text))}</div>`).join('') : '<p class="muted">No questions yet from students who attended.</p>'}</div>`;
}
function viewInsights() {
  const sub = `Topics where at least ${FLAG_AT} students who attended your lecture are still confused. You see counts and anonymous questions, never who asked.`;
  if (!S.graph) return head('Class insights', sub) + '<div class="card"><p class="muted">No course map yet. Sign in as a student, upload the course material and build a plan first.</p></div>';
  const fl = flaggedTopics(), watch = byTopic(true).filter(([, ds]) => ds.length < FLAG_AT), missed = Object.fromEntries(byTopic(false).map(([id, ds]) => [id, ds.length]));
  return head('Class insights', sub) + `${fl.length ? fl.map(([id, ds]) => { const s = (UI.sugg || {})[id];
    return `<div class="card"><div class="row between wrap"><h2>${esc(T(id).name)}</h2><span class="chip warn">${ds.length} attending students confused</span></div>
      <p class="muted small" style="margin-top:6px">${missed[id] ? `${missed[id]} more question${missed[id] > 1 ? 's' : ''} came from students who missed the lecture and are not counted. ` : ''}${reqOf(id).length ? 'Builds on: ' + reqOf(id).map(p => esc(T(p).name)).join(', ') + '.' : ''}</p>
      <p class="small" style="margin-top:12px;font-weight:600">What they ask</p>${list(ds.slice(-5).map(d => d.text))}
      ${s ? (s.error ? `<div class="banner crit" style="margin-top:12px">${esc(s.error)}</div>` : `<div class="banner" style="margin-top:14px"><b>A suggestion, for you to judge</b><p class="soft" style="margin-top:6px"><b>Pattern:</b> ${esc(s.pattern)}</p><p class="soft" style="margin-top:6px"><b>Another approach:</b> ${esc(s.new_approach)}</p><p class="soft" style="margin-top:6px"><b>Five-minute activity:</b> ${esc(s.activity)}</p><p class="soft" style="margin-top:6px"><b>Check the class with:</b> ${esc(s.check_question)}</p></div>`) : ''}
      <div class="row wrap" style="margin-top:14px"><button class="btn" data-act="suggest" data-tid="${id}" ${UI.suggBusy === id ? 'disabled' : ''}>${UI.suggBusy === id ? 'Reading the questions…' : s ? 'Suggest again' : 'Suggest another way to teach it'}</button><button class="btn ghost" data-act="resolve" data-tid="${id}">I've revisited it in class</button></div></div>`; }).join('') : '<div class="card"><p class="muted">No topic has reached the threshold. Nothing needs your attention right now.</p></div>'}
  ${watch.length ? `<h2 class="sec">Below the threshold</h2><div class="card">${watch.map(([id, ds]) => `<div class="topic"><b>${esc(T(id).name)}</b><span class="sp"></span><span class="mono muted">${ds.length} of ${FLAG_AT}</span></div>`).join('')}</div>` : ''}
  <div class="row" style="margin-top:18px"><button class="btn ghost sm" data-act="demoClass">Load demo class data</button><span class="muted small">Adds example questions from an invented class, so this screen can be shown with one student.</span></div>`;
}

/* ---------- offline copy and exports ---------- */
function download(name, html) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:16px/1.55 system-ui,sans-serif;max-width:820px;margin:40px auto;padding:0 20px;color:#111}h1,h2,h3{line-height:1.2}h2{margin-top:36px;border-top:1px solid #ccc;padding-top:20px}.cite{font-size:12px;color:#555;border:1px solid #bbb;border-radius:4px;padding:0 4px}pre{white-space:pre-wrap;background:#f4f4f4;padding:12px;border-radius:6px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px 10px;text-align:left}</style><h1>${esc(title)}</h1>${body}`;
function offlineCopy() {
  const d = S.decision, weak = S.graph.topics.filter(t => st(t.id) === 'weak');
  download('campusmind-offline.html', page('CampusMind offline copy: ' + S.brief.course, `<p>Saved ${new Date().toLocaleString('en-GB')}. ${esc(d.realism.message)}</p>
    <h2>Plan</h2><table><tr><th>Day</th><th>Hours</th><th>Topics</th><th>Check</th></tr>${d.days.map(x => `<tr><td>${x.day}</td><td>${x.hours}</td><td>${x.topic_ids.map(id => esc(T(id).name)).join(', ') || esc(x.focus)}</td><td>${esc(x.check || '')}</td></tr>`).join('')}</table>
    <h2>Topics to fix</h2>${weak.length ? '<ul>' + weak.map(t => `<li>${esc(t.name)}</li>`).join('') + '</ul>' : '<p>None right now.</p>'}
    <h2>Mistake log</h2>${S.mistakes.length ? '<ul>' + S.mistakes.map(m => `<li><b>${esc(T(m.tid)?.name || '')}</b>: ${esc(m.q)}<br>${esc(m.why)}</li>`).join('') + '</ul>' : '<p>Empty.</p>'}
    <h2>Past exam questions by topic</h2>${S.graph.topics.map(t => { const qs = S.graph.questions.filter(q => q.tests.includes(t.id)); return qs.length ? `<h3>${esc(t.name)}</h3><ul>${qs.map(q => `<li>${esc(q.text)}</li>`).join('')}</ul>` : ''; }).join('')}
    <h2>Your notes</h2>${Object.entries(S.lessons).filter(([k]) => !k.includes(':')).map(([k, n]) => md(n.notes)).join('<hr>') || '<p>No notes opened yet.</p>'}`));
}
function exportExamples() {
  download('campusmind-example-interactions.html', page('CampusMind example interactions', `<p>Recorded from real use of the prototype on ${new Date().toLocaleDateString('en-GB')}.</p>` + (S.examples.map(e => `<h2>${esc(e.kind)} · ${new Date(e.at).toLocaleTimeString('en-GB')}</h2><pre>${esc(JSON.stringify(e, (k, v) => k === 'kind' || k === 'at' ? undefined : v, 2))}</pre>`).join('') || '<p>Nothing recorded yet. Use the tutor hints, the course map questions and the oral exam first.</p>')));
}

/* ---------- actions ---------- */
const refreshDoubts = async () => { DOUBTS = (await req('/api/doubts')).doubts || []; };
const act = {
  role: async d => { S.role = d.role; S.view = d.role === 'student' ? 'plan' : 'insights'; await refreshDoubts(); save(); render(); },
  signout: () => { S.role = null; UI = {}; speechSynthesis?.cancel(); save(); render(); },
  reset: async () => { if (!confirm('Delete the uploaded material, the plan and all progress on this computer?')) return; await req('/api/reset', 'POST'); S = S0(); UI = {}; DOUBTS = []; STATUS = await req('/api/status'); MODE = ''; render(); },
  go: async d => { if (UI.oral && UI.oral.state !== 'report' && d.view !== 'oral') act.oralQuit(); S.view = d.view; if (d.view === 'learn') UI.learn = null; if (d.view === 'questions' || d.view === 'insights') await refreshDoubts(); save(); render(); window.scrollTo(0, 0); },
  sample: async () => { STATUS.files = (await req('/api/sample', 'POST')).files; STATUS.sample = true; S.graph = null; UI.upErr = null; render(); },
  clearMat: async () => { STATUS.files = (await req('/api/material', 'DELETE')).files; STATUS.sample = false; S.graph = null; render(); },
  build: () => { const n = (id, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+$('#' + id).value) || lo)); S.setup = { days: n('days', 1, 60), hours: n('hours', 1, 14), target: n('target', 18, 30), examType: $('#examType').value, worries: $('#worries').value.trim() }; buildPlan(); },
  answerAsk: () => { const a = UI.ask; const answers = a.questions.map((q, i) => ({ question: q.question, answer: $('#ask' + i).value.trim() || 'No answer given.' })); UI.ask = null; render(); a.res(answers); },
  cancelBuild: () => { UI.build = null; render(); },
  approve: () => { S.approved = true; logExample('plan approved by the student', { brief: S.brief, realism: S.decision.realism }); save(); render(); window.scrollTo(0, 0); },
  change: async () => { const fb = $('#feedback').value.trim(); if (!fb) { $('#feedback').focus(); return; } UI.changing = true; UI.reErr = null; render(); try { S.decision = await ai('orchestrate', { brief: S.brief, proposals: S.proposals, assumptions: S.assumptions, feedback: fb }); logExample('student asked for a plan change', { request: fb, new_reasoning: S.decision.why }); save(); } catch (e) { UI.reErr = e.message; } UI.changing = false; render(); },
  restart: () => { Object.assign(S, { decision: null, proposals: null, brief: null, approved: false }); save(); render(); },
  rebuild: () => { if (confirm('Build a new plan? Your quiz results and notes are kept.')) act.restart(); },
  offline: offlineCopy, examples: exportExamples,
  study: d => openTopic(d.tid, d.skip), closeLearn: () => { UI.learn = null; render(); },
  preKnow: () => startQuiz(UI.learn.pre, UI.learn.tid), preExplain: () => loadLesson(UI.learn.pre, UI.learn.tid),
  startQuiz: () => startQuiz(UI.learn.tid, UI.learn.parent), retry: () => startQuiz(UI.learn.tid, UI.learn.parent),
  reread: () => { const L = UI.learn; if (L.lesson) { L.stage = 'notes'; render(); } else loadLesson(L.tid, L.parent); },
  nextTopic: () => { const order = S.decision.days.flatMap(x => x.topic_ids), next = order.find(id => !known(id)); if (next) openTopic(next); else { UI.learn = null; S.view = 'plan'; render(); } },
  pick: d => { const L = UI.learn, q = L.quiz.qs[L.quiz.i], i = +d.i; L.quiz.ans[L.quiz.i] = { pick: i, correct: i === q.answer, feedback: q.explain, misconception: i === q.answer ? '' : 'Chose "' + q.options[i].slice(0, 80) + '"' }; render(); },
  submitShort: async () => { const L = UI.learn, q = L.quiz.qs[L.quiz.i], text = $('#short').value.trim(); if (!text) return; L.grading = true; L.quiz.ans[L.quiz.i] = null; const keep = text; render(); $('#short').value = keep;
    try { const r = await ai('grade', { tid: L.tid, q: q.q, rubric: q.rubric, answer: text }); L.quiz.ans[L.quiz.i] = { text, ...r }; } catch (e) { L.quiz.ans[L.quiz.i] = { text, correct: false, feedback: 'Could not check this answer: ' + e.message, misconception: '' }; } L.grading = false; render(); },
  nextQ: () => { const L = UI.learn; if (L.quiz.i + 1 < L.quiz.qs.length) { L.quiz.i++; render(); } else finishQuiz(); },
  hint: async () => { const L = UI.learn, el = $('#hint'), text = el.value.trim(); if (!text) return; L.chat.push({ role: 'student', text }); render();
    try { const r = await ai('tutor', { tid: L.tid, history: L.chat }); L.chat.push({ role: 'tutor', text: r.reply }); logExample(r.held_boundary ? 'tutor held its boundary' : 'tutor hint', { topic: T(L.tid).name, student: text, tutor: r.reply }); save(); } catch (e) { L.chat.push({ role: 'tutor', text: 'Could not reach the tutor: ' + e.message }); } render(); $('#hint')?.focus(); },
  oralStart: d => { UI.oral = { mode: d.mode, turns: [], total: 5, state: 'thinking' }; oralNext(); },
  oralDone: () => { const o = UI.oral; if (!o || o.state !== 'answering') return; o.listening = false; try { o.rec?.stop(); } catch { } speechSynthesis?.cancel();
    const text = (o.mode === 'voice' ? o.heard : $('#oralText').value).trim() || '(no answer)', now = Date.now(), nw = text.split(/\s+/).length;
    o.turns.push({ role: 'student', text, metrics: { latency_s: Math.round(((o.first || now) - o.t0) / 100) / 10, duration_s: Math.round((now - o.t0) / 1000), words: nw, fillers: (text.match(FILLERS) || []).length, long_pauses: o.pauses || 0 } }); oralNext(); },
  oralQuit: () => { const o = UI.oral; if (o) { o.listening = false; try { o.rec?.stop(); } catch { } } speechSynthesis?.cancel(); UI.oral = null; render(); },
  sel: d => { UI.sel = d.tid; render(); },
  rmEdge: d => { S.graph.requires = S.graph.requires.filter(e => !(e.from === UI.sel && e.to === d.to)); save(); render(); },
  addEdge: () => { const to = $('#addPre').value, from = UI.sel; if (!to) return; const loops = (a, b, seen = new Set()) => a === b || (!seen.has(a) && (seen.add(a), reqOf(a).some(p => loops(p, b, seen)))); if (loops(to, from)) { alert('That would make a circle: ' + T(to).name + ' already depends on ' + T(from).name + '.'); return; }
    S.graph.requires.push({ from, to, why: 'Added by hand.', by: S.role === 'professor' ? 'Professor' : 'Student', at: new Date().toISOString() }); save(); render(); },
  askMap: async d => { const q = d.q || $('#mapQ').value.trim(); if (!q) return; UI.mapQ = q; UI.mapBusy = true; UI.mapAns = null; render(); try { UI.mapAns = await ai('graph_answer', { question: q }); logExample(UI.mapAns.in_graph ? 'course map answer' : 'course map: not in the graph', { question: q, ...UI.mapAns }); save(); } catch (e) { UI.mapAns = { error: e.message }; } UI.mapBusy = false; render(); },
  askDoubt: async () => { const q = $('#dq').value.trim(), attended = document.querySelector('input[name=att]:checked').value === 'yes'; if (!q) return; UI.dq = q; UI.att = attended ? 'yes' : 'no'; UI.doubtBusy = true; UI.doubt = null; render();
    try { const r = await ai('doubt', { question: q, attended }); UI.doubt = { ...r, attended }; if (r.topic_id) DOUBTS = (await req('/api/doubts', 'POST', { text: q, topic_id: r.topic_id, attended })).doubts; logExample('class question (' + (attended ? 'attended' : 'missed the lecture') + ')', { question: q, reply: r.reply, check: r.check_question }); UI.dq = ''; save(); } catch (e) { UI.doubt = { error: e.message }; } UI.doubtBusy = false; render(); },
  suggest: async d => { UI.suggBusy = d.tid; render(); UI.sugg = UI.sugg || {}; try { UI.sugg[d.tid] = await ai('prof_suggest', { tid: d.tid, questions: DOUBTS.filter(x => x.topic_id === d.tid && x.attended && !x.resolved).map(x => x.text).slice(-12) }); } catch (e) { UI.sugg[d.tid] = { error: e.message }; } UI.suggBusy = null; render(); },
  resolve: async d => { DOUBTS = (await req('/api/doubts/resolve', 'POST', { topic_id: d.tid })).doubts; render(); },
  demoClass: async () => { DOUBTS = (await req('/api/doubts/demo', 'POST', { graph: S.graph })).doubts; render(); }
};
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (!el || el.disabled) return; if (el.tagName === 'A') return; e.preventDefault(); Promise.resolve(act[el.dataset.act](el.dataset, el)).catch(err => { console.error(err); alert(err.message); }); });
document.addEventListener('keydown', e => { if (e.key !== 'Enter') return; const id = e.target.id; if (id === 'hint') act.hint(); else if (id === 'mapQ') act.askMap({}); else if (/^ask\d/.test(id)) act.answerAsk(); else if (e.target.closest?.('.node')) act.sel(e.target.closest('.node').dataset); });
document.addEventListener('change', async e => {
  const inp = e.target; if (inp.type !== 'file' || !inp.files.length) return; UI.upErr = null; const files = [];
  try { for (const f of inp.files) { UI.uploading = f.name; render(); files.push({ name: f.name, kind: inp.dataset.kind, pages: await readFile(f) }); }
    STATUS.files = (await req('/api/material', 'POST', { files })).files; STATUS.sample = false; S.graph = null; }
  catch (err) { UI.upErr = err.message; }
  UI.uploading = null; render();
});

(async function start() {
  try { STATUS = await req('/api/status'); const st0 = (await req('/api/state')).state; if (st0) S = { ...S0(), ...st0 }; await refreshDoubts(); } catch (e) { console.error(e); }
  render();
})();
