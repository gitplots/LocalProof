'use strict';
const $ = s => document.querySelector(s);
const ta = $('#editor'), backdrop = $('#backdrop'), issuesEl = $('#issues');
/* global api -- exposed by preload.cjs */

const state = {
  harper: [],        // lints from the rule checker
  ai: [],            // lints from the AI deep check
  dismissed: new Set(),
  prevText: '',
  activeKey: null,
  lintSeq: 0,
  ready: false,
  models: [],
  model: '',
  job: null,         // running Ollama job { id, kind }
  rewrite: null,     // { start, end, original, text }
  external: false,   // the editor holds text from another app (Ctrl+Alt+G)
  setAside: null,    // the editor's own text while it holds text from another app
  aiPartial: false,  // the last AI check could only show the changes it explained
};

// ---------- helpers ----------
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const keyOf = l => `${l.source}:${l.start}:${l.end}`;
const dismissKey = l => `${l.source}|${l.problem}|${l.source === 'ai' ? (l.suggestions[0]?.text ?? '') : l.message}`;
const STYLE_KINDS = new Set(['Style', 'Readability', 'WordChoice', 'Enhancement', 'Redundancy', 'Repetition', 'Formatting']);
const classOf = l => l.source === 'ai' ? 'ai' : l.kind === 'Spelling' ? 'spelling' : STYLE_KINDS.has(l.kind) ? 'style' : 'grammar';
const showWs = s => s.replace(/ /g, '␣').replace(/\n/g, '↵').replace(/\t/g, '⇥');

function visibleLints() {
  const text = ta.value;
  const all = [...state.ai, ...state.harper.filter(h => !state.ai.some(a => a.start < h.end && h.start < a.end))]
    .filter(l => l.end <= text.length && l.start < l.end && !state.dismissed.has(dismissKey(l)));
  return all.sort((a, b) => a.start - b.start || a.end - b.end);
}

// ---------- rendering ----------
function renderBackdrop(lints) {
  const text = ta.value;
  let html = '', pos = 0;
  for (const l of lints) {
    if (l.start < pos) continue; // overlapping: first one wins
    const piece = text.slice(l.start, l.end);
    html += esc(text.slice(pos, l.start));
    html += `<mark class="${classOf(l)}${/^\s+$/.test(piece) ? ' ws' : ''}${keyOf(l) === state.activeKey ? ' active' : ''}">${esc(piece)}</mark>`;
    pos = l.end;
  }
  backdrop.innerHTML = html + esc(text.slice(pos)) + '\n';
  backdrop.scrollTop = ta.scrollTop;
}

