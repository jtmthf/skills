#!/usr/bin/env node
// Statechart CLI: validate, check, build a self-contained HTML studio, export
// Mermaid or XState JSON, and import a TLC state-graph dump. No network, no
// dependencies beyond Node 18+.
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve, join, basename } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const E = require('./engine.cjs');

const USAGE = `Usage:
  statechart.mjs validate MODEL.json
  statechart.mjs check    MODEL.json [--machine ID] [--json] [--max-states N]
  statechart.mjs build    MODEL.json --out FILE.html [--editor vscode|cursor|zed|idea|none] [--source-root DIR]
  statechart.mjs compare  BEFORE.json AFTER.json [--machine ID] [--json]
  statechart.mjs mermaid  MODEL.json [--machine ID]
  statechart.mjs xstate   MODEL.json [--machine ID]
  statechart.mjs import-dot STATES.dot --state VAR[,VAR...] [--regions] [--view VIEW.json] [--id ID] [--title T] [--spec FILE.tla] --out MODEL.json

MODEL.json is one machine ({ id, config, rules, ... }) or a bundle
({ title, machines: [ ... ] }). See references/model-format.md.

Exit codes: 0 ok / every rule holds, 1 a rule is broken, 2 invalid input.`;

function die(msg, code = 2) {
  process.stderr.write(msg.endsWith('\n') ? msg : msg + '\n');
  process.exit(code);
}

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) flags[k] = true;
      else { flags[k] = next; i++; }
    } else pos.push(a);
  }
  return { pos, flags };
}

function loadDoc(path) {
  if (!path) die(USAGE);
  if (!existsSync(path)) die(`No such file: ${path}`);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    die(`${path} is not valid JSON: ${e.message}`);
  }
}

function pickMachines(doc, id) {
  const ms = E.machinesOf(doc);
  if (!id) return ms;
  const m = ms.filter((x) => (x.id || (x.config && x.config.id)) === id);
  if (!m.length) die(`No machine with id "${id}". Available: ${ms.map((x) => x.id).join(', ')}`);
  return m;
}

const LAMP = { holds: 'holds      ', broken: 'BROKEN     ', 'not-checked': 'not checked' };

function formatTrace(r) {
  if (!r.trace) return [];
  const lines = [`      0. start in ${r.trace.start.label}${ctxStr(r.trace.start.ctx)}`];
  r.trace.steps.forEach((s, i) => {
    const loop = r.cycleFrom != null && i === r.cycleFrom ? '   (loop starts here)' : '';
    const trig = r.triggerAt != null && i === r.triggerAt - 1 ? '   (trigger reached)' : '';
    const assume = s.assumptions.length ? `   assuming ${s.assumptions.map((a) => `${a.guard}=${a.value}`).join(', ')}` : '';
    lines.push(`      ${i + 1}. ${s.event.label} -> ${s.state.label}${ctxStr(s.state.ctx)}${assume}${loop}${trig}`);
  });
  if (r.cycleFrom != null) lines.push(`      ... repeats from step ${r.cycleFrom + 1}`);
  return lines;
}

function ctxStr(ctx) {
  const keys = Object.keys(ctx || {});
  if (!keys.length) return '';
  return '  ' + E.stableStringify(ctx);
}

function cmdValidate(doc) {
  let bad = false;
  for (const m of E.machinesOf(doc)) {
    const v = E.validate(m);
    const id = m.id || (m.config && m.config.id);
    console.log(`${id}: ${v.counts.states} states, ${v.counts.transitions} transitions`);
    for (const i of v.issues) {
      console.log(`  ${i.level}: ${i.at ? i.at + ': ' : ''}${i.message}`);
      if (i.level === 'error') bad = true;
    }
    if (v.unmodeledActions.length) console.log(`  note: actions with no assignment (no effect on context): ${v.unmodeledActions.join(', ')}`);
    if (m.kind === 'implicit' || m.provenance === 'estimated-from-source' || m.provenance === 'extracted') {
      const n = v.uncited.length;
      if (n) console.log(`  evidence: ${n} item(s) cite no source: ${v.uncited.slice(0, 12).map((u) => u.id).join(', ')}${n > 12 ? ', ...' : ''}`);
      else console.log('  evidence: every state and transition cites source');
    }
  }
  process.exit(bad ? 2 : 0);
}

