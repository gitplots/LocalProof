// LocalProof main process.
// Everything runs on this machine: Harper (WASM) for instant checks, Ollama on 127.0.0.1 for AI rewrites.
import { app, BrowserWindow, ipcMain, globalShortcut, clipboard, session, Tray, Menu, nativeImage, shell, nativeTheme, dialog } from 'electron';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import * as harper from 'harper.js';
import { binaryInlined } from 'harper.js/binaryInlined';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SELFTEST = process.argv.includes('--selftest');
// LOCALPROOF_OLLAMA_URL is only for testing, e.g. pointing at a closed port to see the "no Ollama" message.
// It may only point at this computer: any other address is ignored, so text can never be sent elsewhere.
const OLLAMA = (() => {
  const def = 'http://127.0.0.1:11434';
  try {
    const u = new URL(process.env.LOCALPROOF_OLLAMA_URL || def);
    return ['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol === 'http:' ? u.origin : def;
  } catch { return def; }
})();
const HOTKEY = 'Control+Alt+G';
let hotkeyOk = true; // false when another program already uses the hotkey

// ---------- settings ----------
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const DIALECTS = ['American', 'British', 'Canadian', 'Australian', 'Indian'];
const THEMES = ['System', 'Light', 'Dark'];
const TEXT_SIZES = ['Small', 'Normal', 'Large'];
const defaults = { model: '', dialect: 'American', theme: 'System', textSize: 'Normal', hotkeyOn: true, keepText: true, dictionary: [], ignoredRules: [] };
let settings = { ...defaults, dictionary: [], ignoredRules: [] };
// Keep only values of the right kind, so a damaged or hand-edited file cannot stop the checker.
function cleanSettings(s) {
  s = s && typeof s === 'object' ? s : {};
  return {
    model: typeof s.model === 'string' ? s.model.slice(0, 200) : '',
    dialect: DIALECTS.includes(s.dialect) ? s.dialect : 'American',
    theme: THEMES.includes(s.theme) ? s.theme : 'System',
    textSize: TEXT_SIZES.includes(s.textSize) ? s.textSize : 'Normal',
    hotkeyOn: s.hotkeyOn !== false,   // on unless it was switched off
    keepText: s.keepText !== false,   // on unless it was switched off
    dictionary: [...new Set((Array.isArray(s.dictionary) ? s.dictionary : []).filter(w => typeof w === 'string').map(w => w.trim().slice(0, 100)).filter(Boolean))],
    // Names of grammar rules that were switched off with "Ignore this rule".
    ignoredRules: [...new Set((Array.isArray(s.ignoredRules) ? s.ignoredRules : []).filter(r => typeof r === 'string' && /^[A-Za-z0-9]{1,80}$/.test(r) && r !== 'SpellCheck'))].slice(0, 1000),
  };
}
function loadSettings() {
  let raw;
  try { raw = fs.readFileSync(settingsPath(), 'utf8'); } catch { settings = cleanSettings(defaults); return; } // first start
  try { settings = cleanSettings(JSON.parse(raw)); } catch {
    // Unreadable: keep a copy instead of overwriting it (it may hold the dictionary), then start fresh.
    try { fs.copyFileSync(settingsPath(), settingsPath().replace(/\.json$/, `.damaged-${Date.now()}.json`)); } catch {}
    settings = cleanSettings(defaults);
  }
}
// Write to a temporary file first, so a crash or power cut never leaves a half-written file.
function writeFileSafe(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
function saveSettings() {
  try { writeFileSafe(settingsPath(), JSON.stringify(settings, null, 2)); } catch (e) { console.error('saveSettings', e); }
}

// ---------- Harper ----------
let linter;
async function initLinter() {
  linter = new harper.LocalLinter({ binary: binaryInlined, dialect: harper.Dialect[settings.dialect] ?? harper.Dialect.American });
  await linter.setup();
  if (settings.dictionary.length) await linter.importWords(settings.dictionary);
  ruleNames = new Set(Object.keys(await linter.getDefaultLintConfig()));
  await applyRules();
}
// Every rule the checker knows. Rules in settings.ignoredRules are switched off; the rest keep
// the checker's own default.
let ruleNames = new Set();
async function applyRules() {
  const config = { ...(await linter.getDefaultLintConfig()) };
  for (const r of settings.ignoredRules) if (r in config) config[r] = false;
  await linter.setLintConfig(config);
}
async function setRuleIgnored(rule, ignored) {
  if (!linter) await initLinter();
  // Only a real rule name is accepted, and spelling is never switched off this way.
  if (typeof rule !== 'string' || !ruleNames.has(rule) || rule === 'SpellCheck') return settings.ignoredRules;
  const has = settings.ignoredRules.includes(rule);
  if (ignored === has) return settings.ignoredRules;
  settings.ignoredRules = ignored ? [...settings.ignoredRules, rule] : settings.ignoredRules.filter(r => r !== rule);
  saveSettings();
  await applyRules();
  return settings.ignoredRules;
}
const KIND = { [harper.SuggestionKind.Replace]: 'replace', [harper.SuggestionKind.Remove]: 'remove', [harper.SuggestionKind.InsertAfter]: 'insertAfter' };
async function lintText(text) {
  if (!linter) await initLinter();
  // Grouped by rule, so each issue knows which rule found it ("Ignore this rule" needs that).
  const byRule = await linter.organizedLints(text);
  const lints = Object.entries(byRule).flatMap(([rule, list]) => list.map(l => ({ rule, l })));
  lints.sort((a, b) => a.l.span().start - b.l.span().start);
  return lints.map(({ rule, l }) => {
    const s = l.span();
    return {
      rule, start: s.start, end: s.end, problem: l.get_problem_text(), kind: l.lint_kind(), label: l.lint_kind_pretty(),
      message: l.message(), source: 'harper',
      suggestions: l.suggestions().slice(0, 5).map(x => ({ kind: KIND[x.kind()] ?? 'replace', text: x.get_replacement_text() })),
    };
  });
}

// ---------- Ollama (loopback only) ----------
const running = new Map();
async function listModels() {
  try {
    const r = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    // Ollama can also list "cloud" models, which run on Ollama's servers. Using one would send the
    // text off this computer, so they are never offered.
    const all = Array.isArray(j.models) ? j.models : [];
    const local = all.filter(m => m && typeof m.name === 'string' && !isCloudModel(m));
    const models = local.map(m => ({ name: m.name, size: Number(m.size) || 0, family: m.details?.family || '' })).sort((a, b) => a.size - b.size);
    return { ok: true, models, recommended: recommendModel(models), cloudHidden: all.length - local.length };
  } catch (e) {
    return { ok: false, models: [], error: 'Ollama is not running on this computer.' };
  }
}
function isCloudModel(m) {
  return /(^|[:\-])cloud($|[:\-])/i.test(m.name) || !!m.remote_host || !!m.remote_model || !!m.details?.remote_host;
}
const isLocalModel = async name => (await listModels()).models.some(m => m.name === name);
// Best default for writing help: skip embedding and image models, then take the largest model
// that fits comfortably in memory (bigger is more accurate; too big is painfully slow).
function recommendModel(models) {
  const textModels = models.filter(m => !/embed|minilm|bge|vision|llava|-vl\b|-vl:|vl:/i.test(m.name) && !/bert|clip|vl/i.test(m.family));
  const pool = textModels.length ? textModels : models;
  const cap = Math.min(os.totalmem() * 0.6, 24e9);
  const fits = pool.filter(m => m.size <= cap);
  return (fits.length ? fits[fits.length - 1] : pool[0])?.name || '';
}

// Deep check: the model returns a corrected copy plus a short reason for each change.
const DEEP_SYSTEM = 'You are a meticulous copy editor. Reply with JSON only.';
const deepPrompt = text => `Find every grammar, spelling, punctuation and word-choice error in the text below: wrong words (their/there/they're, your/you're, its/it's, affect/effect, then/than, to/too, lose/loose), missing or extra words, subject-verb agreement, verb tense, pronoun case, articles, run-on sentences and comma splices, capitalization.
Make the smallest edit that fixes each error. Do not rephrase sentences that are already correct, do not change the style or tone, and keep names, numbers, line breaks and formatting exactly as they are.
Reply with JSON: {"corrected": "<the full corrected text>", "changes": [{"from": "<exact original words>", "to": "<replacement>", "type": "Spelling|Grammar|Punctuation|Word choice|Capitalization", "why": "<one short sentence a non-expert understands>"}]}
If there are no errors, return the text unchanged with an empty changes list.

Text:
${text}`;
// The longest text one AI check handles well; longer text is checked a selected part at a time.
const MAX_AI_CHARS = 12000;
// Room for the prompt, the text and the AI's answer. Ollama's default room is too small for long
// texts, and the answer is then cut off part way.
function contextFor(text, answerCopies) {
  const tokens = Math.ceil(text.length / 3) * (1 + answerCopies) + 1500;
  return Math.min(32768, Math.max(4096, Math.ceil(tokens / 2048) * 2048));
}
const TOO_LONG = 'This text is too long for one AI check. Select a part of it (up to about 2,000 words) and try again.';
const NO_ANSWER = 'The AI did not give a usable answer. Try again, or pick another model in the AI rewrite tab.';
async function checkRequest(model, text) {
  if (typeof text !== 'string' || !text.trim()) return 'There is no text to check yet.';
  if (text.length > MAX_AI_CHARS) return TOO_LONG;
  if (typeof model !== 'string' || !(await isLocalModel(model))) return 'That AI model is not installed on this computer. Pick another one in the AI rewrite tab.';
  return '';
}
async function deepCheck(_event, { id, model, text } = {}) {
  const bad = await checkRequest(model, text);
  if (bad) return { ok: false, error: bad };
  const ctl = new AbortController();
  running.set(id, ctl);
  const ask = think => fetch(`${OLLAMA}/api/chat`, {
    method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model, stream: false, format: 'json', ...(think === false ? { think: false } : {}),
      options: { temperature: 0, num_ctx: contextFor(text, 2) },
      messages: [{ role: 'system', content: DEEP_SYSTEM }, { role: 'user', content: deepPrompt(text) }],
    }),
  });
  let r;
  try {
    r = await ask(false); // thinking models answer much faster with thinking off
    if (!r.ok && r.status === 400 && /think/i.test(await r.clone().text())) r = await ask(undefined);
  } catch (e) {
    running.delete(id);
    if (ctl.signal.aborted) return { ok: false, cancelled: true };
    return { ok: false, error: 'Could not reach Ollama on this computer. Is it running?' };
  }
  try {
    if (!r.ok) return { ok: false, error: ollamaError(r.status, await r.text()) };
    const j = await r.json();
    if (j.error) return { ok: false, error: ollamaError(0, j.error) };
    if (j.done_reason === 'length') return { ok: false, error: TOO_LONG };
    const out = parseJsonLoose(cleanModelOutput(j.message?.content || ''));
    if (!out || typeof out.corrected !== 'string' || !out.corrected.trim()) return { ok: false, error: NO_ANSWER };
    // A corrected copy far shorter than the text means the answer was cut off; its "fixes" would delete sentences.
    if (out.corrected.trim().length < text.trim().length * 0.7) return { ok: false, error: NO_ANSWER };
    const changes = (Array.isArray(out.changes) ? out.changes : [])
      .filter(c => c && typeof c === 'object')
      .map(c => ({ from: String(c.from ?? ''), to: String(c.to ?? ''), type: String(c.type ?? ''), why: String(c.why ?? '') }));
    return { ok: true, corrected: out.corrected, changes };
  } catch (e) {
    if (ctl.signal.aborted) return { ok: false, cancelled: true };
    return { ok: false, error: NO_ANSWER };
  } finally { running.delete(id); }
}
// Ollama's own error text, made readable. Running out of memory is the common one.
function ollamaError(status, body) {
  const msg = String((() => { try { return JSON.parse(body).error; } catch { return body; } })() || '').slice(0, 200);
  if (/memory|out of memory|cuda|alloc/i.test(msg)) return 'The AI model ran out of memory. Close other programs, or pick a smaller model in the AI rewrite tab.';
  return `The AI stopped with an error${status ? ` (${status})` : ''}: ${msg || 'no details'}. Try again, or pick another model in the AI rewrite tab.`;
}
function parseJsonLoose(s) {
  try { return JSON.parse(s); } catch {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch {} }
  return null;
}
const SYSTEM = 'You are a careful copy editor. Follow the instruction exactly. Preserve the meaning, names, numbers, line breaks and formatting of the text. ' +
  'Reply with only the resulting text: no preamble, no quotation marks around it, no explanations.';
