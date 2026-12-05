/*
 * Statechart engine: model normalization, statechart semantics, and a bounded
 * explicit-state model checker. Runs unchanged in Node (require) and in the
 * browser (inlined into the generated HTML, exposed as globalThis.StatechartEngine).
 *
 * Semantics follow XState v5 / SCXML closely enough for review work:
 * hierarchy, parallel regions, final states and onDone, eventless `always`,
 * delayed `after` (treated as a nondeterministic event), invoked actors'
 * onDone/onError (nondeterministic events), guards and context assignments
 * defined by expressions in the rules block. Unknown guards branch both ways.
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Expressions: a small, safe expression language (no eval).
  // ---------------------------------------------------------------------------

  const TOKEN_RE = /\s*(?:(\d+(?:\.\d+)?)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|([A-Za-z_$][\w$]*)|(===|!==|==|!=|<=|>=|&&|\|\||\?\?|[-+*/%<>!?:.,()[\]]))/y;

  function tokenize(src) {
    const out = [];
    TOKEN_RE.lastIndex = 0;
    let pos = 0;
    while (pos < src.length) {
      if (/^\s*$/.test(src.slice(pos))) break;
      TOKEN_RE.lastIndex = pos;
      const m = TOKEN_RE.exec(src);
      if (!m) throw new Error(`Unexpected character at ${pos} in expression: ${src}`);
      pos = TOKEN_RE.lastIndex;
      if (m[1] !== undefined) out.push({ t: 'num', v: Number(m[1]) });
      else if (m[2] !== undefined) out.push({ t: 'str', v: m[2].slice(1, -1).replace(/\\(.)/g, '$1') });
      else if (m[3] !== undefined) out.push({ t: 'id', v: m[3] });
      else out.push({ t: 'op', v: m[4] });
    }
    return out;
  }

  const BINARY = {
    '??': 1, '||': 2, '&&': 3,
    '==': 4, '!=': 4, '===': 4, '!==': 4,
    '<': 5, '>': 5, '<=': 5, '>=': 5,
    '+': 6, '-': 6, '*': 7, '/': 7, '%': 7,
  };

  function parseExpr(src) {
    const toks = tokenize(String(src));
    let i = 0;
    const peek = () => toks[i];
    const isOp = (v) => toks[i] && toks[i].t === 'op' && toks[i].v === v;
    const expect = (v) => {
      if (!isOp(v)) throw new Error(`Expected '${v}' in expression: ${src}`);
      i++;
    };
    function primary() {
      const tk = toks[i++];
      if (!tk) throw new Error(`Unexpected end of expression: ${src}`);
      if (tk.t === 'num' || tk.t === 'str') return { k: 'lit', v: tk.v };
      if (tk.t === 'id') {
        if (tk.v === 'true') return { k: 'lit', v: true };
        if (tk.v === 'false') return { k: 'lit', v: false };
        if (tk.v === 'null') return { k: 'lit', v: null };
        if (tk.v === 'undefined') return { k: 'lit', v: undefined };
        return { k: 'id', v: tk.v };
      }
      if (tk.v === '(') { const e = ternary(); expect(')'); return e; }
      if (tk.v === '[') {
        const items = [];
        if (!isOp(']')) { do { items.push(ternary()); } while (isOp(',') && ++i); }
        expect(']');
        return { k: 'arr', items };
      }
      throw new Error(`Unexpected '${tk.v}' in expression: ${src}`);
    }
    function postfix() {
      let e = primary();
      for (;;) {
        if (isOp('.')) { i++; const tk = toks[i++]; if (!tk || tk.t !== 'id') throw new Error(`Bad member access in: ${src}`); e = { k: 'mem', o: e, p: { k: 'lit', v: tk.v } }; }
        else if (isOp('[')) { i++; const p = ternary(); expect(']'); e = { k: 'mem', o: e, p }; }
        else if (isOp('(')) {
          i++; const args = [];
          if (!isOp(')')) { do { args.push(ternary()); } while (isOp(',') && ++i); }
          expect(')'); e = { k: 'call', f: e, args };
        } else return e;
      }
    }
    function unary() {
      if (isOp('!')) { i++; return { k: 'not', e: unary() }; }
      if (isOp('-')) { i++; return { k: 'neg', e: unary() }; }
      return postfix();
    }
    function binary(minPrec) {
      let left = unary();
      for (;;) {
        const tk = peek();
        if (!tk || tk.t !== 'op' || !(tk.v in BINARY) || BINARY[tk.v] < minPrec) return left;
        i++;
        const right = binary(BINARY[tk.v] + 1);
        left = { k: 'bin', op: tk.v, l: left, r: right };
      }
    }
    function ternary() {
      const c = binary(1);
      if (isOp('?')) { i++; const a = ternary(); expect(':'); const b = ternary(); return { k: 'cond', c, a, b }; }
      return c;
    }
    const ast = ternary();
    if (i < toks.length) throw new Error(`Unexpected '${toks[i].v}' in expression: ${src}`);
    return ast;
  }

  const SAFE_METHODS = new Set(['includes', 'startsWith', 'endsWith', 'indexOf', 'some', 'every']);

  function evalAst(ast, env) {
    switch (ast.k) {
      case 'lit': return ast.v;
      case 'arr': return ast.items.map((x) => evalAst(x, env));
      case 'id':
        if (ast.v === 'event') return env.event;
        if (ast.v === 'context' || ast.v === 'ctx') return env.ctx;
        if (Object.prototype.hasOwnProperty.call(env.ctx, ast.v)) return env.ctx[ast.v];
        throw new UnknownName(ast.v);
      case 'mem': {
        const o = evalAst(ast.o, env);
        const p = evalAst(ast.p, env);
        if (o == null) return undefined;
        if (p === 'length' && (Array.isArray(o) || typeof o === 'string')) return o.length;
        if (typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, p)) return o[p];
        return undefined;
      }
      case 'call': {
        if (ast.f.k === 'id') {
          const args = ast.args.map((a) => evalAst(a, env));
          if (ast.f.v === 'in') return env.inState(String(args[0]));
          if (ast.f.v === 'min') return Math.min(...args);
          if (ast.f.v === 'max') return Math.max(...args);
          if (ast.f.v === 'len') return args[0] == null ? 0 : args[0].length;
          throw new Error(`Unknown function ${ast.f.v}()`);
        }
        if (ast.f.k === 'mem') {
          const o = evalAst(ast.f.o, env);
          const name = evalAst(ast.f.p, env);
          const args = ast.args.map((a) => evalAst(a, env));
          if ((Array.isArray(o) || typeof o === 'string') && SAFE_METHODS.has(name) && typeof o[name] === 'function' && name !== 'some' && name !== 'every') return o[name](...args);
          if (Array.isArray(o) && name === 'concat') return o.concat(...args);
          if (Array.isArray(o) && name === 'filter' && args.length === 1) return o.filter((x) => x !== args[0]);
        }
        throw new Error('Unsupported call in expression');
      }
      case 'not': return !evalAst(ast.e, env);
      case 'neg': return -evalAst(ast.e, env);
      case 'cond': return evalAst(ast.c, env) ? evalAst(ast.a, env) : evalAst(ast.b, env);
      case 'bin': {
        if (ast.op === '&&') return evalAst(ast.l, env) && evalAst(ast.r, env);
        if (ast.op === '||') return evalAst(ast.l, env) || evalAst(ast.r, env);
        if (ast.op === '??') { const l = evalAst(ast.l, env); return l ?? evalAst(ast.r, env); }
        const l = evalAst(ast.l, env);
        const r = evalAst(ast.r, env);
        switch (ast.op) {
          case '==': case '===': return deepEqual(l, r);
          case '!=': case '!==': return !deepEqual(l, r);
          case '<': return l < r;
          case '>': return l > r;
          case '<=': return l <= r;
          case '>=': return l >= r;
          case '+': return l + r;
          case '-': return l - r;
          case '*': return l * r;
          case '/': return l / r;
          case '%': return l % r;
        }
      }
    }
    throw new Error('Bad expression node');
  }

  function UnknownName(name) { this.name = name; this.message = `Unknown name '${name}'`; }

  const exprCache = new Map();
  function compile(src) {
    let ast = exprCache.get(src);
    if (!ast) { ast = parseExpr(src); exprCache.set(src, ast); }
    return ast;
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  function deepEqual(a, b) {
    if (a === b) return true;
    if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
    return stableStringify(a) === stableStringify(b);
  }

  function stableStringify(v) {
    if (v === undefined) return 'undefined';
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  }

  const toArray = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

  function actionName(a) {
    if (typeof a === 'string') return a;
    if (a && typeof a === 'object') return a.type || a.name || null;
    return null;
  }

  function guardName(g) {
    if (g == null) return null;
    if (typeof g === 'string') return g;
    if (typeof g === 'object') return g.type || g.name || null;
    return null;
  }

  function humanDelay(d) {
    const n = Number(d);
    if (!Number.isFinite(n)) return String(d);
    if (n >= 60000 && n % 60000 === 0) return `${n / 60000}m`;
    if (n >= 1000 && n % 1000 === 0) return `${n / 1000}s`;
    return `${n}ms`;
  }

  // ---------------------------------------------------------------------------
  // Model normalization
  // ---------------------------------------------------------------------------

  /**
   * Normalize one machine entry ({ id, title, config, rules, ... }) into a
   * graph of nodes and transitions the engine and the renderer share.
   */
  function normalize(machine) {
    const config = machine.config || machine;
    const rules = machine.rules || {};
    const diagnostics = [];
    const nodes = new Map();
    const byExplicitId = new Map();
    const order = [];
    const rootId = config.id || machine.id || 'machine';

    function build(key, def, parent) {
      const id = parent ? `${parent.id}.${key}` : rootId;
      const childKeys = def.states ? Object.keys(def.states) : [];
      let type = def.type || (childKeys.length ? 'compound' : 'atomic');
      if (type === 'history') {
        diagnostics.push({ level: 'error', at: id, message: 'History states are not supported; model the remembered child explicitly.' });
        type = 'atomic';
      }
      const node = {
        id, key, type, parent: parent ? parent.id : null, depth: parent ? parent.depth + 1 : 0,
        explicitId: def.id && parent ? def.id : null,
        description: def.description || null,
        meta: def.meta || {},
        tags: toArray(def.tags),
        entry: toArray(def.entry).map(actionName).filter(Boolean),
        exit: toArray(def.exit).map(actionName).filter(Boolean),
        children: [], initial: null, def, transitions: [], docIndex: order.length,
      };
      nodes.set(id, node);
      order.push(node);
      if (node.explicitId) byExplicitId.set(node.explicitId, node);
      for (const ck of childKeys) {
        const child = build(ck, def.states[ck] || {}, node);
        node.children.push(child.id);
      }
      if (node.type === 'compound') {
        const initKey = def.initial;
        if (initKey && def.states && def.states[initKey]) node.initial = `${id}.${initKey}`;
        else if (childKeys.length) {
          node.initial = `${id}.${childKeys[0]}`;
          diagnostics.push({ level: 'warning', at: id, message: `No valid "initial"; using first child "${childKeys[0]}".` });
        }
      }
      return node;
    }
    build(rootId, config, null);

    function resolveTarget(source, target) {
      if (target == null) return null;
      const t = String(target);
      if (t.startsWith('#')) {
        const ref = t.slice(1);
        const [head, ...rest] = ref.split('.');
        let base = byExplicitId.get(head) || (head === rootId ? nodes.get(rootId) : null) || nodes.get(ref);
        if (base && nodes.get(ref) === base) return base.id;
        if (!base) return null;
        const id = [base.id, ...rest].join('.');
        return nodes.has(id) ? id : null;
      }
      if (t.startsWith('.')) {
        const id = source.id + t;
        return nodes.has(id) ? id : null;
      }
      // Sibling (or deeper path relative to the parent). Root-level transitions resolve to children.
      const parentId = source.parent || source.id;
      const id = `${parentId}.${t}`;
      if (nodes.has(id)) return id;
      if (nodes.has(`${source.id}.${t}`)) return `${source.id}.${t}`;
      return null;
    }

    let edgeCounter = 0;
    function addTransitions(node, eventType, defs, kind, extra) {
      toArray(defs).forEach((d, i) => {
        const def = typeof d === 'string' ? { target: d } : d || {};
        const targetsRaw = toArray(def.target);
        const targets = [];
        for (const tr of targetsRaw) {
          const tid = resolveTarget(node, tr);
          if (tid) targets.push(tid);
          else diagnostics.push({ level: 'error', at: node.id, message: `Transition on ${eventType || kind} targets unknown state "${tr}".` });
        }
        const t = {
          id: `${node.id}:${kind === 'on' ? eventType : kind + (extra && extra.suffix ? '.' + extra.suffix : '')}:${i}`,
          source: node.id, event: eventType, kind, targets,
          targetless: targetsRaw.length === 0,
          guard: guardName(def.guard ?? def.cond),
          guardParams: def.guard && typeof def.guard === 'object' ? def.guard.params : undefined,
          actions: toArray(def.actions).map(actionName).filter(Boolean),
          reenter: !!(def.reenter ?? (def.internal === false)),
          description: def.description || null,
          meta: def.meta || {},
          label: extra && extra.label,
          order: edgeCounter++,
        };
        node.transitions.push(t);
      });
    }

    const externalEvents = new Set();
    for (const node of order) {
      const def = node.def;
      if (def.on) {
        const on = Array.isArray(def.on) ? Object.fromEntries(def.on.map((x) => [x.event, x])) : def.on;
        for (const ev of Object.keys(on)) {
          externalEvents.add(ev);
          addTransitions(node, ev, on[ev], 'on');
        }
      }
      if (def.always) addTransitions(node, null, def.always, 'always', { label: 'always' });
      if (def.after) {
        for (const delay of Object.keys(def.after)) {
          addTransitions(node, `after:${delay}@${node.id}`, def.after[delay], 'after', { suffix: delay, label: `after ${humanDelay(delay)}` });
        }
      }
      for (const [idx, inv] of toArray(def.invoke).entries()) {
        const invId = inv.id || `${node.key}.${idx}`;
        const src = typeof inv.src === 'string' ? inv.src : invId;
        if (inv.onDone) addTransitions(node, `done.invoke.${invId}@${node.id}`, inv.onDone, 'invoke.done', { suffix: invId, label: `${src} done` });
        if (inv.onError) addTransitions(node, `error.invoke.${invId}@${node.id}`, inv.onError, 'invoke.error', { suffix: invId, label: `${src} fails` });
        node.invokes = (node.invokes || []).concat({ id: invId, src });
      }
      if (def.onDone && node.type !== 'atomic') addTransitions(node, `done.state.${node.id}`, def.onDone, 'onDone', { label: 'done' });
    }

    // Validate guards/actions against the rules block.
    const guardDefs = rules.guards || {};
    const actionDefs = rules.actions || {};
    const unresolvedGuards = new Set();
    const unmodeledActions = new Set();
    for (const node of order) {
      for (const t of node.transitions) {
        if (t.guard && !(t.guard in guardDefs)) unresolvedGuards.add(t.guard);
        for (const a of t.actions) if (!(a in actionDefs)) unmodeledActions.add(a);
      }
      for (const a of node.entry.concat(node.exit)) if (!(a in actionDefs)) unmodeledActions.add(a);
    }
    for (const [name, src] of Object.entries(guardDefs)) {
      try { compile(String(src)); } catch (e) { diagnostics.push({ level: 'error', at: `guards.${name}`, message: e.message }); }
    }
    for (const [name, assigns] of Object.entries(actionDefs)) {
      for (const [v, src] of Object.entries(assigns || {})) {
        try { compile(String(src)); } catch (e) { diagnostics.push({ level: 'error', at: `actions.${name}.${v}`, message: e.message }); }
      }
    }

    return {
      machine, rules, rootId, nodes, order, diagnostics,
      externalEvents: [...externalEvents],
      unresolvedGuards: [...unresolvedGuards],
      unmodeledActions: [...unmodeledActions],
      transitions: order.flatMap((n) => n.transitions),
    };
  }

  // ---------------------------------------------------------------------------
  // Statechart semantics
  // ---------------------------------------------------------------------------

  function ancestors(model, id) {
    const out = [];
    let n = model.nodes.get(id);
    while (n && n.parent) { out.push(n.parent); n = model.nodes.get(n.parent); }
    return out;
  }

  function isDescendant(model, id, of) {
    if (id === of) return false;
    return ancestors(model, id).includes(of);
  }

  function activeSet(model, leaves) {
    const set = new Set();
    for (const l of leaves) { set.add(l); for (const a of ancestors(model, l)) set.add(a); }
    return set;
  }

  function makeInState(model, active) {
    return (ref) => {
      const r = ref.startsWith('#') ? ref.slice(1) : ref;
      for (const id of active) {
        const n = model.nodes.get(id);
        if (id === r || n.explicitId === r || n.key === r || id.endsWith('.' + r)) return true;
      }
      return false;
    };
  }

  function evalGuard(model, t, ctx, event, active) {
    if (!t.guard) return true;
    const src = (model.rules.guards || {})[t.guard];
    if (src === undefined) return 'unknown';
    try {
      return !!evalAst(compile(String(src)), { ctx, event: Object.assign({}, event.payload || {}, { type: event.type }), inState: makeInState(model, active) });
    } catch (e) {
      if (e instanceof UnknownName) return 'unknown';
      throw e;
    }
  }

  function applyAction(model, name, ctx, event, active, log) {
    const def = (model.rules.actions || {})[name];
    if (!def) { log.push({ action: name, modeled: false }); return ctx; }
    const env = { ctx, event: Object.assign({}, event.payload || {}, { type: event.type }), inState: makeInState(model, active) };
    const next = Object.assign({}, ctx);
    for (const [v, src] of Object.entries(def)) next[v] = evalAst(compile(String(src)), env);
    log.push({ action: name, modeled: true });
    return next;
  }

  function lcca(model, ids) {
    // Least common compound (or parallel/root) proper ancestor of all ids.
    const [first, ...rest] = ids;
    for (const anc of ancestors(model, first)) {
      const n = model.nodes.get(anc);
      if (n.type === 'atomic' || n.type === 'final') continue;
      if (rest.every((r) => isDescendant(model, r, anc))) return anc;
    }
    return model.rootId;
  }

  function transitionDomain(model, t) {
    if (!t.targets.length) return null;
    const src = model.nodes.get(t.source);
    if (!t.reenter && src.type !== 'atomic' && t.targets.every((x) => isDescendant(model, x, t.source))) return t.source;
    if (!t.reenter && t.targets.length === 1 && t.targets[0] === t.source) return 'self';
    return lcca(model, [t.source, ...t.targets]);
  }

  function exitSet(model, t, active) {
    const d = transitionDomain(model, t);
    if (!d || d === 'self') return [];
    return [...active].filter((id) => isDescendant(model, id, d));
  }

  function entrySet(model, t) {
    const d = transitionDomain(model, t);
    if (!d || d === 'self') return [];
    const toEnter = new Set();
    const hasEnteredDesc = (id) => [...toEnter].some((x) => x === id || isDescendant(model, x, id));
    function addDesc(id) {
      toEnter.add(id);
      const n = model.nodes.get(id);
      if (n.type === 'parallel') { for (const c of n.children) if (!hasEnteredDesc(c)) addDesc(c); }
      else if (n.type === 'compound') { if (!n.children.some((c) => hasEnteredDesc(c)) && n.initial) addDesc(n.initial); }
    }
    for (const tg of t.targets) toEnter.add(tg);
    for (const tg of t.targets) addDesc(tg);
    for (const tg of t.targets) {
      for (const anc of ancestors(model, tg)) {
        if (anc === d) break;
        toEnter.add(anc);
        const an = model.nodes.get(anc);
        if (an.type === 'parallel') for (const c of an.children) if (!hasEnteredDesc(c)) addDesc(c);
      }
    }
    return [...toEnter].sort((a, b) => model.nodes.get(a).docIndex - model.nodes.get(b).docIndex);
  }

  function leavesOf(model, active) {
    return [...active].filter((id) => {
      const n = model.nodes.get(id);
      return n.type === 'atomic' || n.type === 'final';
    }).sort((a, b) => model.nodes.get(a).docIndex - model.nodes.get(b).docIndex);
  }

  function handlersFor(node, event) {
    if (event.type === null) return node.transitions.filter((t) => t.kind === 'always');
    return node.transitions.filter((t) => t.event === event.type);
  }

  /**
   * Select transitions for an event in the given configuration. Returns a list
   * of alternatives (unknown guards fork): [{ transitions, assumptions }].
   */
  function selectTransitions(model, leaves, active, ctx, event) {
    let alts = [{ transitions: [], assumptions: [], claimed: new Set() }];
    for (const leaf of leaves) {
      const chain = [leaf, ...ancestors(model, leaf)];
      const next = [];
      for (const alt of alts) {
        // Walk up from the leaf; each candidate either fires, is skipped, or forks.
        let frontier = [{ alt, done: false }];
        for (const nid of chain) {
          const node = model.nodes.get(nid);
          const cands = handlersFor(node, event);
          if (!cands.length) continue;
          const newFrontier = [];
          for (const f of frontier) {
            if (f.done) { newFrontier.push(f); continue; }
            let branches = [{ a: f.alt, picked: false }];
            for (const t of cands) {
              const nb = [];
              for (const b of branches) {
                if (b.picked) { nb.push(b); continue; }
                const prior = t.guard ? b.a.assumptions.find((x) => x.guard === t.guard) : null;
                const g = prior ? prior.value : evalGuard(model, t, ctx, event, active);
                if (g === true) nb.push({ a: pick(b.a, t), picked: true });
                else if (g === 'unknown') {
                  nb.push({ a: pick(withAssumption(b.a, t.guard, true), t), picked: true });
                  nb.push({ a: withAssumption(b.a, t.guard, false), picked: false });
                } else nb.push(b);
              }
              branches = nb;
            }
            for (const b of branches) newFrontier.push({ alt: b.a, done: b.picked });
          }
          frontier = newFrontier;
          if (frontier.every((f) => f.done)) break;
        }
        for (const f of frontier) next.push(f.alt);
      }
      alts = dedupeAlts(next);
    }
    return alts.map((a) => ({ transitions: a.transitions, assumptions: a.assumptions }));

    function pick(alt, t) {
      if (alt.claimed.has(t.id)) return alt;
      // Conflict: drop t if its exit set intersects an already chosen transition's exit set.
      const ex = new Set(exitSet(model, t, active));
      for (const o of alt.transitions) {
        const ox = exitSet(model, o, active);
        if (ox.some((x) => ex.has(x)) || (o.targets.length && t.targets.length && (ex.has(o.source) || ox.includes(t.source)))) return alt;
      }
      const claimed = new Set(alt.claimed); claimed.add(t.id);
      return { transitions: alt.transitions.concat(t), assumptions: alt.assumptions, claimed };
    }
    function withAssumption(alt, guard, value) {
      if (alt.assumptions.some((x) => x.guard === guard)) return alt;
      return { transitions: alt.transitions, assumptions: alt.assumptions.concat({ guard, value }), claimed: alt.claimed };
    }
  }

  function dedupeAlts(alts) {
    const seen = new Set();
    return alts.filter((a) => {
      const k = a.transitions.map((t) => t.id).join(',') + '|' + a.assumptions.map((x) => x.guard + '=' + x.value).join(',');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  /** Execute one set of transitions (a microstep). */
  function microstep(model, leaves, ctx, event, transitions, log) {
    let active = activeSet(model, leaves);
    const exits = new Set();
    for (const t of transitions) for (const x of exitSet(model, t, active)) exits.add(x);
    const exitOrder = [...exits].sort((a, b) => model.nodes.get(b).docIndex - model.nodes.get(a).docIndex || model.nodes.get(b).depth - model.nodes.get(a).depth);
    for (const id of exitOrder) for (const a of model.nodes.get(id).exit) ctx = applyAction(model, a, ctx, event, active, log);
    for (const id of exits) active.delete(id);
    for (const t of transitions) for (const a of t.actions) ctx = applyAction(model, a, ctx, event, active, log);
    const entered = [];
    for (const t of transitions) for (const id of entrySet(model, t)) if (!active.has(id)) { active.add(id); entered.push(id); }
    entered.sort((a, b) => model.nodes.get(a).docIndex - model.nodes.get(b).docIndex);
    const internal = [];
    for (const id of entered) {
      for (const a of model.nodes.get(id).entry) ctx = applyAction(model, a, ctx, event, active, log);
      const n = model.nodes.get(id);
      if (n.type === 'final' && n.parent) {
        const p = model.nodes.get(n.parent);
        internal.push({ type: `done.state.${p.id}` });
        const gp = p.parent ? model.nodes.get(p.parent) : null;
        if (gp && gp.type === 'parallel' && gp.children.every((c) => isInFinal(model, c, active))) internal.push({ type: `done.state.${gp.id}` });
      }
    }
    return { leaves: leavesOf(model, active), ctx, internal };
  }

  function isInFinal(model, id, active) {
    const n = model.nodes.get(id);
    if (n.type === 'compound') return n.children.some((c) => active.has(c) && model.nodes.get(c).type === 'final');
    if (n.type === 'parallel') return n.children.every((c) => isInFinal(model, c, active));
    return n.type === 'final' && active.has(id);
  }

  function isMachineDone(model, leaves) {
    const root = model.nodes.get(model.rootId);
    return leaves.some((l) => model.nodes.get(l).type === 'final' && model.nodes.get(l).parent === root.id);
  }

  /**
   * Run eventless transitions and queued internal events until the
   * configuration is stable. Unknown guards fork, so this yields a list.
   */
  function settle(model, start, maxAlways) {
    const results = [];
    (function go(s, taken, assumptions, log, queue, depth) {
      if (depth > maxAlways) throw new Error(`Eventless transitions did not settle within ${maxAlways} steps (at ${s.leaves.join(', ')}).`);
      const active = activeSet(model, s.leaves);
      const evAlts = selectTransitions(model, s.leaves, active, s.ctx, { type: null });
      if (evAlts.some((a) => a.transitions.length)) {
        for (const a of evAlts) {
          if (!a.transitions.length) { drain(s, taken, assumptions.concat(a.assumptions), log, queue, depth); continue; }
          const l2 = log.slice();
          const n = microstep(model, s.leaves, s.ctx, { type: null }, a.transitions, l2);
          go({ leaves: n.leaves, ctx: n.ctx }, taken.concat(a.transitions.map((t) => t.id)), assumptions.concat(a.assumptions), l2, queue.concat(n.internal), depth + 1);
        }
        return;
      }
      drain(s, taken, assumptions.concat(evAlts.length ? evAlts[0].assumptions : []), log, queue, depth);
    })(start.state, start.taken, start.assumptions, start.log, start.queue, 0);
    return results;

    function drain(s, taken, assumptions, log, queue, depth) {
      if (!queue.length) { results.push({ state: { leaves: s.leaves, ctx: s.ctx }, taken, assumptions, log }); return; }
      const [ev, ...rest] = queue;
      const active = activeSet(model, s.leaves);
      const alts = selectTransitions(model, s.leaves, active, s.ctx, ev).filter((a) => a.transitions.length);
      if (!alts.length) { drain(s, taken, assumptions, log, rest, depth); return; }
      for (const a of alts) {
        const l2 = log.slice();
        const n = microstep(model, s.leaves, s.ctx, ev, a.transitions, l2);
        settleInto(n, a, l2, rest);
      }
      function settleInto(n, a, l2, restQ) {
        for (const r of settle(model, { state: { leaves: n.leaves, ctx: n.ctx }, taken: taken.concat(a.transitions.map((t) => t.id)), assumptions: assumptions.concat(a.assumptions), log: l2, queue: restQ.concat(n.internal) }, maxAlways - depth)) results.push(r);
      }
    }
  }

  function maxAlwaysOf(model, opts) {
    return (opts && opts.maxAlwaysSteps) || (model.rules.bounds || {}).maxAlwaysSteps || 50;
  }

  /**
   * Full macrostep for an external event. Returns outcomes:
   * [{ state: { leaves, ctx }, taken: [transitionIds], assumptions, log }]
   */
  function step(model, state, event, opts) {
    const results = [];
    const active0 = activeSet(model, state.leaves);
    for (const alt of selectTransitions(model, state.leaves, active0, state.ctx, event)) {
      if (!alt.transitions.length) continue;
      const log = [];
      const n = microstep(model, state.leaves, state.ctx, event, alt.transitions, log);
      for (const r of settle(model, { state: { leaves: n.leaves, ctx: n.ctx }, taken: alt.transitions.map((t) => t.id), assumptions: alt.assumptions.slice(), log, queue: n.internal }, maxAlwaysOf(model, opts))) results.push(r);
    }
    return results;
  }

  function initialContexts(model) {
    const base = Object.assign({}, (model.machine.config || model.machine).context || {});
    const init = model.rules.init;
    if (!init) return [base];
    return toArray(init).map((c) => Object.assign({}, base, c));
  }

  /** Initial states (after entering defaults and settling eventless transitions). */
  function initialStates(model, opts) {
    const out = [];
    for (const ctx0 of initialContexts(model)) {
      const toEnter = [];
      (function addDesc(id) {
        toEnter.push(id);
        const n = model.nodes.get(id);
        if (n.type === 'parallel') n.children.forEach(addDesc);
        else if (n.type === 'compound' && n.initial) addDesc(n.initial);
      })(model.rootId);
      toEnter.sort((a, b) => model.nodes.get(a).docIndex - model.nodes.get(b).docIndex);
      const log = [];
      const active = new Set();
      const queue = [];
      let ctx = ctx0;
      for (const id of toEnter) {
        active.add(id);
        const n = model.nodes.get(id);
        for (const a of n.entry) ctx = applyAction(model, a, ctx, { type: 'xstate.init' }, active, log);
        if (n.type === 'final' && n.parent) queue.push({ type: `done.state.${n.parent}` });
      }
      for (const r of settle(model, { state: { leaves: leavesOf(model, active), ctx }, taken: [], assumptions: [], log, queue }, maxAlwaysOf(model, opts))) out.push(r);
    }
    return out;
  }

  /** Events that could occur in this configuration (with payload variants). */
  function candidateEvents(model, state) {
    const active = activeSet(model, state.leaves);
    const evs = [];
    const payloadsFor = (type) => {
      const spec = (model.rules.events || {})[type];
      return spec && spec.payloads && spec.payloads.length ? spec.payloads : [{}];
    };
    for (const type of model.externalEvents) for (const p of payloadsFor(type)) evs.push({ type, payload: p, label: type });
    for (const id of active) {
      for (const t of model.nodes.get(id).transitions) {
        if ((t.kind === 'after' || t.kind === 'invoke.done' || t.kind === 'invoke.error') && !evs.some((e) => e.type === t.event)) {
          evs.push({ type: t.event, payload: {}, label: t.label });
        }
      }
    }
    return evs;
  }

  function stateKey(state) {
    return state.leaves.join('|') + '#' + stableStringify(state.ctx);
  }

  function eventLabel(ev) {
    if (!ev) return '';
    const p = ev.payload && Object.keys(ev.payload).length ? ' ' + stableStringify(ev.payload) : '';
    return (ev.label || ev.type) + p;
  }

  // ---------------------------------------------------------------------------
  // Model checking
  // ---------------------------------------------------------------------------

  function evalCond(model, src, state) {
    const env = { ctx: state.ctx, event: {}, inState: makeInState(model, activeSet(model, state.leaves)) };
    return !!evalAst(compile(String(src)), env);
  }

  function explore(model, opts) {
    const bounds = Object.assign({ maxStates: 50000, timeoutMs: 0 }, model.rules.bounds || {}, opts || {});
    const t0 = Date.now();
    const states = [];
    const index = new Map();
    const edges = []; // per state: [{ to, event, taken, assumptions, stutter }]
    const parents = [];
    const initial = [];
    const errors = [];
    let truncated = false;

    function add(state, parent) {
      const k = stateKey(state);
      if (index.has(k)) return index.get(k);
      if (states.length >= bounds.maxStates) { truncated = true; return -1; }
      const i = states.length;
      states.push(state); index.set(k, i); edges.push(null); parents.push(parent);
      return i;
    }

    let inits;
    try { inits = initialStates(model); } catch (e) { errors.push(e.message); inits = []; }
    for (const r of inits) {
      const i = add(r.state, null);
      if (i >= 0 && !initial.includes(i)) initial.push(i);
    }
    const queue = initial.slice();
    let qi = 0;
    while (qi < queue.length) {
      if (bounds.timeoutMs && Date.now() - t0 > bounds.timeoutMs) { truncated = true; break; }
      const si = queue[qi++];
      const s = states[si];
      const out = [];
      if (!isMachineDone(model, s.leaves)) {
        for (const ev of candidateEvents(model, s)) {
          let results;
          try { results = step(model, s, ev); } catch (e) { errors.push(e.message); continue; }
          for (const r of results) {
            const k = stateKey(r.state);
            const stutter = k === stateKey(s);
            let to;
            if (index.has(k)) to = index.get(k);
            else {
              to = add(r.state, { from: si, event: ev, taken: r.taken, assumptions: r.assumptions });
              if (to < 0) continue;
              queue.push(to);
            }
            out.push({ to, event: ev, taken: r.taken, assumptions: r.assumptions, stutter });
          }
        }
      }
      edges[si] = out;
    }
    return { states, edges, parents, initial, truncated: truncated || qi < queue.length, errors, ms: Date.now() - t0, bounds };
  }

  function pathTo(ex, target) {
    const steps = [];
    let cur = target;
    while (ex.parents[cur]) {
      const p = ex.parents[cur];
      steps.unshift({ event: p.event, taken: p.taken, assumptions: p.assumptions, to: cur });
      cur = p.from;
    }
    return { start: cur, steps };
  }

  function bfsWithin(ex, starts, allowed, goal) {
    // Shortest path from any start to a goal state, moving only through `allowed`.
    const prev = new Map();
    const q = [];
    for (const s of starts) { prev.set(s, null); q.push(s); }
    for (let i = 0; i < q.length; i++) {
      const cur = q[i];
      if (goal(cur) && (i >= starts.length || goal.allowStart)) return unwind(cur);
      for (const e of ex.edges[cur] || []) {
        if (e.stutter || !allowed(e.to) || prev.has(e.to)) {
          if (goal(e.to) && e.to === q[0] && goal.cycle) return unwindCycle(cur, e);
          continue;
        }
        prev.set(e.to, { from: cur, e });
        q.push(e.to);
      }
    }
    return null;
    function unwind(n) {
      const steps = [];
      let cur = n;
      while (prev.get(cur)) { const p = prev.get(cur); steps.unshift({ event: p.e.event, taken: p.e.taken, assumptions: p.e.assumptions, to: cur }); cur = p.from; }
      return { start: cur, steps };
    }
    function unwindCycle(last, e) {
      const r = unwind(last);
      r.steps.push({ event: e.event, taken: e.taken, assumptions: e.assumptions, to: e.to });
      return r;
    }
  }

  function enabledEvents(ex, si) {
    const set = new Set();
    for (const e of ex.edges[si] || []) if (!e.stutter) set.add(e.event.type);
    return set;
  }

  function fairEvents(model) {
    const f = model.rules.fairness;
    if (f === 'none') return () => false;
    if (f && typeof f === 'object' && Array.isArray(f.weak)) { const s = new Set(f.weak); return (t) => s.has(t) || s.has(String(t).split('@')[0]); }
    return () => true;
  }

  /**
   * Find a fair infinite (or stuck) run starting at `starts` that moves only
   * through `allowed` states and either gets stuck in a state where `badStuck`
   * holds or loops forever through a fair cycle containing a `badCycle` state.
   * Weak fairness: an event enabled in every state of a cycle must be taken
   * somewhere inside it. Returns { kind, path, cycleFrom } or null.
   */
  function findFairRun(model, ex, starts, allowed, badStuck, badCycle) {
    const isFair = fairEvents(model);
    const region = new Set();
    const q = starts.filter(allowed);
    q.forEach((s) => region.add(s));
    for (let i = 0; i < q.length; i++) for (const e of ex.edges[q[i]] || []) if (!e.stutter && allowed(e.to) && !region.has(e.to)) { region.add(e.to); q.push(e.to); }
    if (!region.size) return null;
    const regionStarts = starts.filter(allowed);
    const expanded = (i) => ex.edges[i] !== null;
    const inRegion = (i) => region.has(i);

    const stuckGoal = (i) => region.has(i) && expanded(i) && badStuck(i) && ![...enabledEvents(ex, i)].some(isFair);
    stuckGoal.allowStart = true;
    const stuck = bfsWithin(ex, regionStarts, inRegion, stuckGoal);
    let best = stuck ? { kind: 'stuck', path: stuck, cycleFrom: null } : null;

    const sccs = tarjan([...region], (i) => (ex.edges[i] || []).filter((e) => !e.stutter && region.has(e.to)).map((e) => e.to));
    for (const comp of sccs) {
      if (comp.length < 2 || comp.some((i) => !expanded(i)) || !comp.some(badCycle)) continue;
      const set = new Set(comp);
      let fair = true;
      const fairTypes = new Set();
      for (const i of comp) for (const t of enabledEvents(ex, i)) if (isFair(t)) fairTypes.add(t);
      for (const t of fairTypes) {
        if (!comp.every((i) => enabledEvents(ex, i).has(t))) continue;
        if (!comp.some((i) => (ex.edges[i] || []).some((e) => !e.stutter && e.event.type === t && set.has(e.to)))) { fair = false; break; }
      }
      if (!fair) continue;
      const entryGoal = (i) => set.has(i) && badCycle(i);
      entryGoal.allowStart = true;
      const prefix = bfsWithin(ex, regionStarts, inRegion, entryGoal);
      if (!prefix) continue;
      const entry = prefix.steps.length ? prefix.steps[prefix.steps.length - 1].to : prefix.start;
      const cycGoal = (i) => i === entry;
      cycGoal.cycle = true;
      const cycle = bfsWithin(ex, [entry], (i) => set.has(i), cycGoal);
      if (!cycle) continue;
      const path = { start: prefix.start, steps: prefix.steps.concat(cycle.steps) };
      if (!best || path.steps.length < best.path.steps.length) best = { kind: 'cycle', path, cycleFrom: prefix.steps.length };
    }
    return best;
  }

  function tarjan(nodes, succ) {
    let idx = 0;
    const index = new Map(), low = new Map(), on = new Set(), stack = [], out = [];
    for (const v of nodes) {
      if (index.has(v)) continue;
      const work = [[v, 0, succ(v)]];
      index.set(v, idx); low.set(v, idx); idx++; stack.push(v); on.add(v);
      while (work.length) {
        const frame = work[work.length - 1];
        const [n, i, ss] = frame;
        if (i < ss.length) {
          frame[1]++;
          const w = ss[i];
          if (!index.has(w)) { index.set(w, idx); low.set(w, idx); idx++; stack.push(w); on.add(w); work.push([w, 0, succ(w)]); }
          else if (on.has(w)) low.set(n, Math.min(low.get(n), index.get(w)));
        } else {
          work.pop();
          if (work.length) { const p = work[work.length - 1][0]; low.set(p, Math.min(low.get(p), low.get(n))); }
          if (low.get(n) === index.get(n)) {
            const comp = [];
            let w;
            do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== n);
            out.push(comp);
          }
        }
      }
    }
    return out;
  }

  function concatPaths(prefix, suffix) {
    return { start: prefix.start, steps: prefix.steps.concat(suffix.steps) };
  }

  function check(machineOrModel, opts) {
    const model = machineOrModel.nodes ? machineOrModel : normalize(machineOrModel);
    const ex = explore(model, opts);
    const rules = toArray(model.rules.rules);
    const results = [];
    const all = ex.states.map((_, i) => i);
    const expanded = (i) => ex.edges[i] !== null;

    for (const rule of rules) {
      const r = { id: rule.id, kind: rule.kind, description: rule.description || null, verdict: 'not-checked', path: null, note: null };
      try {
        const cond = (src) => (i) => evalCond(model, src, ex.states[i]);
        switch (rule.kind) {
          case 'never':
          case 'always': {
            const bad = rule.kind === 'never' ? cond(rule.when) : ((c) => (i) => !c(i))(cond(rule.then || rule.when));
            const hit = all.find(bad);
            if (hit !== undefined) { r.verdict = 'broken'; r.path = pathTo(ex, hit); }
            else r.verdict = ex.truncated ? 'not-checked' : 'holds';
            if (ex.truncated && r.verdict === 'not-checked') r.note = 'Exploration hit its bound before finding a violation.';
            break;
          }
          case 'initially': {
            const c = cond(rule.then || rule.when);
            const bad = ex.initial.find((i) => !c(i));
            if (bad !== undefined) { r.verdict = 'broken'; r.path = { start: bad, steps: [] }; } else r.verdict = 'holds';
            break;
          }
          case 'reachable': {
            const c = cond(rule.when || rule.then);
            const hit = all.find(c);
            if (hit !== undefined) { r.verdict = 'holds'; r.path = pathTo(ex, hit); r.witness = true; }
            else { r.verdict = ex.truncated ? 'not-checked' : 'broken'; r.note = 'No reachable state satisfies the condition.'; }
            break;
          }
          case 'no-dead-ends': {
            const allowFinal = rule.allowFinal !== false;
            const hit = all.find((i) => expanded(i) && !(ex.edges[i] || []).some((e) => !e.stutter) && !(allowFinal && isMachineDone(model, ex.states[i].leaves)) && (!rule.when || cond(rule.when)(i)));
            if (hit !== undefined) { r.verdict = 'broken'; r.path = pathTo(ex, hit); r.note = 'No event moves the machine out of this state.'; }
            else r.verdict = ex.truncated ? 'not-checked' : 'holds';
            break;
          }
          case 'eventually': {
            const c = cond(rule.then || rule.when);
            const run = findFairRun(model, ex, ex.initial, (i) => !c(i), () => true, () => true);
            if (run) { r.verdict = 'broken'; r.path = run.path; r.cycleFrom = run.cycleFrom; r.note = run.kind === 'cycle' ? 'This loop can repeat forever without satisfying the condition.' : 'The run stops here without satisfying the condition.'; }
            else r.verdict = ex.truncated ? 'not-checked' : 'holds';
            break;
          }
          case 'eventually-always': {
            const c = cond(rule.then || rule.when);
            const run = findFairRun(model, ex, ex.initial, () => true, (i) => !c(i), (i) => !c(i));
            if (run) { r.verdict = 'broken'; r.path = run.path; r.cycleFrom = run.cycleFrom; r.note = run.kind === 'cycle' ? 'This loop keeps returning to a state where the condition is false.' : 'The run stops in a state where the condition is false.'; }
            else r.verdict = ex.truncated ? 'not-checked' : 'holds';
            break;
          }
          case 'leads-to': {
            const p = cond(rule.when);
            const q = cond(rule.then);
            const starts = all.filter((i) => p(i) && !q(i));
            const run = starts.length ? findFairRun(model, ex, starts, (i) => !q(i), () => true, () => true) : null;
            if (run) {
              const pre = pathTo(ex, run.path.start);
              r.verdict = 'broken';
              r.path = concatPaths(pre, run.path);
              r.cycleFrom = run.cycleFrom == null ? null : pre.steps.length + run.cycleFrom;
              r.triggerAt = pre.steps.length;
              r.note = run.kind === 'cycle' ? 'After the trigger, this loop can repeat forever without the response.' : 'After the trigger, the run stops without the response.';
            } else r.verdict = ex.truncated ? 'not-checked' : 'holds';
            break;
          }
          default:
            r.note = `Unknown rule kind "${rule.kind}".`;
        }
      } catch (e) {
        r.verdict = 'not-checked';
        r.note = e.message;
      }
      if (r.path) r.trace = describePath(model, ex, r.path);
      if (r.path && r.verdict === 'broken') {
        const assumed = new Map();
        for (const st of r.path.steps) for (const a of st.assumptions) assumed.set(a.guard, a.value);
        if (assumed.size) r.assumes = [...assumed].map(([guard, value]) => ({ guard, value }));
      }
      results.push(r);
    }

    return {
      machine: model.machine.id || model.rootId,
      stats: { states: ex.states.length, transitions: ex.edges.reduce((n, es) => n + (es ? es.filter((e) => !e.stutter).length : 0), 0), truncated: ex.truncated, ms: ex.ms, maxStates: ex.bounds.maxStates },
      rules: results,
      unresolvedGuards: model.unresolvedGuards,
      unmodeledActions: model.unmodeledActions,
      diagnostics: model.diagnostics.concat(ex.errors.map((m) => ({ level: 'error', message: m }))),
    };
  }

  function describeState(model, state) {
    return { leaves: state.leaves.slice(), ctx: state.ctx, label: state.leaves.map((l) => l.split('.').slice(1).join('.') || l).join(' + ') };
  }

  function describePath(model, ex, path) {
    return {
      start: describeState(model, ex.states[path.start]),
      steps: path.steps.map((s) => ({
        event: { type: s.event.type, payload: s.event.payload, label: eventLabel(s.event) },
        taken: s.taken,
        assumptions: s.assumptions,
        state: describeState(model, ex.states[s.to]),
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // Exports
  // ---------------------------------------------------------------------------

  function toMermaid(machineOrModel) {
    const model = machineOrModel.nodes ? machineOrModel : normalize(machineOrModel);
    const lines = ['stateDiagram-v2'];
    const sid = (id) => id.replace(/[^\w]/g, '_');
    const title = model.machine.title;
    if (title) lines.splice(0, 0, '---', `title: ${title}`, '---');
    function emit(node, indent) {
      const pad = '  '.repeat(indent);
      if (node.initial) lines.push(`${pad}[*] --> ${sid(node.initial)}`);
      node.children.forEach((cid, i) => {
        const c = model.nodes.get(cid);
        if (node.type === 'parallel' && i > 0) lines.push(`${pad}--`);
        if (c.children.length) {
          lines.push(`${pad}state "${c.key}" as ${sid(c.id)} {`);
          emit(c, indent + 1);
          lines.push(`${pad}}`);
        } else {
          lines.push(`${pad}state "${c.key}" as ${sid(c.id)}`);
          if (c.type === 'final') lines.push(`${pad}${sid(c.id)} --> [*]`);
        }
      });
    }
    emit(model.nodes.get(model.rootId), 1);
    for (const t of model.transitions) {
      for (const tg of t.targets) {
        const label = transitionLabel(t).replace(/:/g, '\\:');
        lines.push(`  ${sid(t.source)} --> ${sid(tg)} : ${label}`);
      }
    }
    return lines.join('\n') + '\n';
  }

  function transitionLabel(t) {
    let s = t.label || t.event || '';
    if (t.guard) s += ` [${t.guard}]`;
    if (t.actions.length) s += ` / ${t.actions.join(', ')}`;
    return s;
  }

  function validate(machine) {
    const model = normalize(machine);
    const issues = model.diagnostics.slice();
    const uncited = [];
    for (const n of model.order) {
      if (n.id === model.rootId) continue;
      if (!(n.meta.evidence && n.meta.evidence.length)) uncited.push({ kind: 'state', id: n.id });
    }
    for (const t of model.transitions) if (!(t.meta.evidence && t.meta.evidence.length)) uncited.push({ kind: 'transition', id: t.id });
    const rules = toArray(model.rules.rules);
    for (const r of rules) {
      for (const k of ['when', 'then']) {
        if (r[k] == null) continue;
        try { compile(String(r[k])); } catch (e) { issues.push({ level: 'error', at: `rules.${r.id}.${k}`, message: e.message }); }
      }
    }
    if (model.unresolvedGuards.length) issues.push({ level: 'warning', message: `Guards without an expression branch both ways: ${model.unresolvedGuards.join(', ')}.` });
    return { issues, uncited, unresolvedGuards: model.unresolvedGuards, unmodeledActions: model.unmodeledActions, counts: { states: model.order.length - 1, transitions: model.transitions.length } };
  }

  /** Accept either a single machine or a bundle { title, machines: [...] }. */
  function machinesOf(doc) {
    if (doc && Array.isArray(doc.machines)) return doc.machines;
    return [doc];
  }

  const api = {
    parseExpr, normalize, initialStates, candidateEvents, step, check, explore, validate, toMermaid,
    transitionLabel, activeSet, stateKey, eventLabel, machinesOf, humanDelay, stableStringify, isMachineDone,
  };

  root.StatechartEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