function cmdCheck(doc, flags) {
  const out = [];
  let anyBroken = false;
  for (const m of pickMachines(doc, flags.machine)) {
    if (!m.rules || !m.rules.rules || !m.rules.rules.length) {
      out.push({ machine: m.id, skipped: 'no rules' });
      continue;
    }
    const r = E.check(m, flags['max-states'] ? { maxStates: Number(flags['max-states']) } : undefined);
    if (r.rules.some((x) => x.verdict === 'broken' && !x.witness)) anyBroken = true;
    out.push(r);
  }
  if (flags.json) {
    console.log(JSON.stringify(out, null, 2));
  } else {
    for (const r of out) {
      if (r.skipped) { console.log(`${r.machine}: no rules to check`); continue; }
      const s = r.stats;
      console.log(`${r.machine}: explored ${s.states} states, ${s.transitions} transitions${s.truncated ? ` (STOPPED at the ${s.maxStates}-state bound; "holds" becomes "not checked")` : ''}`);
      if (r.unresolvedGuards.length) console.log(`  guards with no expression (both outcomes explored): ${r.unresolvedGuards.join(', ')}`);
      for (const d of r.diagnostics) console.log(`  ${d.level}: ${d.at ? d.at + ': ' : ''}${d.message}`);
      for (const x of r.rules) {
        const tag = x.witness ? 'holds (witness below)' : LAMP[x.verdict];
        console.log(`  ${tag}  ${x.id} [${x.kind}]${x.description ? ' - ' + x.description : ''}`);
        if (x.note && x.verdict !== 'holds') console.log(`      ${x.note}`);
        if (x.assumes) console.log(`      path assumes guards: ${x.assumes.map((a) => `${a.guard}=${a.value}`).join(', ')}`);
        for (const l of formatTrace(x)) console.log(l);
      }
    }
  }
  process.exit(anyBroken ? 1 : 0);
}

const EDITORS = {
  vscode: 'vscode://file/{abs}:{line}',
  cursor: 'cursor://file/{abs}:{line}',
  zed: 'zed://file/{abs}:{line}',
  idea: 'idea://open?file={abs}&line={line}',
  none: '',
};

