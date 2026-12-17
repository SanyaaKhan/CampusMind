# CampusMind: know what you really know before the exam

An exam coach built on a student's own course material, with the professor in the loop.

I built CampusMind with my teammate Owes Mehboob ([Owes-UX](https://github.com/Owes-UX)) for the AI on Campus challenge at Student Tech Clash 2026, organised by Reply in Rome on 14 November 2026. This is my copy of the team project; the original is [Owes-UX/campusmind](https://github.com/Owes-UX/campusmind). We used AI coding assistants while building it.

Team: Sanya Khan and Owes Mehboob.

## Run it
1. Install Node.js 18 or newer.
2. Copy `.env.example` to `.env` and paste the OpenAI key after `OPENAI_API_KEY=`. Change `OPENAI_MODEL` if the key only allows another model.
3. Run `node server.js` (on Windows, double-click `start.bat`) and open http://localhost:3000 in Chrome or Edge.

The key stays in `.env` on this computer. It is never sent to the browser and `.gitignore` keeps it out of git.
Without a key, or if the live model fails, the app switches to offline mode: simpler answers built from the saved material.

## What it does
- **Plan**: upload lecture notes, past exam questions, syllabus and tips. Four agents build a day-by-day plan; the student approves it.
- **Learn**: per topic, a foundation check from the course map, notes that cite the lecture they come from, a scored quiz, a mistake log, hints that never give the answer.
- **Oral exam**: spoken or typed mock oral. The examiner pushes back on shaky answers; the report lists fumbles and loose topics.
- **Course map**: the knowledge graph. Click a topic to see its facts and where they come from, fix a wrong link, or ask a question answered only from the graph.
- **Questions / Class insights**: students ask about a topic and say whether they attended. When 5 attending students are confused about one topic, the professor sees the count, anonymous questions and a suggested new approach.

## Where the deliverables are
| Deliverable | Where |
|---|---|
| Level 2 agent instructions (ROLE, GOAL, KNOWLEDGE, RULES, PROCEDURE, MEMORY) | `agents.js`, one spec per agent |
| Material and actions | Material: uploaded files, split into cited chunks (`server.js`). Actions: build a plan, score a quiz, log mistakes, add topics to fix, flag a topic to the professor, export an offline copy |
| Example interactions, including a held boundary | Plan screen, "Export example interactions" (recorded from real use) |
| Level 3A multi-agent | Diagnoser → Planner, Tutor, Examiner (same brief, run in parallel) → Orchestrator, with a clarification loop and student approval. Code: `buildPlan()` in `public/app.js` |
| Level 3B knowledge graph | Built by `extract_graph`, queried by `graph_answer` (facts only, reasoning path, sources, "not in the course map") |

## Ontology (kept small on purpose)
| Class | Why it exists |
|---|---|
| Topic | The unit a student studies and an examiner asks about |
| Source (file, page or slide) | So every fact can be traced to the course material |
| PastExamQuestion | Shows what is actually examined |
| QuizAttempt (student, score, date) | Lets the map explain a student's difficulty |

| Relationship | Why it exists |
|---|---|
| Topic **requires** Topic | Orders the plan and drives the foundation check |
| Topic **coveredIn** Source | Grounds notes and answers |
| PastExamQuestion **tests** Topic | Ranks topics by exam frequency |
| QuizAttempt **on** Topic | "You struggle with B because it requires A, and your quiz on A was weak" |

Every topic and link stores who added it and when (AI extraction, student or professor).
Validation: the server drops links to unknown topics, self-links and circular links; people can remove or add links on the Course map screen. Write here what you checked by hand and what you corrected.

## Limits we know about
- Sign-in is a role switch. The real service would use the university single sign-on.
- Voice needs Chrome or Edge and a connection; typing always works. Only transcripts are kept, never audio.
- Scanned PDFs without text cannot be read.
- "Demo class data" on the professor screen is invented, to show the flag with one student.
- The sample Databases course is demo material written for the prototype.