// The rewrite buttons' instructions live here, so the window can only ask for one of these.
const REWRITES = {
  clarity: 'Improve the clarity and flow of this text without changing its meaning or length much.',
  concise: 'Make this text more concise. Remove filler and redundancy.',
  formal: 'Rewrite this text in a more formal, professional tone.',
  friendly: 'Rewrite this text in a warmer, friendlier tone.',
  grammar: 'Correct all grammar, spelling and punctuation errors. Change nothing else.',
};
async function rewrite(event, { id, model, action, text } = {}) {
  const instruction = REWRITES[action];
  const bad = instruction ? await checkRequest(model, text) : 'Unknown rewrite.';
  if (bad) return { ok: false, error: bad };
  const ctl = new AbortController();
  running.set(id, ctl);
  let full = '', reached = false;
  try {
    const r = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model, stream: true, options: { temperature: 0.2, num_ctx: contextFor(text, 1.5) },
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: `${instruction}\n\nText:\n${text}` }],
      }),
    });
    reached = true;
    if (!r.ok) return { ok: false, error: ollamaError(r.status, await r.text()) };
    const dec = new TextDecoder(); let buf = '', last = null;
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line) continue;
        const j = JSON.parse(line);
        // Ollama reports a failure part way through (for example running out of memory) as an "error" line.
        if (j.error) return { ok: false, error: ollamaError(0, j.error) };
        last = j;
        const delta = j.message?.content || '';
        if (delta) { full += delta; if (!event.sender.isDestroyed()) event.sender.send('rewrite-chunk', { id, delta }); }
      }
    }
    if (last?.done_reason === 'length') return { ok: false, error: TOO_LONG };
    const out = cleanModelOutput(full);
    // An empty answer must never replace the person's text.
    if (!out) return { ok: false, error: NO_ANSWER };
    return { ok: true, text: out };
  } catch (e) {
    if (ctl.signal.aborted) return { ok: false, cancelled: true };
    return { ok: false, error: reached ? NO_ANSWER : 'Could not reach Ollama on this computer. Is it running?' };
  } finally { running.delete(id); }
}
function cleanModelOutput(s) {
  return s.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*```[a-z]*\n([\s\S]*?)\n```\s*$/, '$1').trim();
}