function cmdBuild(doc, flags, modelPath) {
  if (!flags.out || flags.out === true) die('build needs --out FILE.html');
  const machines = E.machinesOf(doc);
  // Validate up front so a broken model fails here, not in the browser.
  let errors = 0;
  for (const m of machines) {
    const v = E.validate(m);
    for (const i of v.issues) if (i.level === 'error') { errors++; process.stderr.write(`${m.id}: ${i.at ? i.at + ': ' : ''}${i.message}\n`); }
  }
  if (errors) die(`Fix ${errors} model error(s) before building.`);

  const modelDir = dirname(resolve(modelPath));
  const rootFlag = flags['source-root'];
  const sourceRoot = rootFlag && rootFlag !== true ? resolve(rootFlag) : doc.sourceRoot ? resolve(modelDir, doc.sourceRoot) : process.cwd();
  const editor = flags.editor && flags.editor !== true ? flags.editor : 'vscode';
  if (!(editor in EDITORS)) die(`Unknown editor "${editor}". Use one of: ${Object.keys(EDITORS).join(', ')}`);

  const bundle = {
    title: doc.title || (machines.length === 1 ? machines[0].title || machines[0].id : 'State machines'),
    summary: doc.summary || null,
    scope: doc.scope || null,
    generatedAt: new Date().toISOString(),
    sourceRoot,
    editorUrl: EDITORS[editor],
    machines,
  };

  const read = (p) => readFileSync(join(here, p), 'utf8');
  const LS = String.fromCharCode(0x2028), PS = String.fromCharCode(0x2029);
  const json = JSON.stringify(bundle).replace(/</g, '\\u003c').split(LS).join('\\u2028').split(PS).join('\\u2029');
  const esc = (s) => s.replace(/<\/script/gi, '<\\/script');
  const parts = {
    '/*__CSS__*/': read('app/app.css'),
    '/*__ELK__*/': esc(read('vendor/elkjs/elk.bundled.js')),
    '/*__ENGINE__*/': esc(read('engine.cjs')),
    '/*__APP__*/': esc(read('app/app.js')),
    '__DATA__': json,
    '__TITLE__': escapeHtml(bundle.title),
  };
  let html = read('app/template.html');
  for (const [k, v] of Object.entries(parts)) {
    const at = html.indexOf(k);
    if (at < 0) die(`Template is missing ${k}`);
    html = html.slice(0, at) + v + html.slice(at + k.length);
  }
  const out = resolve(flags.out);
  writeFileSync(out, html);
  const kb = Math.round(statSync(out).size / 1024);
  console.log(`Wrote ${out} (${kb} KB, ${machines.length} machine${machines.length === 1 ? '' : 's'}). Open it in a browser; it works offline.`);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function cmdMermaid(doc, flags) {
  for (const m of pickMachines(doc, flags.machine)) process.stdout.write(E.toMermaid(m) + '\n');
}

function cmdXState(doc, flags) {
  const ms = pickMachines(doc, flags.machine).map((m) => m.config);
  console.log(JSON.stringify(ms.length === 1 ? ms[0] : ms, null, 2));
}

function cmdCompare(before, after, flags) {
  const pick = (doc) => {
    const ms = pickMachines(doc, flags.machine);
    if (ms.length !== 1) die('compare needs one machine per file; pass --machine ID.');
    return ms[0];
  };
  const a = pick(before), b = pick(after);
  const ra = E.check(a), rb = E.check(b);
  const ids = new Set([...ra.rules.map((r) => r.id), ...rb.rules.map((r) => r.id)]);
  const rows = [];
  for (const id of ids) {
    const x = ra.rules.find((r) => r.id === id), y = rb.rules.find((r) => r.id === id);
    const da = (a.rules.rules || []).find((r) => r.id === id), db = (b.rules.rules || []).find((r) => r.id === id);
    let outcome;
    if (!x || !y) outcome = 'only in one run';
    else if (JSON.stringify([da.kind, da.when, da.then]) !== JSON.stringify([db.kind, db.when, db.then])) outcome = 'rule changed; not comparable';
    else if (x.verdict === 'not-checked' || y.verdict === 'not-checked') outcome = 'not checked';
    else if (x.kind === 'reachable') outcome = x.verdict === y.verdict ? (y.verdict === 'holds' ? 'still reachable' : 'still unreachable') : y.verdict === 'holds' ? 'now reachable' : 'no longer reachable';
    else if (x.verdict === 'broken' && y.verdict === 'holds') outcome = 'fixed';
    else if (x.verdict === 'broken' && y.verdict === 'broken') outcome = 'still broken';
    else if (x.verdict === 'holds' && y.verdict === 'broken') outcome = 'broken by the change';
    else outcome = 'holds before and after';
    rows.push({ id, outcome, before: x && x.verdict, after: y && y.verdict, afterTrace: y && y.verdict === 'broken' ? y.trace : undefined });
  }
  const sameBounds = JSON.stringify([a.rules.context, a.rules.init, a.rules.events, a.rules.bounds, a.rules.fairness]) === JSON.stringify([b.rules.context, b.rules.init, b.rules.events, b.rules.bounds, b.rules.fairness]);
  if (flags.json) console.log(JSON.stringify({ sameBounds, before: ra.stats, after: rb.stats, rules: rows }, null, 2));
  else {
    if (!sameBounds) console.log('warning: context domains, initial context, payloads, bounds, or fairness differ between the runs; verdicts may not be comparable.');
    console.log(`before: ${ra.stats.states} states; after: ${rb.stats.states} states`);
    for (const r of rows) {
      console.log(`  ${r.outcome.padEnd(24)} ${r.id}`);
      if (r.afterTrace) for (const l of formatTrace({ trace: r.afterTrace })) console.log(l);
    }
  }
  process.exit(rows.some((r) => r.outcome === 'still broken' || r.outcome === 'broken by the change') ? 1 : 0);
}

// --- TLC DOT import ---------------------------------------------------------

function parseTlaValue(raw) {
  const v = raw.trim();
  if (/^-?\d+$/.test(v)) return Number(v);
  if (v === 'TRUE') return true;
  if (v === 'FALSE') return false;
  if (/^"(?:[^"\\]|\\.)*"$/.test(v)) return v.slice(1, -1).replace(/\\(.)/g, '$1');
  return v;
}