function renderIssues(lints) {
  $('#issueCount').textContent = String(lints.length);
  issuesEl.textContent = '';
  if (!lints.length) {
    const d = document.createElement('div'); d.className = 'empty';
    d.textContent = ta.value.trim() ? 'No issues found.' : 'Issues will appear here as you write.';
    issuesEl.append(d); return;
  }
  for (const l of lints) {
    const card = document.createElement('div');
    card.className = `card ${classOf(l)}${keyOf(l) === state.activeKey ? ' active' : ''}`;
    card.dataset.key = keyOf(l);
    const kind = document.createElement('div'); kind.className = 'kind'; kind.textContent = l.label === 'Miscellaneous' ? 'Grammar' : l.label;
    const prob = document.createElement('div'); prob.className = 'problem'; prob.textContent = showWs(l.problem);
    const msg = document.createElement('div'); msg.className = 'msg'; msg.textContent = l.message.replace(/`([^`]*)`/g, '“$1”');
    const sugs = document.createElement('div'); sugs.className = 'sugs';
    for (const s of l.suggestions) {
      const b = document.createElement('button'); b.className = 'sug';
      b.textContent = s.kind === 'remove' ? 'Remove' : s.kind === 'insertAfter' ? `Add “${showWs(s.text)}”` : (showWs(s.text) || 'Remove');
      b.addEventListener('click', e => { e.stopPropagation(); applySuggestion(l, s); });
      sugs.append(b);
    }
    const more = document.createElement('div'); more.className = 'more';
    const dis = document.createElement('button'); dis.className = 'link'; dis.textContent = 'Dismiss';
    dis.addEventListener('click', e => { e.stopPropagation(); state.dismissed.add(dismissKey(l)); render(); });
    more.append(dis);
    if (l.source === 'harper' && l.rule && l.kind !== 'Spelling') {
      const ig = document.createElement('button'); ig.className = 'link ignoreRule'; ig.textContent = 'Ignore this rule';
      ig.title = 'Stop showing this kind of suggestion. You can turn it back on in Settings.';
      ig.addEventListener('click', async e => { e.stopPropagation(); renderRules(await api.ignoreRule(l.rule)); scheduleLint(0); });
      more.append(ig);
    }
    if (l.kind === 'Spelling' && l.source === 'harper') {
      const add = document.createElement('button'); add.className = 'link'; add.textContent = 'Add to dictionary';
      add.addEventListener('click', async e => { e.stopPropagation(); renderWords(await api.addWord(l.problem)); scheduleLint(0); });
      more.append(add);
    }
    card.append(kind, prob, msg, sugs, more);
    card.addEventListener('click', () => { state.activeKey = keyOf(l); ta.focus(); ta.setSelectionRange(l.start, l.end); render(); });
    issuesEl.append(card);
  }
}

function renderCounts(lints) {
  const t = ta.value, words = (t.match(/\S+/g) || []).length;
  $('#counts').textContent = `${words} word${words === 1 ? '' : 's'} · ${t.length} characters`;
  if (state.ready) $('#status').textContent = !t.trim() ? 'Ready' : lints.length ? `${lints.length} issue${lints.length === 1 ? '' : 's'} to review` : 'Looks good';
}

function render() {
  const lints = visibleLints();
  if (state.activeKey && !lints.some(l => keyOf(l) === state.activeKey)) state.activeKey = null;
  renderBackdrop(lints); renderIssues(lints); renderCounts(lints);
}

// ---------- editing ----------
function shiftLints(list, prev, next) {
  // Keep lint offsets valid across an edit: shift those after it, drop those it touched.
  let p = 0; const max = Math.min(prev.length, next.length);
  while (p < max && prev[p] === next[p]) p++;
  let s = 0;
  while (s < max - p && prev[prev.length - 1 - s] === next[next.length - 1 - s]) s++;
  const oldEnd = prev.length - s, delta = next.length - prev.length;
  const out = [];
  for (const l of list) {
    if (l.end <= p) out.push(l);
    else if (l.start >= oldEnd) out.push({ ...l, start: l.start + delta, end: l.end + delta });
  }
  return out;
}

function onTextChanged() {
  const next = ta.value;
  if (next !== state.prevText) {
    state.ai = shiftLints(state.ai, state.prevText, next);
    state.harper = shiftLints(state.harper, state.prevText, next);
    state.prevText = next;
  }
  render(); scheduleLint(220);
}

let lintTimer = null;
function scheduleLint(ms) { clearTimeout(lintTimer); lintTimer = setTimeout(runLint, ms); }
async function runLint() {
  const seq = ++state.lintSeq, text = ta.value;
  try {
    const lints = await api.lint(text);
    if (seq !== state.lintSeq || text !== ta.value) return;
    state.harper = lints; state.ready = true; render();
  } catch (e) {
    $('#status').textContent = 'The checker failed to start.'; console.error(e);
  }
}

function replaceRange(start, end, text) {
  // execCommand keeps the edit on the textarea's undo stack (Ctrl+Z works).
  ta.focus(); ta.setSelectionRange(start, end);
  if (text === '') document.execCommand('delete'); else document.execCommand('insertText', false, text);
}
function applySuggestion(l, s) {
  if (ta.value.slice(l.start, l.end) !== l.problem) { scheduleLint(0); return; }
  if (s.kind === 'remove') replaceRange(l.start, l.end, '');
  else if (s.kind === 'insertAfter') replaceRange(l.end, l.end, s.text);
  else replaceRange(l.start, l.end, s.text);
}

ta.addEventListener('input', onTextChanged);
ta.addEventListener('scroll', () => { backdrop.scrollTop = ta.scrollTop; });
function syncActiveFromCaret() {
  if (ta.selectionStart !== ta.selectionEnd) return;
  const c = ta.selectionStart;
  const hit = visibleLints().find(l => c >= l.start && c <= l.end);
  const key = hit ? keyOf(hit) : null;
  if (key === state.activeKey) return;
  state.activeKey = key; render();
  if (key) issuesEl.querySelector(`[data-key="${key}"]`)?.scrollIntoView({ block: 'nearest' });
}
ta.addEventListener('click', syncActiveFromCaret);
ta.addEventListener('keyup', e => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') syncActiveFromCaret(); });

// ---------- tabs ----------
const TABS = { issues: ['#tabIssues', '#panelIssues'], ai: ['#tabAI', '#panelAI'], words: ['#tabWords', '#panelWords'] };
function selectTab(which) {
  if (which === true) which = 'ai'; else if (which === false) which = 'issues';
  for (const [k, [tab, panel]] of Object.entries(TABS)) { $(tab).setAttribute('aria-selected', String(k === which)); $(panel).hidden = k !== which; }
}
$('#tabIssues').addEventListener('click', () => selectTab('issues'));
$('#tabAI').addEventListener('click', () => selectTab('ai'));
$('#tabWords').addEventListener('click', () => { selectTab('words'); renderWords(); });

// ---------- Ollama ----------
let jobCounter = 0;
function setAiError(msg) { const el = $('#aiError'); el.hidden = !msg; el.textContent = msg || ''; }
// Step-by-step help shown while the AI part is not set up. Spelling and grammar checks work either way.
const SETUP_MODEL = 'qwen3:8b';
function showSetup(kind, cloudHidden) {
  const box = $('#aiSetup');
  box.hidden = !kind;
  if (!kind) return;
  $('#setupTitle').textContent = kind === 'noOllama' ? 'Turn on the AI features (optional)' : 'One more step: download an AI model';
  const steps = $('#setupSteps'); steps.textContent = '';
  const add = (html, code) => {
    const li = document.createElement('li'); li.textContent = html;
    if (code) { const c = document.createElement('code'); c.textContent = code; li.append(' ', c); }
    steps.append(li);
  };
  if (kind === 'noOllama') add('Download and install Ollama, a free program, from ollama.com. Open it once it is installed.');
  add('Open the Start menu, type Terminal, open it, then type this and press Enter:', `ollama pull ${SETUP_MODEL}`);
  add('Wait for the download to finish (about 5 GB), then click Check again below.');
  $('#setupNote').textContent = (cloudHidden ? 'Ollama\'s "cloud" models are not offered, because they would send your text off this computer. ' : '') +
    'Spelling and grammar checking already works without this.';
}
async function loadModels() {
  const r = await api.models();
  state.models = r.models;
  const sel = $('#model'); sel.textContent = '';
  for (const m of r.models) {
    const o = document.createElement('option'); o.value = m.name;
    o.textContent = `${m.name} (${(m.size / 1e9).toFixed(1)} GB)${m.name === r.recommended ? ' · recommended' : ''}`;
    sel.append(o);
  }
  const usable = r.ok && r.models.length > 0;
  if (usable) {
    // Keep the model you picked; otherwise use the recommended one for this computer.
    state.model = r.models.some(m => m.name === state.model) ? state.model : (r.recommended || r.models[0].name);
    sel.value = state.model; setAiError('');
  }
  showSetup(usable ? null : r.ok ? 'noModel' : 'noOllama', r.cloudHidden);
  $('#modelField').hidden = !usable;
  showDeepModel(usable);
  $('#deepCheck').disabled = !usable;
  document.querySelectorAll('#actions button').forEach(b => { b.disabled = !usable; });
  return usable;
}
function showDeepModel(usable) {
  $('#deepModel').textContent = usable
    ? `Using ${state.model}. Checks your selection, or all the text if nothing is selected.`
    : 'The AI check is off. The AI rewrite tab shows how to turn it on.';
}
$('#checkAgain').addEventListener('click', async () => {
  const b = $('#checkAgain'); b.disabled = true; b.textContent = 'Checking…';
  const ok = await loadModels();
  b.disabled = false; b.textContent = 'Check again';
  if (!ok) $('#setupNote').textContent = 'Still not found. ' + $('#setupNote').textContent.replace(/^Still not found\. /, '');
});
$('#model').addEventListener('change', e => { state.model = e.target.value; api.setSettings({ model: state.model }); showDeepModel(true); });

api.onRewriteChunk(({ id, delta }) => {
  if (!state.job || state.job.id !== id || state.job.kind !== 'rewrite') return;
  const el = $('#resultText'); el.textContent += delta; el.scrollTop = el.scrollHeight;
});

document.querySelectorAll('#actions button').forEach(b => b.addEventListener('click', () => runRewrite(b.dataset.action)));
async function runRewrite(action) {
  if (state.job) return;
  const sel = ta.selectionStart !== ta.selectionEnd;
  const start = sel ? ta.selectionStart : 0, end = sel ? ta.selectionEnd : ta.value.length;
  const original = ta.value.slice(start, end);
  if (!original.trim()) { setAiError('There is no text to rewrite yet.'); return; }
  setAiError('');
  const id = `r${++jobCounter}`;
  state.job = { id, kind: 'rewrite' };
  state.rewrite = null;
  $('#result').hidden = false; $('#resultText').textContent = '';
  $('#resultReplace').disabled = true; $('#resultCopy').disabled = true; $('#resultStop').hidden = false;
  const r = await api.rewrite({ id, model: state.model, action, text: original });
  state.job = null; $('#resultStop').hidden = true;
  if (r.ok && r.text.trim()) {
    $('#resultText').textContent = r.text;
    state.rewrite = { start, end, original, text: r.text };
    $('#resultReplace').disabled = false; $('#resultCopy').disabled = false;
  } else if (!r.cancelled) { setAiError(r.error || 'The AI did not give a usable answer.'); $('#result').hidden = true; }
  else $('#result').hidden = true;
}
$('#resultStop').addEventListener('click', () => state.job && api.cancelRewrite(state.job.id));
$('#resultCopy').addEventListener('click', () => state.rewrite && navigator.clipboard.writeText(state.rewrite.text));
$('#resultReplace').addEventListener('click', () => {
  const r = state.rewrite; if (!r) return;
  let start = r.start;
  if (ta.value.slice(r.start, r.end) !== r.original) {
    start = ta.value.indexOf(r.original); // the text moved; find it again
    if (start < 0) { setAiError('The original text changed, so it cannot be replaced. Use Copy instead.'); return; }
  }
  replaceRange(start, start + r.original.length, r.text);
  state.rewrite = null; $('#result').hidden = true;
});

// ---------- deep check: ask the local model for a corrected copy, then diff it into issues ----------
const tokenize = s => s.match(/\s+|[^\s]+/g) || [];
// Match a changed stretch of text to the model's own explanations of its changes.
const normWords = s => s.toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const hasWords = (outer, inner) => !!inner && ` ${outer} `.includes(` ${inner} `);
function explain(problem, repl, changes) {
  const P = normWords(problem), R = normWords(repl);
  const exact = changes.filter(c => normWords(c.from) === P && normWords(c.to) === R);
  const near = exact.length ? exact : changes.filter(c => {
    const f = normWords(c.from), t = normWords(c.to);
    return (f && (hasWords(P, f) || hasWords(f, P))) || (!P && t && hasWords(R, t));
  });
  const picked = near.filter((c, i) => c.why && near.findIndex(d => d.why === c.why) === i).slice(0, 2);
  return { type: picked[0]?.type || '', why: picked.map(c => c.why.trim().replace(/([^.!?])$/, '$1.')).join(' ') };
}
// Plain reasons for common fixes the model changed without explaining.
const CONFUSABLES = [
  [['its', "it's"], 'Word choice', '“It\'s” means “it is”; “its” means belonging to it.'],
  [['your', "you're"], 'Word choice', '“You\'re” means “you are”; “your” means belonging to you.'],
  [['their', 'there', "they're"], 'Word choice', '“They\'re” means “they are”, “their” means belonging to them, and “there” is a place.'],
  [['whose', "who's"], 'Word choice', '“Who\'s” means “who is”; “whose” means belonging to whom.'],
  [['then', 'than'], 'Word choice', 'Use “than” to compare and “then” for time.'],
  [['affect', 'effect'], 'Word choice', '“Affect” is usually a verb; “effect” is usually a noun meaning a result.'],
  [['to', 'too', 'two'], 'Word choice', '“Too” means also or very, “to” shows direction, and “two” is the number.'],
  [['lose', 'loose'], 'Word choice', '“Lose” means to misplace; “loose” means not tight.'],
  [['of', 'have'], 'Grammar', 'After could, should or would, use “have” (“could have”), not “of”.'],
  [['a', 'an'], 'Grammar', 'Use “a” before a consonant sound and “an” before a vowel sound.'],
  [['accept', 'except'], 'Word choice', '“Accept” means to receive; “except” means apart from.'],
  [['were', "we're", 'where'], 'Word choice', '“We\'re” means “we are”, “were” is the past of “are”, and “where” is about place.'],
];
function fallbackReason(problem, repl) {
  const noSpace = t => t.replace(/\s+/g, '');
  if (noSpace(problem) === noSpace(repl)) return { type: 'Spacing', why: 'Fix the spacing here.' };
  const core = w => w.toLowerCase().replace(/[’]/g, "'").replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '');
  const pw = problem.trim().split(/\s+/), rw = repl.trim().split(/\s+/);
  if (pw.length !== rw.length) return { type: '', why: '' };
  const found = [];
  for (let i = 0; i < pw.length; i++) {
    if (pw[i] === rw[i]) continue;
    const x = core(pw[i]), y = core(rw[i]);
    let r = null;
    if (x === y) r = pw[i].toLowerCase() === rw[i].toLowerCase() ? ['Capitalization', 'Fix the capital letter.'] : ['Punctuation', 'Fix the punctuation here.'];
    else { const c = CONFUSABLES.find(([ws]) => ws.includes(x) && ws.includes(y)); if (c) r = [c[1], c[2]]; }
    if (!r) return { type: '', why: '' }; // a change we cannot explain: keep the general message
    if (!found.some(f => f[1] === r[1])) found.push(r);
  }
  return found.length ? { type: found[0][0], why: found.map(f => f[1]).join(' ') } : { type: '', why: '' };
}
function aiLint(start, end, problem, repl, { type, why }, model) {
  if (!why) ({ type, why } = fallbackReason(problem, repl));
  why = why.trim().replace(/([^.!?”"'])$/, '$1.');
  return {
    start, end, problem, kind: 'AI', label: type ? `${type} · AI` : 'AI suggestion', source: 'ai',
    message: why || `Suggested by your local model (${model}). Check that it keeps your meaning.`, generic: !why,
    suggestions: [repl === '' ? { kind: 'remove', text: '' } : { kind: 'replace', text: repl }],
  };
}
// Find "words" in text at or after pos, not inside a longer word (so "has" never matches inside "hash").
function findWords(text, words, pos) {
  const isW = ch => !!ch && /[\p{L}\p{N}'’]/u.test(ch);
  for (let i = text.indexOf(words, pos); i >= 0; i = text.indexOf(words, i + 1)) {
    const okL = !isW(words[0]) || !isW(text[i - 1]), okR = !isW(words.at(-1)) || !isW(text[i + words.length]);
    if (okL && okR) return i;
  }
  return -1;
}
function deepLints(text, corrected, changes, model) {
  // 1. Each change the model listed becomes its own card where its words appear, if the corrected copy agrees with it.
  const placed = []; let pos = 0;
  for (const c of changes) {
    if (!c.from || c.from === c.to) continue;
    let i = findWords(text, c.from, pos);
    if (i < 0) i = findWords(text, c.from, 0);
    const end = i + c.from.length;
    if (i < 0 || placed.some(p => i < p.end && p.start < end)) continue;
    // Check against the corrected copy using a neighbouring word, so a mislabelled change ("not" -> "cannot") is dropped.
    const left = text.slice(0, i).match(/\S+\s*$/)?.[0] ?? '', right = text.slice(end).match(/^\s*\S+/)?.[0] ?? '';
    const agrees = (!left && !right) || (left && corrected.includes(left + c.to)) || (right && corrected.includes(c.to + right));
    if (!agrees) continue;
    placed.push({ start: i, end, repl: c.to, lint: aiLint(i, end, c.from, c.to, c, model) });
    pos = end;
  }
  placed.sort((x, y) => x.start - y.start);
  // 2. Apply those fixes, then compare with the corrected copy to find changes the list left out.
  let text2 = '', last = 0; const regions = [];
  for (const p of placed) { text2 += text.slice(last, p.start); const rs = text2.length; text2 += p.repl; regions.push({ rs, re: text2.length, s: p.start, e: p.end }); last = p.end; }
  text2 += text.slice(last);
  const toOriginal = q => { let o = q; for (const r of regions) { if (q >= r.re) o = q - r.re + r.e; else if (q > r.rs) return null; else break; } return o; };
  const extra = [];
  const diffed = diffToLints(text2, corrected, model, changes);
  if (diffed === null) state.aiPartial = true; // too long to compare word by word: only the listed changes are shown
  for (const e of diffed ?? []) {
    if (regions.some(r => e.start < r.re && r.rs < e.end)) continue; // touches one of the listed fixes
    const s0 = toOriginal(e.start), e0 = toOriginal(e.end);
    if (s0 === null || e0 === null || text.slice(s0, e0) !== e.problem) continue;
    extra.push({ ...e, start: s0, end: e0 });
  }
  const all = [...placed.map(p => p.lint), ...extra].sort((x, y) => x.start - y.start);
  // A change with no reason right next to an explained one is usually part of it ("Me and" + "him was" -> "He and I were").
  const out = [];
  for (const l of all) {
    const prev = out.at(-1), gap = prev ? text.slice(prev.end, l.start) : null;
    if (prev && /^\s?$/.test(gap) && (prev.generic !== l.generic)) {
      const keep = prev.generic ? l : prev;
      const repl = prev.suggestions[0].text + gap + l.suggestions[0].text;
      out[out.length - 1] = { ...keep, start: prev.start, end: l.end, problem: text.slice(prev.start, l.end), suggestions: [repl === '' ? { kind: 'remove', text: '' } : { kind: 'replace', text: repl }] };
    } else out.push(l);
  }
  return out;
}
function diffToLints(oldText, newText, model, changes = []) {
  const A = tokenize(oldText), B = tokenize(newText);
  let pre = 0; while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0; while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a = A.slice(pre, A.length - suf), b = B.slice(pre, B.length - suf);
  const n = a.length, m = b.length;
  if (n * m > 9e6) return null;
  const W = m + 1, dp = new Uint16Array((n + 1) * W);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i * W + j] = a[i] === b[j] ? dp[(i + 1) * W + j + 1] + 1 : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
  const ops = []; // [type, indexInA, tokenFromB]
  for (let k = 0; k < pre; k++) ops.push(['eq', k, A[k]]);
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push(['eq', pre + i, b[j]]); i++; j++; }
    else if (j < m && (i === n || dp[i * W + j + 1] >= dp[(i + 1) * W + j])) { ops.push(['ins', -1, b[j]]); j++; }
    else { ops.push(['del', pre + i, null]); i++; }
  }
  for (let k = 0; k < suf; k++) ops.push(['eq', A.length - suf + k, A[A.length - suf + k]]);

  const off = new Array(A.length + 1); off[0] = 0;
  for (let k = 0; k < A.length; k++) off[k + 1] = off[k] + A[k].length;
  const hunks = []; let cur = null, lastA = -1;
  const close = () => { if (cur) { hunks.push(cur); cur = null; } };
  for (let k = 0; k < ops.length; k++) {
    const [t, ai, tok] = ops[k];
    if (t === 'eq') {
      if (cur) {
        const nextChange = k + 1 < ops.length && ops[k + 1][0] !== 'eq';
        if (/^\s+$/.test(tok) && nextChange) { cur.old.push(ai); cur.neu.push(tok); }      // bridge a single gap
        else if (!cur.old.length) { cur.old.push(ai); cur.neu.push(tok); close(); }           // anchor a pure insertion
        else close();
      }
      lastA = ai;
    } else {
      cur = cur || { old: [], neu: [], prevA: lastA };
      if (t === 'del') { cur.old.push(ai); lastA = ai; } else cur.neu.push(tok);
    }
  }
  if (cur && !cur.old.length && cur.prevA >= 0) { cur.old.push(cur.prevA); cur.neu.unshift(A[cur.prevA]); }
  close();

  const lints = [];
  for (const h of hunks) {
    if (!h.old.length) continue;
    let start = off[h.old[0]], end = off[h.old[h.old.length - 1] + 1];
    let problem = oldText.slice(start, end), repl = h.neu.join('');
    // trim whitespace shared at both edges so the underline sits on the words
    while (problem.length && repl.length && /\s/.test(problem[0]) && problem[0] === repl[0]) { problem = problem.slice(1); repl = repl.slice(1); start++; }
    while (problem.length && repl.length && /\s/.test(problem.at(-1)) && problem.at(-1) === repl.at(-1)) { problem = problem.slice(0, -1); repl = repl.slice(0, -1); end--; }
    if (problem === repl || start >= end) continue;
    // An unexplained change that deletes or swaps out a long stretch is almost always the AI cutting
    // its answer short or rewriting, not a grammar fix: never offer to delete whole sentences.
    const words = (problem.match(/\S+/g) || []).length;
    if (words > 8 && (!repl.trim() || !explain(problem, repl, changes).why)) continue;
    lints.push(aiLint(start, end, problem, repl, explain(problem, repl, changes), model));
  }
  return lints;
}

const MAX_AI_CHARS = 12000; // the same limit as main.mjs
function showDeepError(msg) { $('#deepError').hidden = !msg; $('#deepError').textContent = msg || ''; }
$('#deepCheck').addEventListener('click', async () => {
  if (state.job) return;
  const text = ta.value;
  // Check the selection if there is one, otherwise all the text.
  const sel = ta.selectionStart !== ta.selectionEnd;
  const from = sel ? ta.selectionStart : 0, to = sel ? ta.selectionEnd : text.length;
  const part = text.slice(from, to);
  showDeepError('');
  if (!part.trim()) return;
  if (part.length > MAX_AI_CHARS) {
    showDeepError(`${sel ? 'The selected text' : 'Your text'} is too long for one AI check. Select a part of it (up to about 2,000 words) and click Deep check with AI again.`);
    return;
  }
  const btn = $('#deepCheck'), id = `d${++jobCounter}`;
  state.job = { id, kind: 'deep' };
  btn.disabled = true; btn.textContent = 'Checking with AI…'; $('#deepCancel').hidden = false;
  $('#status').textContent = 'AI is reading your text (the first check can take up to a minute while the model loads)';
  const lead = part.match(/^\s*/)[0], trail = part.match(/\s*$/)[0];
  const r = await api.deepCheck({ id, model: state.model, text: part.trim() });
  state.job = null; btn.disabled = false; btn.textContent = 'Deep check with AI'; $('#deepCancel').hidden = true;
  if (!r.ok) { render(); if (!r.cancelled) showDeepError(r.error); return; }
  if (ta.value !== text) { $('#status').textContent = 'Text changed during the AI check; run it again.'; return; }
  state.aiPartial = false;
  const found = deepLints(part, lead + r.corrected.trim() + trail, r.changes, state.model).map(l => ({ ...l, start: l.start + from, end: l.end + from }));
  // Keep earlier AI findings outside the part that was just checked.
  state.ai = [...state.ai.filter(l => l.end <= from || l.start >= to), ...found];
  render();
  if (state.aiPartial) $('#status').textContent = 'The AI changed a lot; only the changes it explained are shown. Try a shorter part for more.';
  else if (!found.length) $('#status').textContent = 'AI check found nothing more to fix';
});
$('#deepCancel').addEventListener('click', () => state.job && api.cancelRewrite(state.job.id));

// ---------- text from another app (global hotkey) ----------
api.onExternalText(({ text, empty }) => {
  const bar = $('#external');
  bar.hidden = false;
  if (empty) {
    state.external = false;
    $('#externalMsg').textContent = 'Nothing was selected. Select text in the other app first, then press the hotkey again.';
    $('#pasteBack').hidden = true; return;
  }
  // Keep what was in the editor, so it can be brought back with one click.
  const previous = ta.value;
  state.setAside = previous.trim() && previous !== text ? previous : (state.external ? state.setAside : null);
  state.external = true; state.ai = []; state.dismissed.clear();
  ta.focus(); ta.select(); document.execCommand('insertText', false, text); ta.setSelectionRange(0, 0); ta.scrollTop = 0;
  $('#externalMsg').textContent = 'Text from another app. Fix it here, then paste the corrected version back over your selection.' +
    (state.setAside ? ' What you had in the editor is set aside until you are done.' : '');
  $('#pasteBack').hidden = false; selectTab(false);
});
// After pasting back or dismissing, the editor shows what it had before the hotkey.
function endExternal() {
  $('#external').hidden = true; state.external = false;
  if (state.setAside) {
    const t = state.setAside; state.setAside = null;
    ta.focus(); ta.select(); document.execCommand('insertText', false, t); ta.setSelectionRange(0, 0); ta.scrollTop = 0;
  }
}
$('#pasteBack').addEventListener('click', async () => { const fixed = ta.value; endExternal(); await api.pasteBack(fixed); });
$('#externalDismiss').addEventListener('click', endExternal);

// ---------- the editor's text is saved on this computer, so it is there after quitting ----------
let draftTimer = null;
ta.addEventListener('input', () => {
  if (state.external) return; // text borrowed from another app is not saved over your own
  clearTimeout(draftTimer); draftTimer = setTimeout(() => api.setDraft(ta.value), 800);
});
window.addEventListener('beforeunload', () => { if (!state.external) api.setDraft(ta.value); });

// ---------- Open file, Save as, Copy all, Clear ----------
let toolTimer;
function toolMsg(text, warn = false) {
  const el = $('#toolMsg'); el.textContent = text; el.classList.toggle('warn', warn);
  clearTimeout(toolTimer); toolTimer = setTimeout(() => { el.textContent = ''; }, 6000);
}
// Text borrowed from another app with the hotkey has to be pasted back or dismissed first.
const busyWithExternal = () => { if (state.external) toolMsg('Finish with the text from the other app first.', true); return state.external; };
// Replaces everything in the editor in a way Ctrl+Z can undo.
function replaceAll(text) {
  ta.focus(); ta.select();
  if (text === '') document.execCommand('delete'); else document.execCommand('insertText', false, text);
  ta.setSelectionRange(0, 0); ta.scrollTop = 0;
}
$('#fileOpen').addEventListener('click', async () => {
  if (busyWithExternal()) return;
  const r = await api.openFile();
  if (r.canceled) return;
  if (!r.ok) { toolMsg(r.error, true); return; }
  const had = ta.value.trim();
  replaceAll(r.text);
  toolMsg(`Opened ${r.name}.${had ? ' Ctrl+Z brings back what was here.' : ''}`);
});
$('#fileSave').addEventListener('click', async () => {
  if (!ta.value) { toolMsg('There is nothing to save yet.'); return; }
  const r = await api.saveFile(ta.value);
  if (r.canceled) return;
  toolMsg(r.ok ? `Saved as ${r.name}.` : r.error, !r.ok);
});
$('#copyAll').addEventListener('click', async () => {
  if (!ta.value) { toolMsg('There is nothing to copy yet.'); return; }
  toolMsg((await api.copyText(ta.value)) ? 'Copied. Paste it wherever you need it.' : 'LocalProof could not copy the text.');
});
$('#clearAll').addEventListener('click', () => {
  if (busyWithExternal()) return;
  if (!ta.value) { toolMsg('There is nothing to clear.'); return; }
  replaceAll('');
  toolMsg('Cleared. Press Ctrl+Z to bring it back.');
});

// ---------- my words: the personal dictionary ----------
async function renderWords(words) {
  words = words ?? (await api.getSettings()).dictionary;
  const list = $('#wordList'); list.textContent = '';
  $('#wordsEmpty').hidden = words.length > 0;
  for (const w of [...words].sort((a, b) => a.localeCompare(b))) {
    const li = document.createElement('li');
    const span = document.createElement('span'); span.textContent = w;
    const b = document.createElement('button'); b.className = 'link'; b.textContent = 'Remove';
    b.setAttribute('aria-label', `Remove ${w} from your words`);
    b.addEventListener('click', async () => { renderWords(await api.removeWord(w)); scheduleLint(0); });
    li.append(span, b); list.append(li);
  }
}

// ---------- settings + startup ----------
// ---------- settings ----------
// "VeryUnique" -> "Very unique"
const ruleLabel = r => { const t = r.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
// The list in Settings of suggestions that were switched off with "Ignore this rule".
function renderRules(rules) {
  const list = $('#ruleList'); list.textContent = '';
  $('#rulesEmpty').hidden = rules.length > 0;
  for (const r of [...rules].sort((a, b) => a.localeCompare(b))) {
    const li = document.createElement('li');
    const span = document.createElement('span'); span.textContent = ruleLabel(r);
    const b = document.createElement('button'); b.className = 'link'; b.textContent = 'Turn back on';
    b.setAttribute('aria-label', `Turn the ${ruleLabel(r)} suggestion back on`);
    b.addEventListener('click', async () => { renderRules(await api.restoreRule(r)); scheduleLint(0); });
    li.append(span, b); list.append(li);
  }
}
// Puts the saved settings on the screen: the Settings panel, the top bar and the editor.
function applySettings(s) {
  state.settings = s;
  $('#dialect').value = s.dialect; $('#setDialect').value = s.dialect;
  $('#setTheme').value = s.theme; $('#setTextSize').value = s.textSize;
  $('#setHotkey').checked = s.hotkeyOn; $('#setKeepText').checked = s.keepText;
  $('#setLoginRow').hidden = !s.loginAvailable; $('#setLogin').checked = s.startAtLogin;
  $('#setHotkeyName').textContent = s.hotkey; $('#setVersion').textContent = s.version;
  renderRules(s.ignoredRules);
  document.documentElement.dataset.size = s.textSize;
  const hint = $('#hotkeyHint');
  hint.classList.toggle('warn', s.hotkeyOn && !s.hotkeyOk);
  hint.textContent = !s.hotkeyOn ? `${s.hotkey} is turned off in Settings`
    : s.hotkeyOk ? `${s.hotkey} checks the selected text in any app` : `${s.hotkey} is off: another program already uses it`;
  $('#setHotkeyNote').textContent = s.hotkeyOn && !s.hotkeyOk ? 'Another program already uses these keys, so the hotkey is not working right now.'
    : 'Select text in another program and press the keys to check it in LocalProof.';
  $('#setHotkeyNote').classList.toggle('warn', s.hotkeyOn && !s.hotkeyOk);
}
async function changeSetting(patch) { applySettings(await api.setSettings(patch)); }
async function changeDialect(value) { await changeSetting({ dialect: value }); scheduleLint(0); }
$('#dialect').addEventListener('change', e => changeDialect(e.target.value));
$('#setDialect').addEventListener('change', e => changeDialect(e.target.value));
$('#setTheme').addEventListener('change', e => changeSetting({ theme: e.target.value }));
$('#setTextSize').addEventListener('change', async e => { await changeSetting({ textSize: e.target.value }); render(); });
$('#setHotkey').addEventListener('change', e => changeSetting({ hotkeyOn: e.target.checked }));
$('#setKeepText').addEventListener('change', async e => {
  await changeSetting({ keepText: e.target.checked });
  if (e.target.checked && !state.external) api.setDraft(ta.value);
});
$('#setLogin').addEventListener('change', async e => { e.target.checked = await api.setStartAtLogin(e.target.checked); });
$('#settingsOpen').addEventListener('click', async () => { applySettings(await api.getSettings()); $('#settings').showModal(); });
$('#settingsClose').addEventListener('click', () => $('#settings').close());
// a click on the dimmed area around the panel closes it
$('#settings').addEventListener('click', e => { if (e.target === $('#settings')) $('#settings').close(); });
$('#setUpdate').addEventListener('click', () => { $('#settings').close(); $('#updateCheck').click(); });
$('#setFolder').addEventListener('click', () => api.openDataFolder());
// ---------- check for updates: only when clicked, and it only reports ----------
function showUpdate(msg, canOpen) {
  $('#updateMsg').textContent = msg; $('#updateOpen').hidden = !canOpen; $('#updateBar').hidden = false;
}
$('#updateCheck').addEventListener('click', async () => {
  const b = $('#updateCheck');
  if (b.disabled) return;
  b.disabled = true; b.textContent = 'Checking…';
  const r = await api.checkUpdate();
  b.disabled = false; b.textContent = 'Check for updates';
  if (!r.ok) showUpdate(r.error || 'The update check did not work. Try again later.', false);
  else if (r.none) showUpdate(`You have LocalProof ${r.current}. There is no released version on GitHub yet.`, false);
  else if (r.newer) showUpdate(`LocalProof ${r.latest} is available. You have ${r.current}. Download the new installer and run it; your settings and words are kept.`, true);
  else showUpdate(`LocalProof ${r.current} is up to date.`, false);
});
$('#updateOpen').addEventListener('click', () => api.openUpdatePage());
$('#updateDismiss').addEventListener('click', () => { $('#updateBar').hidden = true; });
api.version().then(v => { $('#appVersion').textContent = `Version ${v}`; });

(async function init() {
  const s = await api.getSettings();
  applySettings(s); state.model = s.model;
  // Bring back the text from last time (unless something was put in the editor already).
  const draft = await api.getDraft();
  if (draft && !ta.value) { ta.value = draft; state.prevText = ''; onTextChanged(); }
  render();
  await Promise.all([runLint(), loadModels()]);
})();

// hooks for `npm run selftest`
window.__selftest = text => { ta.value = text; onTextChanged(); };
window.__state = () => ({ status: $('#status').textContent, harper: state.harper.map(l => [l.kind, l.problem]), cards: issuesEl.querySelectorAll('.card').length, marks: backdrop.querySelectorAll('mark').length, models: state.models.length });