// ---------- window ----------
let win, tray, quitting = false;
function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 760, minWidth: 820, minHeight: 520, show: false, title: 'LocalProof',
    icon: path.join(__dirname, 'renderer', 'icon.ico'),
    backgroundColor: '#f6f5f1',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // --hidden (used by the Windows sign-in shortcut) starts quietly in the tray.
  win.once('ready-to-show', () => { if (!SELFTEST && !process.argv.includes('--hidden')) win.show(); });
  win.on('close', e => { if (!quitting && tray) { e.preventDefault(); win.hide(); } });
  win.webContents.on('console-message', e => { if (e.level === 'error' || SELFTEST) console.log(`[renderer] ${e.message} (${path.basename(e.sourceId || '')}:${e.lineNumber})`); });
  win.webContents.on('preload-error', (_e, p, err) => console.error('[preload-error]', p, err));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
}
function createTray() {
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'renderer', 'icon.png'));
    if (icon.isEmpty()) return;
    tray = new Tray(icon.resize({ width: 16, height: 16 }));
    buildTrayMenu();
    tray.on('click', showWindow);
  } catch (e) { console.error('tray', e); }
}
// Installed copies manage "start at sign-in" here and in Settings; the copy run from the project
// folder uses tools\add-to-startup.ps1.
const LOGIN = { args: ['--hidden'] };
const startsAtLogin = () => app.isPackaged && app.getLoginItemSettings(LOGIN).openAtLogin;
function setStartAtLogin(on) {
  if (!app.isPackaged) return false;
  app.setLoginItemSettings({ ...LOGIN, openAtLogin: !!on });
  buildTrayMenu();
  return startsAtLogin();
}
function buildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open LocalProof', click: showWindow },
    ...(app.isPackaged ? [{ label: 'Start when I sign in', type: 'checkbox', checked: startsAtLogin(), click: item => setStartAtLogin(item.checked) }] : []),
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}
// ---------- settings that change how the app behaves ----------
function applyTheme() { nativeTheme.themeSource = { System: 'system', Light: 'light', Dark: 'dark' }[settings.theme] || 'system'; }
// Turns the hotkey on or off to match the setting. hotkeyOk is false only when it is wanted but
// another program already has it.
function applyHotkey() {
  // The self-test leaves the real hotkey alone, except with --hotkey-live (which presses no keys).
  if (SELFTEST && !process.argv.includes('--hotkey-live')) return;
  const keys = HOTKEY.replace('Control', 'Ctrl');
  globalShortcut.unregister(HOTKEY);
  if (!settings.hotkeyOn) { hotkeyOk = true; tray?.setToolTip(`LocalProof (${keys} is turned off in Settings)`); return; }
  hotkeyOk = globalShortcut.register(HOTKEY, captureSelection);
  if (!hotkeyOk) console.error('Could not register hotkey', HOTKEY);
  tray?.setToolTip(hotkeyOk ? `LocalProof (${keys} checks the selection in any app)` : `LocalProof (${keys} is used by another program, so it is off)`);
}
function showWindow() { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

// ---------- global hotkey: check the selection in another app ----------
// Key presses and clipboard work go through Windows' own SendKeys and clipboard in one long-lived
// hidden PowerShell, started at launch so the hotkey does not wait for PowerShell to boot each time.
// The clipboard is saved in every format (pictures, files, formatting), not just text, and put back
// afterwards. What LocalProof puts on the clipboard is marked so Windows clipboard history and cloud
// clipboard skip it.
const HELPER_SETUP = [
  'Add-Type -AssemblyName System.Windows.Forms',
  'function Add-LPNoHistory($d) { foreach ($f in \'ExcludeClipboardContentFromMonitorProcessing\',\'CanIncludeInClipboardHistory\',\'CanUploadToCloudClipboard\') { $d.SetData($f, $false, (New-Object IO.MemoryStream(,[byte[]](0,0,0,0)))) } }',
  'function Save-LPClip { $script:lpSaved = $null; try { $o = [Windows.Forms.Clipboard]::GetDataObject(); if ($o) { $d = New-Object Windows.Forms.DataObject; foreach ($f in $o.GetFormats($false)) { try { $v = $o.GetData($f, $false); if ($null -ne $v) { $d.SetData($f, $false, $v) } } catch {} }; if ($d.GetFormats().Count) { $script:lpSaved = $d } } } catch {} }',
  'function Restore-LPClip { try { if ($script:lpSaved) { Add-LPNoHistory $script:lpSaved; [Windows.Forms.Clipboard]::SetDataObject($script:lpSaved, $true, 5, 100) } else { [Windows.Forms.Clipboard]::Clear() } } catch {}; $script:lpSaved = $null }',
  'function Set-LPText($b64) { $d = New-Object Windows.Forms.DataObject; $d.SetData([Windows.Forms.DataFormats]::UnicodeText, $true, [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))); Add-LPNoHistory $d; [Windows.Forms.Clipboard]::SetDataObject($d, $true, 5, 100) }',
];
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
let keyHelper = null, keyWaiters = [];
function startKeyHelper() {
  // -STA: the Windows clipboard only works from a single-threaded apartment.
  keyHelper = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-STA', '-Command', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  keyHelper.stdout.on('data', d => { dbg('helper out: ' + String(d).trim()); if (String(d).includes('LP-DONE')) keyWaiters.splice(0).forEach(r => r()); });
  keyHelper.on('error', e => dbg('helper error: ' + e.message));
  keyHelper.on('exit', code => { dbg('helper exit ' + code); keyHelper = null; keyWaiters.splice(0).forEach(r => r()); });
  dbg('helper started');
  for (const line of HELPER_SETUP) keyHelper.stdin.write(line + '\n\n');
}
// Runs one line in the helper and waits for it to finish. Only fixed commands and base64 text are ever sent.
function helper(command, timeoutMs = 4000) {
  if (!keyHelper) startKeyHelper();
  return new Promise(resolve => {
    const t = setTimeout(resolve, timeoutMs);
    keyWaiters.push(() => { clearTimeout(t); resolve(); });
    keyHelper.stdin.write(`try { ${command} } catch {}; 'LP-DONE'\n\n`);
  });
}
// The delay lets the hotkey's own modifier keys be released first.
const sendKeys = (keys, delayMs) => helper(`Start-Sleep -Milliseconds ${delayMs}; [System.Windows.Forms.SendKeys]::SendWait('${keys}')`, delayMs + 4000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const T0 = Date.now();
function dbg(msg) { if (process.env.LOCALPROOF_AUTOTEST) fs.appendFileSync(process.env.LOCALPROOF_AUTOTEST, `[${Date.now() - T0}ms] ${msg}\n`); }
let capturing = false;
async function captureSelection() {
  dbg(`hotkey fired (own window focused: ${win.isFocused()})`);
  if (capturing) return; capturing = true;
  try {
    if (win.isFocused()) return; // already in our editor
    await helper('Save-LPClip'); // keeps everything on the clipboard
    clipboard.clear();
    dbg('sending copy');
    await sendKeys('^c', 350);
    dbg('copy sent');
    let text = '';
    for (let i = 0; i < 12 && !text; i++) { await sleep(50); text = await clipboard.readText(); }
    await helper('Restore-LPClip');
    showWindow();
    win.webContents.send('external-text', { text, empty: !text });
    if (process.env.LOCALPROOF_AUTOTEST) autoTest(text); // used by tools/hotkey-test.ps1 only
  } catch (e) { dbg('capture error: ' + (e?.stack || e)); }
  finally { capturing = false; }
}
async function pasteBack(text) {
  await helper('Save-LPClip');
  await helper(`Set-LPText '${Buffer.from(text, 'utf8').toString('base64')}'`);
  win.minimize(); // hands focus back to the app the text came from
  await sendKeys('^v', 300);
  await sleep(1500); // slow apps read the clipboard a moment after the paste key
  await helper('Restore-LPClip');
  return true;
}

// Test hook: after a hotkey capture, apply the first suggestion and paste back, logging each step.
async function autoTest(captured) {
  const log = m => fs.appendFileSync(process.env.LOCALPROOF_AUTOTEST, m + '\n');
  try {
    log('captured: ' + JSON.stringify(captured));
    await sleep(1500);
    const js = code => win.webContents.executeJavaScript(code);
    log('focused: ' + win.isFocused() + ' cards: ' + await js(`document.querySelectorAll('.card').length`));
    await js(`document.querySelector('.sug')?.click()`);
    await sleep(400);
    const fixed = await js(`document.querySelector('#editor').value`);
    log('fixed: ' + JSON.stringify(fixed));
    await js(`document.querySelector('#pasteBack').click()`);
    await sleep(1500);
    log('pasted');
  } catch (e) { log('error: ' + e.message); }
}

// ---------- IPC ----------
ipcMain.handle('lint', (_e, text) => lintText(String(text ?? '')));
ipcMain.handle('models', () => listModels());
ipcMain.handle('rewrite', (e, req) => rewrite(e, req));
ipcMain.handle('deep-check', (e, req) => deepCheck(e, req));
ipcMain.handle('rewrite-cancel', (_e, id) => { running.get(id)?.abort(); });
// What the window is told: the saved settings plus a few facts it cannot know by itself.
const publicSettings = () => ({ ...settings, hotkey: HOTKEY.replace('Control', 'Ctrl'), hotkeyOk, version: app.getVersion(), loginAvailable: app.isPackaged, startAtLogin: startsAtLogin() });
ipcMain.handle('settings-get', () => publicSettings());
ipcMain.handle('settings-set', async (_e, patch) => {
  // The window may change only these; the dictionary has its own calls. A wrong value falls
  // back to the default in cleanSettings, and any other key is ignored.
  patch = patch && typeof patch === 'object' ? patch : {};
  const allowed = {};
  for (const k of ['model', 'dialect', 'theme', 'textSize', 'hotkeyOn', 'keepText']) if (k in patch) allowed[k] = patch[k];
  const before = settings;
  settings = cleanSettings({ ...settings, ...allowed }); saveSettings();
  if (settings.dialect !== before.dialect && linter) await linter.setDialect(harper.Dialect[settings.dialect] ?? harper.Dialect.American);
  if (settings.theme !== before.theme) applyTheme();
  if (settings.hotkeyOn !== before.hotkeyOn) applyHotkey();
  // Switching "keep my text" off also removes the text that was already saved.
  if (!settings.keepText && before.keepText) { try { fs.rmSync(draftPath(), { force: true }); } catch {} }
  return publicSettings();
});
ipcMain.handle('login-set', (_e, on) => setStartAtLogin(on === true));
// Opens the folder that holds settings.json and draft.txt; the window cannot choose the folder.
ipcMain.handle('data-folder-open', async () => (await shell.openPath(app.getPath('userData'))) === '');
ipcMain.handle('rule-ignore', (_e, rule) => setRuleIgnored(rule, true));
ipcMain.handle('rule-restore', (_e, rule) => setRuleIgnored(rule, false));
ipcMain.handle('dictionary-add', async (_e, word) => {
  word = typeof word === 'string' ? word.trim().slice(0, 100) : '';
  if (!word || settings.dictionary.includes(word)) return settings.dictionary;
  settings.dictionary.push(word); saveSettings();
  if (linter) await linter.importWords([word]);
  return settings.dictionary;
});
ipcMain.handle('dictionary-remove', async (_e, word) => {
  if (typeof word !== 'string' || !settings.dictionary.includes(word)) return settings.dictionary;
  settings.dictionary = settings.dictionary.filter(w => w !== word); saveSettings();
  // Harper can only clear its added words, so the remaining ones are added back.
  if (linter) { await linter.clearWords(); if (settings.dictionary.length) await linter.importWords(settings.dictionary); }
  return settings.dictionary;
});
// The text in the editor is kept in a file next to the settings, so quitting or restarting never loses it.
const draftPath = () => path.join(app.getPath('userData'), 'draft.txt');
ipcMain.handle('draft-get', () => { if (!settings.keepText) return ''; try { return fs.readFileSync(draftPath(), 'utf8'); } catch { return ''; } });
ipcMain.handle('draft-set', (_e, text) => {
  if (typeof text !== 'string' || text.length > 2e6) return false;
  if (!settings.keepText) { try { fs.rmSync(draftPath(), { force: true }); } catch {} return false; }
  try { if (text) writeFileSafe(draftPath(), text); else fs.rmSync(draftPath(), { force: true }); return true; } catch { return false; }
});
// ---------- opening and saving text files, and copying ----------
// The window never names a file: you pick it in the Windows file box, and only then is it read or written.
const MAX_FILE = 2e6;
const FILE_TYPES = [{ name: 'Text files', extensions: ['txt', 'md'] }, { name: 'All files', extensions: ['*'] }];
function readTextFile(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return { ok: false, error: 'That is not a file.' };
    if (st.size > MAX_FILE) return { ok: false, error: 'That file is too big for LocalProof. The limit is 2 MB.' };
    const buf = fs.readFileSync(file);
    let text;
    if (buf[0] === 0xff && buf[1] === 0xfe) text = buf.subarray(2).toString('utf16le'); // Notepad's "Unicode"
    else if (buf.includes(0)) return { ok: false, error: 'That does not look like a text file. LocalProof opens plain text (.txt) files.' };
    else text = buf.toString('utf8').replace(/^\uFEFF/, '');
    return { ok: true, text: text.replace(/\r\n?/g, '\n'), name: path.basename(file) };
  } catch { return { ok: false, error: 'LocalProof could not open that file.' }; }
}
function writeTextFile(file, text) {
  try { writeFileSafe(file, text.replace(/\r?\n/g, '\r\n')); return { ok: true, name: path.basename(file) }; }
  catch { return { ok: false, error: 'LocalProof could not save the file there.' }; }
}
// The self-test stands in for the file box by setting these.
let testOpenPath = null, testSavePath = null;
ipcMain.handle('file-open', async () => {
  let file = testOpenPath;
  if (!SELFTEST) {
    const r = await dialog.showOpenDialog(win, { title: 'Open a text file', properties: ['openFile'], filters: FILE_TYPES });
    file = r.canceled ? null : r.filePaths[0];
  }
  return file ? readTextFile(file) : { ok: false, canceled: true };
});
ipcMain.handle('file-save', async (_e, text) => {
  if (typeof text !== 'string' || text.length > MAX_FILE) return { ok: false, error: 'There is too much text to save.' };
  let file = testSavePath;
  if (!SELFTEST) {
    const r = await dialog.showSaveDialog(win, { title: 'Save your text', defaultPath: path.join(app.getPath('documents'), 'LocalProof.txt'), filters: FILE_TYPES });
    file = r.canceled ? null : r.filePath;
  }
  return file ? writeTextFile(file, text) : { ok: false, canceled: true };
});
ipcMain.handle('copy-text', async (_e, text) => {
  if (typeof text !== 'string' || text.length > MAX_FILE) return false;
  try { await clipboard.writeText(text); return true; } catch { return false; }
});
// ---------- checking for a newer version ----------
// The only time LocalProof contacts the internet, and only when the person clicks "Check for
// updates". It asks GitHub for the newest release's version number. Nothing about the person or
// their writing is sent, nothing is downloaded and nothing is installed: a newer version is
// reported, and a button opens the download page in their own browser.
const UPDATE_API = 'https://api.github.com/repos/gitplots/LocalProof/releases/latest';
const UPDATE_PAGE = 'https://github.com/gitplots/LocalProof/releases/latest';
// "v1.2.3" or "1.2.3" -> [1, 2, 3]; anything else -> null.
function parseVersion(v) {
  const m = /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/.exec(typeof v === 'string' ? v.trim() : '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function isNewerVersion(latest, current) {
  const a = parseVersion(latest), b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
// Turns GitHub's answer into what the window shows. Only the version number is taken from it.
function readUpdateAnswer(status, body, current) {
  if (status === 404) return { ok: true, current, latest: '', newer: false, none: true };
  if (status === 403 || status === 429) return { ok: false, error: 'GitHub is not answering update checks from this network right now. Try again in an hour.' };
  if (status !== 200) return { ok: false, error: `GitHub answered with an error (${status}). Try again later.` };
  let tag = '';
  try { const j = JSON.parse(body); if (j && j.draft !== true && j.prerelease !== true) tag = j.tag_name; } catch {}
  const v = parseVersion(tag);
  if (!v) return { ok: false, error: 'GitHub gave an answer LocalProof could not read. Try again later.' };
  const latest = v.join('.');
  return { ok: true, current, latest, newer: isNewerVersion(latest, current) };
}
let updateChecking = false;
async function checkForUpdate() {
  const current = app.getVersion();
  if (updateChecking) return { ok: false, error: 'Already checking.' };
  updateChecking = true;
  try {
    const r = await fetch(UPDATE_API, {
      redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'LocalProof' },
    });
    const body = (await r.text()).slice(0, 200000);
    return readUpdateAnswer(r.status, body, current);
  } catch {
    return { ok: false, error: 'Could not reach GitHub. Check your internet connection and try again.' };
  } finally { updateChecking = false; }
}
ipcMain.handle('update-check', () => checkForUpdate());
// Opens the one fixed download page in the person's browser; the window cannot choose the address.
ipcMain.handle('update-open', async () => { await shell.openExternal(UPDATE_PAGE); return true; });
ipcMain.handle('app-version', () => app.getVersion());
ipcMain.handle('paste-back', (_e, text) => pasteBack(typeof text === 'string' ? text : ''));

// ---------- app ----------
if (!app.requestSingleInstanceLock()) {
  // Only one copy may run. A self-test started next to a running copy would otherwise exit silently with success.
  if (SELFTEST) {
    console.error('SELFTEST failed: LocalProof is already running. Quit it from the tray icon (right-click, Quit), then run the self-test again.');
    app.exit(1);
  } else app.quit();
}
app.on('second-instance', (_e, argv) => { if (win && !argv.includes('--selftest')) showWindow(); });
app.whenReady().then(async () => {
  loadSettings();
  applyTheme();
  // No menu at all: Electron's default one would let Ctrl+R reload the window (erasing the text)
  // and Ctrl+Shift+I open developer tools. Copy, paste and undo still work in the editor.
  Menu.setApplicationMenu(null);
  // Hard network rule: the UI may only load its own files and talk to this computer.
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => {
    let ok = false;
    try {
      const u = new URL(details.url);
      ok = u.protocol === 'file:' || u.protocol === 'devtools:' || u.protocol === 'data:' || u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    } catch { ok = false; }
    cb({ cancel: !ok });
  });
  createWindow();
  initLinter().catch(e => console.error('harper init', e));
  if (!SELFTEST) {
    createTray();
    startKeyHelper();
    applyHotkey();
  } else {
    runSelfTest();
  }
});
app.on('will-quit', () => { globalShortcut.unregisterAll(); try { keyHelper?.kill(); } catch {} });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ---------- self test: npm run selftest ----------
async function runSelfTest() {
  // An installed copy cannot write inside its own program folder, so it saves the screenshot to Temp.
  const out = app.isPackaged ? path.join(app.getPath('temp'), 'localproof-selftest.png') : path.join(__dirname, 'tools', 'selftest.png');
  const sample = process.env.LOCALPROOF_SAMPLE || 'Thiss sentence have an mistake. I can not beleive its true , really.\n\nLocalProof check you\'re writing on this computer. Nothing are sent anywhere.';
  try {
    await new Promise(r => win.webContents.once('did-finish-load', r));
    win.show();
    await sleep(1000);
    console.log('SELFTEST editor at start', JSON.stringify(await win.webContents.executeJavaScript('document.querySelector("#editor").value')));
    await win.webContents.executeJavaScript(`window.__selftest(${JSON.stringify(sample)})`);
    await sleep(1500);
    const info = await win.webContents.executeJavaScript('window.__state()');
    console.log('SELFTEST state', JSON.stringify(info));
    const models = await listModels();
    console.log('SELFTEST ollama', models.ok, models.models.map(m => m.name).join(', '));
    console.log('SELFTEST ai message', JSON.stringify(await win.webContents.executeJavaScript('document.querySelector("#aiSetup").hidden ? "" : document.querySelector("#aiSetup").innerText.replace(/\\s+/g, " ").trim()')));
    console.log('SELFTEST deep button disabled', await win.webContents.executeJavaScript('document.querySelector("#deepCheck").disabled'));
    if (process.argv.includes('--deep')) {
      const js = code => win.webContents.executeJavaScript(code);
      await js(`document.querySelector('#deepCheck').click()`);
      for (let i = 0; i < 150; i++) { await sleep(1000); if (await js(`document.querySelector('#deepCheck').textContent`) === 'Deep check with AI') break; }
      console.log('SELFTEST deep model', await js('document.querySelector("#deepModel").textContent'));
      const cards = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll('.card.ai')].map(c => [c.querySelector('.kind').textContent, c.querySelector('.problem').textContent, c.querySelector('.sug')?.textContent, c.querySelector('.msg').textContent]))`));
      for (const c of cards) console.log('SELFTEST deep card', JSON.stringify(c));
      const err = await js('document.querySelector("#aiError").hidden ? "" : document.querySelector("#aiError").textContent');
      if (err) console.log('SELFTEST deep error', err);
    }
    if (process.argv.includes('--extra')) await selfTestExtra();
    // LOCALPROOF_SHOT_TAB=AI or Words takes the screenshot with that tab open.
    if (/^(AI|Words)$/.test(process.env.LOCALPROOF_SHOT_TAB || '')) { await win.webContents.executeJavaScript(`document.querySelector('#tab${process.env.LOCALPROOF_SHOT_TAB}').click()`); await sleep(500); }
    if (process.env.LOCALPROOF_SHOT_TAB === 'Settings') { await win.webContents.executeJavaScript(`document.querySelector('#settingsOpen').click()`); await sleep(500); }
    const img = await win.webContents.capturePage();
    fs.writeFileSync(out, img.toPNG());
    console.log('SELFTEST screenshot', out);
  } catch (e) { console.error('SELFTEST failed', e); process.exitCode = 1; }
  quitting = true; app.exit(process.exitCode || 0); // app.quit() would always exit with 0
}
// Open file, Save as, Copy all and Clear, through the window's own buttons.
async function selfTestEditorButtons(js, check) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-files-'));
  const click = id => js(`document.querySelector('#${id}').click()`);
  const value = () => js(`document.querySelector('#editor').value`);
  const msg = () => js(`document.querySelector('#toolMsg').textContent`);
  const before = await value();
  try {
    // open: a normal file, Notepad's Unicode, a file with a byte-order mark
    fs.writeFileSync(path.join(dir, 'in.txt'), 'First line.\r\nSecond line with a mistaek.\r\n');
    testOpenPath = path.join(dir, 'in.txt'); await click('fileOpen'); await sleep(1200);
    check('file-open', (await value()) === 'First line.\nSecond line with a mistaek.\n' && /in\.txt/.test(await msg()) && (await js(`document.querySelectorAll('#issues .card').length`)) >= 1, JSON.stringify(await msg()));
    await js(`document.execCommand('undo')`); await sleep(300);
    check('file-open-undo', (await value()) === before);
    fs.writeFileSync(path.join(dir, 'u16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Caf\u00e9 text', 'utf16le')]));
    fs.writeFileSync(path.join(dir, 'bom.txt'), '\uFEFFWith a mark');
    check('file-open-encodings', readTextFile(path.join(dir, 'u16.txt')).text === 'Caf\u00e9 text' && readTextFile(path.join(dir, 'bom.txt')).text === 'With a mark');
    // refused: not text, too big, a folder, missing; the editor keeps its text
    fs.writeFileSync(path.join(dir, 'pic.bin'), Buffer.from([1, 2, 0, 3]));
    fs.writeFileSync(path.join(dir, 'big.txt'), Buffer.alloc(MAX_FILE + 1, 97));
    testOpenPath = path.join(dir, 'pic.bin'); await click('fileOpen'); await sleep(500);
    check('file-open-refuses-non-text', (await value()) === before && /text file/.test(await msg()), JSON.stringify(await msg()));
    check('file-open-refuses-others', !readTextFile(path.join(dir, 'big.txt')).ok && !readTextFile(dir).ok && !readTextFile(path.join(dir, 'none.txt')).ok);
    testOpenPath = null; await click('fileOpen'); await sleep(300);
    check('file-open-cancel', (await value()) === before);
    // save
    testSavePath = path.join(dir, 'out.txt'); await click('fileSave'); await sleep(600);
    check('file-save', fs.readFileSync(testSavePath, 'utf8') === before.replace(/\n/g, '\r\n') && /out\.txt/.test(await msg()), JSON.stringify(await msg()));
    check('file-save-only-text', (await js(`api.saveFile({ path: 'C:/x' })`)).ok === false && (await js(`api.saveFile('x'.repeat(2000001))`)).ok === false);
    // copy: only when the clipboard holds nothing but text, and what was there is put back
    const items = await clipboard.read().catch(() => null);
    if (items && items.every(i => (i.types || []).every(t => t.startsWith('text/')))) {
      const had = await clipboard.readText();
      await click('copyAll'); await sleep(300);
      const got = await clipboard.readText();
      if (had) await clipboard.writeText(had); else clipboard.clear();
      check('copy-all', got.replace(/\r\n/g, '\n') === before && /Copied/.test(await msg()));
    } else console.log('SELFTEST check copy-all SKIPPED (the clipboard holds something that is not text)');
    // clear, and Ctrl+Z brings it back
    await click('clearAll'); await sleep(400);
    check('clear', (await value()) === '' && /Ctrl\+Z/.test(await msg()));
    await js(`document.execCommand('undo')`); await sleep(400);
    check('clear-undo', (await value()) === before);
    await js(`(() => { const ta = document.querySelector('#editor'); ta.focus(); ta.select(); document.execCommand('delete'); })()`); await sleep(300);
    await click('fileSave'); await click('copyAll'); await click('clearAll'); await sleep(300);
    check('empty-editor-nothing-to-do', /nothing/i.test(await msg()) && !fs.existsSync(path.join(dir, 'out2.txt')));
    await js(`(() => { const ta = document.querySelector('#editor'); ta.focus(); document.execCommand('insertText', false, ${JSON.stringify(before)}); })()`); await sleep(800);
  } finally { testOpenPath = testSavePath = null; fs.rmSync(dir, { recursive: true, force: true }); }
}
// "Ignore this rule": the card's button switches the rule off, it stays off, and Settings turns it back on.
async function selfTestRules(js, check) {
  const setText = t => js(`(() => { const ta = document.querySelector('#editor'); ta.focus(); ta.select(); document.execCommand('insertText', false, ${JSON.stringify(t)}); })()`);
  const rulesShown = () => js(`window.__state().harper.map(l => l[0] + ':' + l[1])`);
  const before = await js(`document.querySelector('#editor').value`);
  await setText('This idea is very unique. That plan is very unique too. Thiss is misspelled.'); await sleep(1500);
  const lints = await lintText('This idea is very unique. That plan is very unique too. Thiss is misspelled.');
  check('rule-names-known', lints.length >= 3 && lints.every(l => ruleNames.has(l.rule)) && lints.every((l, i) => i === 0 || lints[i - 1].start <= l.start), lints.map(l => l.rule).join(','));
  const cardsBefore = await js(`document.querySelectorAll('#issues .card').length`);
  check('rule-button-not-on-spelling', await js(`[...document.querySelectorAll('#issues .card')].every(c => c.classList.contains('spelling') === !c.querySelector('.ignoreRule'))`));
  await js(`document.querySelector('#issues .card .ignoreRule').click()`); await sleep(1500);
  const cardsAfter = await js(`document.querySelectorAll('#issues .card').length`);
  check('rule-ignored-hides-all-of-its-kind', settings.ignoredRules.length === 1 && cardsBefore - cardsAfter === 2, `${cardsBefore} -> ${cardsAfter} ${settings.ignoredRules}`);
  const rule = settings.ignoredRules[0];
  check('rule-ignored-saved', JSON.parse(fs.readFileSync(settingsPath(), 'utf8')).ignoredRules.includes(rule));
  // a fresh checker (as after a restart) still has it off
  linter = null;
  check('rule-ignored-after-restart', !(await lintText('This idea is very unique.')).some(l => l.rule === rule));
  check('rule-spelling-still-checked', (await lintText('Thiss is misspelled.')).some(l => l.kind === 'Spelling'));
  await js(`api.ignoreRule('SpellCheck')`); await js(`api.ignoreRule('NotARule')`); await js(`api.ignoreRule({ evil: 1 })`);
  check('rule-only-real-rules', settings.ignoredRules.length === 1);
  await js(`document.querySelector('#settingsOpen').click()`); await sleep(300);
  check('rule-listed-in-settings', await js(`document.querySelectorAll('#ruleList li').length === 1 && document.querySelector('#rulesEmpty').hidden`));
  await js(`document.querySelector('#ruleList li button').click()`); await sleep(1500);
  check('rule-turned-back-on', settings.ignoredRules.length === 0 && (await js(`document.querySelectorAll('#issues .card').length`)) === cardsBefore && (await js(`document.querySelectorAll('#ruleList li').length === 0 && !document.querySelector('#rulesEmpty').hidden`)));
  await js(`document.querySelector('#settingsClose').click()`);
  await setText(before); await sleep(800);
}
// The Settings panel, through the window's own buttons and calls.
async function selfTestSettings(js, check) {
  await js(`document.querySelector('#settingsOpen').click()`);
  check('settings-panel-opens', await js(`document.querySelector('#settings').open === true`));
  const set = (id, value) => js(`(() => { const e = document.querySelector('#${id}'); if (e.type === 'checkbox') e.checked = ${JSON.stringify(value)}; else e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('change')); })()`);
  await set('setTheme', 'Dark'); await sleep(200);
  check('settings-theme', nativeTheme.themeSource === 'dark' && settings.theme === 'Dark', nativeTheme.themeSource);
  await set('setTheme', 'System'); await sleep(200);
  await set('setTextSize', 'Large'); await sleep(200);
  check('settings-text-size', settings.textSize === 'Large' && (await js(`getComputedStyle(document.querySelector('#editor')).fontSize === getComputedStyle(document.querySelector('#backdrop')).fontSize && parseFloat(getComputedStyle(document.querySelector('#editor')).fontSize) > 16`)));
  await set('setTextSize', 'Normal'); await sleep(200);
  await set('setDialect', 'British'); await sleep(300);
  check('settings-english', settings.dialect === 'British' && (await js(`document.querySelector('#dialect').value`)) === 'British');
  await set('setDialect', 'American'); await sleep(300);
  // keep my text: off removes the saved text and refuses to save more
  await js(`api.setDraft('Text to forget.')`);
  await set('setKeepText', false); await sleep(300);
  check('settings-keep-text-off', !fs.existsSync(draftPath()) && (await js(`api.setDraft('more')`)) === false && (await js(`api.getDraft()`)) === '');
  await set('setKeepText', true); await sleep(200);
  await set('setHotkey', false); await sleep(200);
  check('settings-hotkey-off', settings.hotkeyOn === false && /turned off/.test(await js(`document.querySelector('#hotkeyHint').textContent`)));
  await set('setHotkey', true); await sleep(200);
  // --hotkey-live: the switch really registers and releases the hotkey with Windows. No key is
  // pressed. If another program (or another LocalProof) holds the keys, the warning must show.
  if (process.argv.includes('--hotkey-live')) {
    await set('setHotkey', false); await sleep(300);
    check('hotkey-live-off', !globalShortcut.isRegistered(HOTKEY));
    await set('setHotkey', true); await sleep(300);
    const registered = globalShortcut.isRegistered(HOTKEY);
    const hint = await js(`document.querySelector('#hotkeyHint').textContent`);
    const note = await js(`document.querySelector('#setHotkeyNote').textContent`);
    console.log(`SELFTEST hotkey-live registered ${registered}`);
    check('hotkey-live-on', registered ? (hotkeyOk && /checks the selected text/.test(hint)) : (!hotkeyOk && /another program/.test(hint) && /Another program/.test(note)), JSON.stringify(hint));
    await set('setHotkey', false); await sleep(300);
    check('hotkey-live-released', !globalShortcut.isRegistered(HOTKEY));
    await set('setHotkey', true); await sleep(200);
  }
  // --login-live (installed copies only): "Start when I sign in" really switches on and off again.
  if (process.argv.includes('--login-live')) {
    if (!app.isPackaged) console.log('SELFTEST check login-live SKIPPED (not an installed copy)');
    else {
      const was = startsAtLogin();
      await js(`api.setStartAtLogin(true)`); const on = startsAtLogin();
      await js(`api.setStartAtLogin(false)`); const off = startsAtLogin();
      if (was) await js(`api.setStartAtLogin(true)`);
      check('login-live', on === true && off === false, JSON.stringify({ on, off }));
      check('login-row-shown', await js(`document.querySelector('#setLoginRow').hidden === false`));
    }
  }
  // the window cannot slip other keys or values into the settings file
  await js(`api.setSettings({ dictionary: ['hacked'], evil: 1, theme: 'Neon' })`);
  check('settings-only-known-keys', !('evil' in settings) && !settings.dictionary.includes('hacked') && settings.theme === 'System');
  const saved = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
  check('settings-saved', saved.theme === 'System' && saved.textSize === 'Normal' && saved.hotkeyOn === true && saved.keepText === true);
  await js(`document.querySelector('#settingsClose').click()`);
  check('settings-panel-closes', await js(`document.querySelector('#settings').open === false`));
}
// --selftest --extra: checks for the safety fixes and the newer features. Prints "SELFTEST check <name> PASS|FAIL".
async function selfTestExtra() {
  const js = code => win.webContents.executeJavaScript(code);
  const check = (name, ok, detail = '') => { console.log(`SELFTEST check ${name} ${ok ? 'PASS' : 'FAIL'}${detail ? ' ' + detail : ''}`); if (!ok) process.exitCode = 1; };
  check('no-app-menu (Ctrl+R cannot reload)', Menu.getApplicationMenu() === null);
  check('cloud-models-hidden', isCloudModel({ name: 'gpt-oss:120b-cloud' }) && isCloudModel({ name: 'x:cloud' }) && isCloudModel({ name: 'm', remote_host: 'https://ollama.com' }) && !isCloudModel({ name: 'qwen3:8b' }));
  check('ollama-address-local-only', new URL(OLLAMA).hostname === '127.0.0.1' || new URL(OLLAMA).hostname === 'localhost', OLLAMA);
  check('update-version-compare', isNewerVersion('v0.3.0', '0.2.1') && isNewerVersion('0.10.0', '0.9.9') && !isNewerVersion('0.2.1', '0.2.1') && !isNewerVersion('0.2.0', '0.2.1') && !isNewerVersion('nonsense', '0.2.1') && !isNewerVersion('1.0.0-beta', '0.2.1'));
  {
    const newer = readUpdateAnswer(200, JSON.stringify({ tag_name: 'v9.9.9', html_url: 'https://example.com/elsewhere' }), '0.2.1');
    const same = readUpdateAnswer(200, JSON.stringify({ tag_name: 'v0.2.1' }), '0.2.1');
    const draft = readUpdateAnswer(200, JSON.stringify({ tag_name: 'v9.9.9', draft: true }), '0.2.1');
    check('update-answer-read', newer.ok && newer.newer && newer.latest === '9.9.9' && !('url' in newer) && same.ok && !same.newer && !draft.ok
      && readUpdateAnswer(404, '', '0.2.1').none === true && !readUpdateAnswer(403, '', '0.2.1').ok && !readUpdateAnswer(200, '<html>', '0.2.1').ok);
    check('update-addresses-fixed', new URL(UPDATE_API).hostname === 'api.github.com' && new URL(UPDATE_PAGE).hostname === 'github.com' && UPDATE_PAGE.startsWith('https://github.com/gitplots/LocalProof/'));
    // the window itself still cannot reach the internet: only the main program asks GitHub
    const blocked = await js(`fetch('https://api.github.com/').then(() => 'reached', () => 'blocked')`);
    check('window-still-offline', blocked === 'blocked', blocked);
    check('update-button-present', await js(`!!document.querySelector('#updateCheck') && document.querySelector('#updateBar').hidden === true`));
    // --update-live asks GitHub for real (needs the internet; not used by the automatic checks)
    if (process.argv.includes('--update-live')) {
      await js(`document.querySelector('#updateCheck').click()`);
      await sleep(6000);
      const shown = await js(`document.querySelector('#updateBar').hidden ? '' : document.querySelector('#updateMsg').textContent`);
      check('update-live', /up to date|is available|no released version/i.test(shown), JSON.stringify(shown));
    }
  }
  check('settings-cleaned', JSON.stringify(cleanSettings({ dialect: 'Klingon', dictionary: 'oops', model: 5, theme: 'Neon', textSize: 99, hotkeyOn: 'no', keepText: 0 })) === JSON.stringify({ model: '', dialect: 'American', theme: 'System', textSize: 'Normal', hotkeyOn: true, keepText: true, dictionary: [], ignoredRules: [] }));
  check('rules-cleaned', JSON.stringify(cleanSettings({ ignoredRules: ['VeryUnique', 'VeryUnique', 'SpellCheck', 'bad name!', 7] }).ignoredRules) === '["VeryUnique"]');
  await selfTestSettings(js, check);
  await selfTestRules(js, check);
  await selfTestEditorButtons(js, check);
  // dictionary add and remove, through the window's own calls
  await js(`api.addWord('Zorblat')`);
  const lintsWith = await lintText('Zorblat is here.');
  await js(`api.removeWord('Zorblat')`);
  const lintsWithout = await lintText('Zorblat is here.');
  check('dictionary-remove', !lintsWith.some(l => l.problem === 'Zorblat') && lintsWithout.some(l => l.problem === 'Zorblat'));
  // the editor's text is saved and comes back
  await js(`api.setDraft('Saved draft text.')`);
  check('draft-saved', (await js(`api.getDraft()`)) === 'Saved draft text.');
  await js(`api.setDraft('')`);
  // a rewrite must refuse unknown actions and missing models, and never return empty text
  const unknown = await rewrite({ sender: { isDestroyed: () => true } }, { id: 'x1', model: 'qwen3:8b', action: 'delete-everything', text: 'Hello.' });
  check('rewrite-unknown-action-refused', !unknown.ok);
  const noModel = await deepCheck(null, { id: 'x2', model: 'not-installed:1b', text: 'Hello.' });
  check('ai-uninstalled-model-refused', !noModel.ok && /not installed/.test(noModel.error));
  const long = await deepCheck(null, { id: 'x3', model: settings.model, text: 'word '.repeat(3000) });
  check('ai-too-long-refused', !long.ok && /too long/i.test(long.error));
  const models = await listModels();
  if (models.ok && models.recommended) {
    const r = await rewrite({ sender: { isDestroyed: () => true } }, { id: 'x4', model: models.recommended, action: 'grammar', text: 'She dont like apples.' });
    check('rewrite-works', r.ok && r.text.trim().length > 0, JSON.stringify(r.text || r.error));
  }
  // the deep check button shows the too-long message without calling the AI (only when the AI is set up)
  if (!(await js(`document.querySelector('#deepCheck').disabled`))) await js(`(() => { const t = document.querySelector('#editor'); t.value = 'word '.repeat(3000); t.setSelectionRange(0, 0); document.querySelector('#deepCheck').click(); })()`);
  else console.log('SELFTEST check deep-too-long-message SKIPPED (no AI model)');
  if (!(await js(`document.querySelector('#deepCheck').disabled`))) check('deep-too-long-message', /too long/.test(await js(`document.querySelector('#deepError').textContent`)));
  // the hotkey keeps what was in the editor and brings it back afterwards
  await js(`(() => { const t = document.querySelector('#editor'); t.value = 'My own draft.'; t.dispatchEvent(new Event('input')); })()`);
  win.webContents.send('external-text', { text: 'Text from Notepad.', empty: false });
  await sleep(300);
  const during = await js(`document.querySelector('#editor').value`);
  await js(`document.querySelector('#externalDismiss').click()`);
  await sleep(200);
  const after = await js(`document.querySelector('#editor').value`);
  check('hotkey-sets-aside-editor-text', during === 'Text from Notepad.' && after === 'My own draft.', JSON.stringify([during, after]));
}