function parseStateLabel(label) {
  // TLC labels look like: /\ x = 1\n/\ pc = "a"  (escaped inside the DOT string)
  const text = label.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const vars = {};
  const parts = text.split(/\n?\/\\\s+/).map((s) => s.trim()).filter(Boolean);
  for (const p of parts) {
    const m = /^([A-Za-z_][\w]*)\s*=\s*([\s\S]*)$/.exec(p);
    if (m) vars[m[1]] = parseTlaValue(m[2]);
  }
  return vars;
}

function cmdImportDot(path, flags) {
  if (!flags.state || flags.state === true) die('import-dot needs --state VAR[,VAR...] naming the variables that make up the chart state.');
  if (!flags.out || flags.out === true) die('import-dot needs --out MODEL.json');
  const src = readFileSync(path, 'utf8');
  const nodes = new Map();
  const initial = new Set();
  const edges = [];
  const nodeRe = /^\s*(-?\d+)\s*\[label="((?:[^"\\]|\\.)*)"(.*)\]\s*;?\s*$/;
  const edgeRe = /^\s*(-?\d+)\s*->\s*(-?\d+)\s*(?:\[(.*)\])?\s*;?\s*$/;
  for (const line of src.split('\n')) {
    let m = edgeRe.exec(line);
    if (m) {
      const lab = m[3] && /label="((?:[^"\\]|\\.)*)"/.exec(m[3]);
      edges.push({ from: m[1], to: m[2], action: lab ? lab[1].replace(/\\"/g, '"') : 'step' });
      continue;
    }
    m = nodeRe.exec(line);
    if (m) {
      nodes.set(m[1], parseStateLabel(m[2]));
      if (/style\s*=\s*filled/.test(m[3])) initial.add(m[1]);
    }
  }
  if (!nodes.size) die(`${path} has no TLC states. Produce it with: tlc -dump dot,actionlabels STATES Spec.tla`);
  const vars = String(flags.state).split(',').map((s) => s.trim()).filter(Boolean);
  for (const v of vars) {
    const [head] = v.split('.');
    if (![...nodes.values()].some((n) => head in n)) die(`No TLC state has a variable "${head}". Variables: ${Object.keys(nodes.values().next().value).join(', ')}`);
  }
  let view = { states: {}, steps: {} };
  if (flags.view && flags.view !== true) {
    try { view = Object.assign(view, JSON.parse(readFileSync(flags.view, 'utf8'))); } catch (e) { die(`--view ${flags.view}: ${e.message}`); }
  }
  const get = (vals, path) => path.split('.').reduce((o, k) => (o == null ? undefined : typeof o === 'object' ? o[k] : undefined), vals);
  const keyOf = (v) => {
    const raw = typeof v === 'string' ? v : JSON.stringify(v);
    const s = view.states[raw] ?? raw;
    return String(s).replace(/[.#]+/g, '_').trim() || 'state';
  };
  const id = flags.id && flags.id !== true ? flags.id : basename(path).replace(/\.[^.]+$/, '');
  const evidence = flags.spec && flags.spec !== true ? [{ at: flags.spec, note: 'TLC state graph', confidence: 'observed' }] : [];

  function buildRegion(projection) {
    const states = {};
    const init = new Set();
    const trans = new Map(); // `${from}|${action}` -> Set(to)
    for (const [nid, vals] of nodes) {
      const k = keyOf(projection(vals));
      states[k] = states[k] || { meta: { evidence, tla: { count: 0 } } };
      states[k].meta.tla.count++;
      if (initial.has(nid)) init.add(k);
    }
    for (const e of edges) {
      const a = nodes.get(e.from);
      const b = nodes.get(e.to);
      if (!a || !b) continue;
      const fa = keyOf(projection(a));
      const fb = keyOf(projection(b));
      if (fa === fb) continue; // steps inside one chart state are omitted, as in pstack
      const step = view.steps[e.action] ?? e.action;
      if (step === null) continue; // the view hides this action
      const k = `${fa}|${step}`;
      if (!trans.has(k)) trans.set(k, new Set());
      trans.get(k).add(fb);
    }
    for (const [k, tos] of trans) {
      const [from, action] = k.split('|');
      const list = [...tos];
      const on = (states[from].on = states[from].on || {});
      on[action] = list.length === 1
        ? { target: list[0], meta: { evidence } }
        : list.map((t, i) => ({ target: t, guard: `${action}_case${i + 1}`, description: `One of ${list.length} outcomes of ${action}; decided by variables outside the chart.`, meta: { evidence } }));
    }
    const initList = [...init];
    return { initial: initList[0], states, multiInit: initList.length > 1 ? initList : null };
  }

  let config;
  const notes = [];
  if (flags.regions && vars.length > 1) {
    const regions = {};
    for (const v of vars) {
      const r = buildRegion((vals) => get(vals, v));
      regions[keyOf(v)] = { initial: r.initial, states: r.states };
      if (r.multiInit) notes.push(`Region ${v} has several initial values (${r.multiInit.join(', ')}); the chart starts in ${r.initial}.`);
    }
    config = { id, type: 'parallel', states: regions };
  } else {
    const r = buildRegion((vals) => vars.map((v) => get(vals, v)).map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' · '));
    config = { id, initial: r.initial, states: r.states };
    if (r.multiInit) notes.push(`TLC has several initial states (${r.multiInit.join(', ')}); the chart starts in ${r.initial}.`);
  }

  const machine = {
    id,
    title: flags.title && flags.title !== true ? flags.title : view.title || id,
    kind: 'explicit',
    provenance: 'tla-import',
    summary: `Projected from ${nodes.size} TLC states and ${edges.length} steps onto ${vars.join(', ')}.`,
    notes: notes.concat('Steps that stay inside one chart state are omitted. Branches named *_caseN are decided by variables outside the chart; the checker explores every branch.'),
    config,
  };
  writeFileSync(resolve(flags.out), JSON.stringify(machine, null, 2) + '\n');
  console.log(`Wrote ${flags.out}: ${Object.keys(config.states).length} ${flags.regions ? 'regions' : 'chart states'} from ${nodes.size} TLC states.`);
  for (const n of notes) console.log(`note: ${n}`);
}

// ---------------------------------------------------------------------------

const [cmd, ...rest] = process.argv.slice(2);
const { pos, flags } = parseArgs(rest);
switch (cmd) {
  case 'validate': cmdValidate(loadDoc(pos[0])); break;
  case 'check': cmdCheck(loadDoc(pos[0]), flags); break;
  case 'build': cmdBuild(loadDoc(pos[0]), flags, pos[0]); break;
  case 'compare': cmdCompare(loadDoc(pos[0]), loadDoc(pos[1]), flags); break;
  case 'mermaid': cmdMermaid(loadDoc(pos[0]), flags); break;
  case 'xstate': cmdXState(loadDoc(pos[0]), flags); break;
  case 'import-dot': if (!pos[0] || !existsSync(pos[0])) die(USAGE); cmdImportDot(pos[0], flags); break;
  case undefined: case '-h': case '--help': case 'help': console.log(USAGE); break;
  default: die(`Unknown command "${cmd}".\n\n${USAGE}`);
}
