/* Statechart studio — renders, simulates, and checks the machines embedded in
   this file. Everything runs locally; nothing is fetched. */
(function () {
  'use strict';

  const E = window.StatechartEngine;
  const DATA = JSON.parse(document.getElementById('model-data').textContent);
  const elk = new window.ELK();
  const $ = (id) => document.getElementById(id);
  const SVGNS = 'http://www.w3.org/2000/svg';

  const PROVENANCE = {
    'estimated-from-source': { label: 'Estimated from source', cls: 'estimated' },
    extracted: { label: 'Extracted from code', cls: '' },
    'tla-import': { label: 'Projected from TLC', cls: '' },
    described: { label: 'From a description', cls: 'estimated' },
  };
  const KIND_LABEL = {
    never: 'Never', always: 'Always', initially: 'Initially', reachable: 'Can reach',
    eventually: 'Eventually', 'eventually-always': 'Settles into', 'leads-to': 'Leads to', 'no-dead-ends': 'No dead ends',
  };
  const RISK_ORDER = { high: 0, medium: 1, low: 2 };

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------

  const machines = DATA.machines.map((m, i) => ({ raw: m, id: m.id || (m.config && m.config.id) || `machine-${i + 1}`, i }));
  const S = {
    current: null, // { entry, model }
    dir: 'auto',
    dirUsed: 'RIGHT',
    geo: null,
    view: { x: 0, y: 0, k: 1 },
    sim: null, // { trail: [{ state, event, taken, assumptions, ignored }], at, mode, caption, ruleId, cycleFrom, triggerAt }
    selection: null, // { kind: 'node'|'edge', id }
    tab: 'simulate',
    checks: new Map(),
    layoutToken: 0,
    tints: new Map(),
  };

  // ---------------------------------------------------------------------------
  // Theme
  // ---------------------------------------------------------------------------

  const THEME_KEY = 'statechart-theme';
  function initTheme() {
    let t = null;
    try { t = localStorage.getItem(THEME_KEY); } catch (_) { /* file:// may block storage */ }
    if (!t) t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
  }
  $('theme').addEventListener('click', () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem(THEME_KEY, t); } catch (_) { /* ignore */ }
  });
  initTheme();

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }
  function s(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.setAttribute('class', v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const shortId = (model, id) => (id === model.rootId ? id : id.slice(model.rootId.length + 1));
  const stateName = (model, id) => model.nodes.get(id).key;
  function fmt(v) {
    if (v === undefined) return 'undefined';
    if (typeof v === 'string') return JSON.stringify(v);
    return E.stableStringify(v);
  }
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), 1800);
  }
  const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Text measurement for layout.
  const measureCtx = document.createElement('canvas').getContext('2d');
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  function textWidth(text, font) {
    measureCtx.font = font;
    return Math.ceil(measureCtx.measureText(text).width);
  }
  const FONT_NAME = () => `600 14px ${cssVar('--font-ui')}`;
  const FONT_ROW = () => `400 11px ${cssVar('--font-ui')}`;
  const FONT_CODE = () => `400 11px ${cssVar('--font-code')}`;
  const FONT_CHIP = () => `600 12px ${cssVar('--font-ui')}`;
  const FONT_CHIP_SUB = () => `400 11px ${cssVar('--font-ui')}`;
  // Group hues (pstack-style): every top-level compound or parallel region gets
  // one, and its states are tinted with it. Kept clear of the lamp amber and
  // signal red, which mean "current" and "breaks a rule".
  const GROUP_HUES = ['#5b7fd1', '#3e9a94', '#8a6fc4', '#7d9a45', '#a0629b', '#4b8fb0'];

  // Evidence locations: "path:line" or "path:line-line".
  function parseAt(at) {
    const m = /^(.*?):(\d+)(?:-(\d+))?$/.exec(String(at || ''));
    if (!m) return { path: String(at || ''), line: null, end: null };
    return { path: m[1], line: Number(m[2]), end: m[3] ? Number(m[3]) : null };
  }
  function editorHref(at) {
    if (!DATA.editorUrl) return null;
    const p = parseAt(at);
    if (!p.path) return null;
    const abs = p.path.startsWith('/') ? p.path : `${DATA.sourceRoot.replace(/\/$/, '')}/${p.path}`;
    return DATA.editorUrl.replace('{abs}', encodeURI(abs)).replace('{line}', p.line || 1);
  }
  function whereLink(at) {
    const href = editorHref(at);
    return href ? h('a', { class: 'where', href, title: 'Open in editor' }, at) : h('span', { class: 'where' }, at);
  }
  const evidenceOf = (obj) => (obj && obj.meta && Array.isArray(obj.meta.evidence) ? obj.meta.evidence : []);

  // ---------------------------------------------------------------------------
  // Machine list (rail)
  // ---------------------------------------------------------------------------

  function riskScore(m) {
    const r = m.raw.risk || {};
    const sc = r.scores || {};
    return (sc.phases || 0) + (sc.reach || 0) + (sc.async || 0) + (sc.consequence || 0);
  }
  const ranked = machines.slice().sort((a, b) => {
    const ra = RISK_ORDER[(a.raw.risk || {}).level] ?? 3;
    const rb = RISK_ORDER[(b.raw.risk || {}).level] ?? 3;
    if (ra !== rb) return ra - rb;
    const sa = riskScore(a), sb = riskScore(b);
    if (sa !== sb) return sb - sa;
    return a.i - b.i;
  });

  function renderRail() {
    $('bundle-title').textContent = DATA.title || 'State machines';
    $('bundle-scope').textContent = DATA.scope || DATA.summary || '';
    if (machines.length < 2) document.getElementById('app').classList.add('single');
    drawList('');
    $('search').addEventListener('input', (e) => drawList(e.target.value));
    $('rail-toggle').addEventListener('click', () => {
      const open = $('rail').classList.toggle('open');
      $('rail-toggle').setAttribute('aria-expanded', String(open));
    });
  }

  function drawList(q) {
    const list = $('machine-list');
    list.textContent = '';
    const needle = q.trim().toLowerCase();
    const showRank = ranked.some((m) => m.raw.risk);
    let shown = 0;
    ranked.forEach((m, idx) => {
      const r = m.raw;
      const hay = [m.id, r.title, r.summary, ...(r.source && r.source.files ? r.source.files : [])].join(' ').toLowerCase();
      if (needle && !hay.includes(needle)) return;
      shown++;
      const level = (r.risk && r.risk.level) || '';
      const sub = [r.kind === 'implicit' ? 'Implicit' : r.kind === 'explicit' ? 'Explicit' : null, r.source && r.source.files && r.source.files[0]].filter(Boolean).join(' in ');
      list.append(h('li', null, h('button', {
        type: 'button',
        'aria-current': S.current && S.current.entry === m ? 'true' : 'false',
        onclick: () => { openMachine(m); $('rail').classList.remove('open'); },
        title: r.risk && r.risk.conflict ? r.risk.conflict : null,
      },
      h('span', { class: `lamp ${level}`, title: level ? `${level} risk` : 'not ranked' }),
      h('span', { class: 'm-title' }, r.title || m.id),
      showRank ? h('span', { class: 'm-rank' }, `#${idx + 1}`) : h('span'),
      sub ? h('span', { class: 'm-sub' }, sub) : null)));
    });
    if (!shown) list.append(h('li', { class: 'empty' }, 'No machine matches that filter.'));
  }

  // ---------------------------------------------------------------------------
  // Layout (ELK)
  // ---------------------------------------------------------------------------

  function nodeRows(model, n) {
    const rows = [];
    if (n.entry.length) rows.push({ text: `entry / ${n.entry.join(', ')}` });
    if (n.exit.length) rows.push({ text: `exit / ${n.exit.join(', ')}` });
    for (const inv of n.invokes || []) rows.push({ text: `invoke ${inv.src}` });
    for (const t of n.transitions) {
      if (!t.targetless || t.kind === 'always' && !t.actions.length) continue;
      if (n.children.length) continue; // compound targetless rows render in the header line
      rows.push({ text: E.transitionLabel(t), tid: t.id });
    }
    return rows;
  }

  function groupTints(model) {
    const tint = new Map();
    let i = 0;
    const next = () => GROUP_HUES[i++ % GROUP_HUES.length];
    const paintAll = (id, hue) => { tint.set(id, hue); for (const c of model.nodes.get(id).children) paintAll(c, hue); };
    const visit = (id) => {
      const n = model.nodes.get(id);
      if (!n.children.length) return;
      if (n.type === 'parallel') { for (const c of n.children) if (model.nodes.get(c).children.length) paintAll(c, next()); }
      else paintAll(id, next());
    };
    const root = model.nodes.get(model.rootId);
    if (root.type === 'parallel') visit(model.rootId);
    else for (const c of root.children) visit(c);
    return tint;
  }

  function buildGraph(model, dir) {
    const nameFont = FONT_NAME(), rowFont = FONT_ROW(), codeFont = FONT_CODE();
    const root = {
      id: '__root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': dir,
        'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
        'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
        // Event chips sit on their arrow, as in Stately's editor, instead of
        // floating beside it.
        'elk.edgeLabels.inline': 'true',
        'elk.edgeLabels.placement': 'CENTER',
        'elk.layered.spacing.nodeNodeBetweenLayers': '40',
        'elk.layered.spacing.edgeNodeBetweenLayers': '16',
        'elk.layered.spacing.edgeEdgeBetweenLayers': '12',
        'elk.spacing.nodeNode': '28',
        'elk.spacing.edgeNode': '16',
        'elk.spacing.edgeEdge': '14',
        'elk.spacing.edgeLabel': '2',
        'elk.layered.mergeEdges': 'false',
        'elk.padding': '[top=24,left=24,bottom=24,right=24]',
      },
      children: [],
      edges: [],
    };
    const meta = new Map();

    function place(n, parentElk) {
      const isGroup = n.children.length > 0;
      if (!isGroup) {
        const rows = nodeRows(model, n);
        const tagline = n.tags.length ? n.tags.map((t) => `#${t}`).join(' ') : '';
        const w = Math.max(116, textWidth(n.key, nameFont) + 36, ...rows.map((r) => textWidth(r.text, rowFont) + 28), tagline ? textWidth(tagline, rowFont) + 28 : 0);
        const hgt = 42 + (tagline ? 14 : 0) + (rows.length ? rows.length * 17 + 10 : 0);
        parentElk.children.push({ id: n.id, width: Math.min(w, 340), height: hgt });
        meta.set(n.id, { n, rows, tagline });
        return;
      }
      const header = n.type === 'parallel' ? 44 : 42;
      const headerW = textWidth(n.key, nameFont) + 80;
      const el = {
        id: n.id,
        layoutOptions: {
          'elk.padding': `[top=${header},left=20,bottom=20,right=20]`,
          'elk.nodeSize.constraints': 'MINIMUM_SIZE',
          'elk.nodeSize.minimum': `(${headerW},60)`,
        },
        children: [],
      };
      parentElk.children.push(el);
      meta.set(n.id, { n });
      if (n.type === 'compound' && n.initial) addInit(n, el);
      for (const c of n.children) place(model.nodes.get(c), el);
    }
    function addInit(n, el) {
      const pid = `init::${n.id}`;
      el.children.push({ id: pid, width: 12, height: 12 });
      root.edges.push({ id: `init-edge::${n.id}`, sources: [pid], targets: [n.initial] });
    }

    const rootNode = model.nodes.get(model.rootId);
    meta.set(model.rootId, { n: rootNode, isRoot: true });
    if (rootNode.type === 'compound' && rootNode.initial) addInit(rootNode, root);
    for (const c of rootNode.children) place(model.nodes.get(c), root);
    if (!rootNode.children.length) {
      root.children.push({ id: rootNode.id, width: 120, height: 36 });
      meta.set(rootNode.id, { n: rootNode, rows: [], tagline: '' });
    }

    const edgeMeta = new Map();
    for (const t of model.transitions) {
      if (t.targetless) continue;
      t.targets.forEach((tg, k) => {
        const id = `${t.id}::${k}`;
        const ev = t.label || t.event || '';
        const guard = t.guard ? `[${t.guard}]` : '';
        const act = t.actions.length ? `/ ${t.actions.join(', ')}` : '';
        const sub = [guard, act].filter(Boolean).join(' ');
        const line1 = guard ? `${ev} ${guard}` : ev;
        const w = Math.max(textWidth(ev, FONT_CHIP()), sub ? textWidth(sub, FONT_CHIP_SUB()) : 0) + 24;
        const hgt = sub ? 38 : 24;
        const src = t.source === model.rootId ? null : t.source;
        if (!src) {
          // A root-level transition (from any state): draw from the frame's initial marker area as a free label.
          edgeMeta.set(id, { t, k, ev, guard, act, sub, global: true, w, h: hgt });
          return;
        }
        root.edges.push({ id, sources: [src], targets: [tg], labels: [{ id: `${id}::label`, text: line1, width: w, height: hgt }] });
        edgeMeta.set(id, { t, k, ev, guard, act, sub });
      });
    }
    return { root, meta, edgeMeta };
  }

  function fitScale(w, hgt) {
    const c = $('canvas').getBoundingClientRect();
    return Math.min((c.width - 56) / w, (c.height - 56) / hgt);
  }

  async function layout(model) {
    const token = ++S.layoutToken;
    const dirs = S.dir === 'auto' ? ['RIGHT', 'DOWN'] : [S.dir];
    let best = null;
    for (const dir of dirs) {
      const built = buildGraph(model, dir);
      let res;
      try {
        res = await elk.layout(built.root);
      } catch (e) {
        $('canvas-status').textContent = `Layout failed: ${e.message || e}`;
        return null;
      }
      const k = fitScale(res.width, res.height);
      // Prefer left-to-right unless top-to-bottom reads clearly larger.
      if (!best || k > best.k * 1.15) best = { res, built, k, dir };
    }
    if (token !== S.layoutToken) return null;
    const { res, built } = best;
    S.dirUsed = best.dir;
    syncDirButtons();

    const abs = new Map([['__root', { x: 0, y: 0 }]]);
    const nodes = [];
    (function walk(el, ox, oy, depth) {
      for (const c of el.children || []) {
        const x = ox + c.x, y = oy + c.y;
        abs.set(c.id, { x, y });
        nodes.push({ id: c.id, x, y, w: c.width, h: c.height, depth });
        walk(c, x, y, depth + 1);
      }
    })(res, 0, 0, 0);

    const edges = [];
    (function collect(el) {
      for (const e of el.edges || []) {
        const off = abs.get(e.container || el.id) || { x: 0, y: 0 };
        const pts = [];
        for (const sec of e.sections || []) {
          pts.push({ x: sec.startPoint.x + off.x, y: sec.startPoint.y + off.y });
          for (const b of sec.bendPoints || []) pts.push({ x: b.x + off.x, y: b.y + off.y });
          pts.push({ x: sec.endPoint.x + off.x, y: sec.endPoint.y + off.y });
        }
        const lab = (e.labels || [])[0];
        edges.push({ id: e.id, pts, label: lab ? { x: lab.x + off.x, y: lab.y + off.y, w: lab.width, h: lab.height } : null });
      }
      for (const c of el.children || []) collect(c);
    })(res);

    return { width: res.width, height: res.height, nodes, edges, meta: built.meta, edgeMeta: built.edgeMeta };
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  function roundedPath(pts, r) {
    if (pts.length < 2) return '';
    let d = `M${pts[0].x},${pts[0].y}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
      const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y), d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const rr = Math.min(r, d1 / 2, d2 / 2);
      const a = { x: p1.x - ((p1.x - p0.x) / d1) * rr, y: p1.y - ((p1.y - p0.y) / d1) * rr };
      const b = { x: p1.x + ((p2.x - p1.x) / d2) * rr, y: p1.y + ((p2.y - p1.y) / d2) * rr };
      d += ` L${a.x},${a.y} Q${p1.x},${p1.y} ${b.x},${b.y}`;
    }
    const last = pts[pts.length - 1];
    return d + ` L${last.x},${last.y}`;
  }
  function pathLength(pts) {
    let n = 0;
    for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return Math.ceil(n);
  }
  function arrowHead(pts) {
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const L = 9, W = 4.2;
    const p1 = { x: b.x - L * Math.cos(ang) + W * Math.sin(ang), y: b.y - L * Math.sin(ang) - W * Math.cos(ang) };
    const p2 = { x: b.x - L * Math.cos(ang) - W * Math.sin(ang), y: b.y - L * Math.sin(ang) + W * Math.cos(ang) };
    return `M${b.x},${b.y} L${p1.x},${p1.y} L${p2.x},${p2.y} Z`;
  }
  function trimEnd(pts, by) {
    const out = pts.map((p) => ({ ...p }));
    const a = out[out.length - 2], b = out[out.length - 1];
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    b.x -= ((b.x - a.x) / d) * by;
    b.y -= ((b.y - a.y) / d) * by;
    return out;
  }

  function render() {
    const { model } = S.current;
    const g = S.geo;
    const vp = $('viewport');
    vp.textContent = '';
    const root = s('g', { class: 'sc' });
    vp.append(root);
    S.els = { nodes: new Map(), edges: new Map(), labels: new Map(), rows: new Map() };

    const groupsLayer = s('g');
    const edgesLayer = s('g');
    const nodesLayer = s('g');
    const labelsLayer = s('g');
    const badgeLayer = s('g');
    const flagLayer = s('g');
    root.append(groupsLayer, edgesLayer, nodesLayer, labelsLayer, badgeLayer, flagLayer);
    S.els.badgeLayer = badgeLayer;
    S.els.flagLayer = flagLayer;

    const sortedNodes = g.nodes.slice().sort((a, b) => a.depth - b.depth);
    for (const gn of sortedNodes) {
      if (gn.id.startsWith('init::')) {
        nodesLayer.append(s('circle', { class: 'init-dot', cx: gn.x + gn.w / 2, cy: gn.y + gn.h / 2, r: 5 }));
        continue;
      }
      const m = g.meta.get(gn.id);
      if (!m) continue;
      const n = m.n;
      if (n.children.length) {
        const parent = n.parent ? model.nodes.get(n.parent) : null;
        const isRegion = parent && parent.type === 'parallel';
        const hue = S.tints.get(n.id);
        const cls = `group ${n.type === 'parallel' ? 'parallel' : ''} ${isRegion ? 'region' : ''} ${hue ? 'tinted' : ''}`;
        const grp = s('g', { class: cls, 'data-id': n.id, tabindex: '-1', style: hue ? `--tint:${hue}` : null },
          s('rect', { class: 'frame', x: gn.x, y: gn.y, width: gn.w, height: gn.h, rx: isRegion ? 8 : 14 }),
          s('text', { class: 'gname', x: gn.x + 16, y: gn.y + 25 }, n.key),
          n.type === 'parallel' ? s('text', { class: 'gkind', x: gn.x + 16 + textWidth(n.key, FONT_NAME()) + 10, y: gn.y + 25 }, 'runs in parallel') : null);
        grp.addEventListener('click', (e) => { e.stopPropagation(); select({ kind: 'node', id: n.id }); });
        groupsLayer.append(grp);
        S.els.nodes.set(n.id, grp);
        continue;
      }
      const hue = S.tints.get(n.id);
      const grp = s('g', { class: `node ${n.type === 'final' ? 'final' : ''} ${hue ? 'tinted' : ''}`, 'data-id': n.id, style: hue ? `--tint:${hue}` : null });
      grp.append(s('rect', { class: 'face', x: gn.x, y: gn.y, width: gn.w, height: gn.h, rx: 10 }));
      if (n.type === 'final') grp.append(s('rect', { class: 'inner', x: gn.x + 4, y: gn.y + 4, width: gn.w - 8, height: gn.h - 8, rx: 7 }));
      grp.append(s('text', { class: 'name', x: gn.x + 16, y: gn.y + 26 }, n.key));
      let y = gn.y + 26;
      if (m.tagline) { y += 14; grp.append(s('text', { class: 'tagline', x: gn.x + 16, y }, m.tagline)); }
      if (m.rows.length) {
        y += 10;
        grp.append(s('line', { class: 'divider', x1: gn.x + 1, x2: gn.x + gn.w - 1, y1: y, y2: y }));
        y += 4;
        for (const r of m.rows) {
          y += 16;
          const row = s('text', { class: `row ${r.tid ? 'trans' : ''}`, x: gn.x + 16, y: y - 4 }, r.text);
          if (r.tid) {
            row.dataset.tid = r.tid;
            row.addEventListener('click', (e) => { e.stopPropagation(); onTransitionClick(r.tid); });
            S.els.rows.set(r.tid, row);
          }
          grp.append(row);
        }
      }
      grp.addEventListener('click', (e) => { e.stopPropagation(); select({ kind: 'node', id: n.id }); });
      nodesLayer.append(grp);
      S.els.nodes.set(n.id, grp);
    }

    for (const ge of g.edges) {
      if (!ge.pts.length) continue;
      const isInit = ge.id.startsWith('init-edge::');
      const em = g.edgeMeta.get(ge.id);
      const tid = em ? em.t.id : null;
      const trimmed = trimEnd(ge.pts, 2);
      const cls = `edge ${isInit ? 'init' : ''} ${em && em.t.kind === 'always' ? 'eventless' : ''}`;
      const len = pathLength(trimmed);
      const eg = s('g', { class: cls, 'data-tid': tid || '', style: `--len:${len}` },
        s('path', { class: 'line', d: roundedPath(trimmed, 9) }),
        s('path', { class: 'head', d: arrowHead(ge.pts) }));
      edgesLayer.append(eg);
      if (tid) {
        if (!S.els.edges.has(tid)) S.els.edges.set(tid, []);
        S.els.edges.get(tid).push(eg);
      }
      if (em && ge.label) {
        const L = ge.label;
        const lg = s('g', { class: `elabel ${em.t.kind === 'always' ? 'eventless' : ''}`, 'data-tid': tid, tabindex: '-1', role: 'button', 'aria-label': `${em.ev} ${em.guard} ${em.act}`.trim() },
          s('rect', { class: 'plate', x: L.x, y: L.y, width: L.w, height: L.h, rx: em.sub ? 9 : L.h / 2 }),
          s('text', { class: 'ev', x: L.x + 12, y: L.y + 16 }, em.ev),
          em.sub ? s('text', { class: 'sub', x: L.x + 12, y: L.y + 30 },
            em.guard ? s('tspan', { class: 'guard' }, em.guard) : null,
            em.act ? s('tspan', { class: 'act' }, (em.guard ? ' ' : '') + em.act) : null) : null);
        lg.addEventListener('click', (e) => { e.stopPropagation(); onTransitionClick(tid); });
        lg.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onTransitionClick(tid); } });
        labelsLayer.append(lg);
        if (!S.els.labels.has(tid)) S.els.labels.set(tid, []);
        S.els.labels.get(tid).push(lg);
      }
    }

    // Root-level ("from anywhere") transitions: list them in the corner of the frame.
    const globals = [...g.edgeMeta.values()].filter((e) => e.global);
    if (globals.length) {
      let y = g.height + 8;
      root.append(s('text', { class: 'gkind', x: 24, y }, 'From any state'));
      for (const e of globals) {
        y += 18;
        const row = s('text', { class: 'row trans code', x: 24, y, 'data-tid': e.t.id }, `${e.ev}${e.guard ? ' ' + e.guard : ''} → ${shortId(model, e.t.targets[e.k])}${e.act ? ' ' + e.act : ''}`);
        row.addEventListener('click', (ev) => { ev.stopPropagation(); onTransitionClick(e.t.id); });
        S.els.rows.set(e.t.id, row);
        root.append(row);
      }
      S.geo.height = y + 16;
    }
    drawMarks();
    paint();
  }

  // ---------------------------------------------------------------------------
  // Verdict marks: broken rules stay visible on the chart (as pstack marks
  // failing states), not only when a path is opened from the Rules tab.
  // ---------------------------------------------------------------------------

  function verdictMarks() {
    const marks = new Map();
    const rec = S.current && S.checks.get(S.current.entry.id);
    if (!rec || rec.status !== 'done') return marks;
    for (const res of rec.result.rules) {
      if (res.verdict !== 'broken' || !res.trace || res.witness) continue;
      const states = [res.trace.start, ...res.trace.steps.map((st) => st.state)];
      const loop = res.cycleFrom != null;
      const ids = new Set((loop ? states.slice(res.cycleFrom) : states.slice(-1)).flatMap((st) => st.leaves));
      for (const id of ids) {
        if (!marks.has(id)) marks.set(id, { breaks: [], loops: [] });
        marks.get(id)[loop ? 'loops' : 'breaks'].push(res);
      }
    }
    return marks;
  }

  function drawMarks() {
    if (!S.els || !S.geo) return;
    const layer = S.els.flagLayer;
    layer.textContent = '';
    const marks = verdictMarks();
    const box = new Map(S.geo.nodes.map((n) => [n.id, n]));
    for (const [id, el] of S.els.nodes) el.classList.remove('mark-breaks', 'mark-loop', 'mark-may');
    for (const [id, mk] of marks) {
      const el = S.els.nodes.get(id), gn = box.get(id);
      if (!el || !gn) continue;
      const rules = mk.breaks.length ? mk.breaks : mk.loops;
      const may = rules.every((r) => r.assumes && r.assumes.length);
      el.classList.add(mk.breaks.length ? 'mark-breaks' : 'mark-loop');
      if (may) el.classList.add('mark-may');
      const all = [...mk.breaks, ...mk.loops];
      const text = all.length === 1 ? all[0].id : `${all.length} rules`;
      const w = textWidth(text, FONT_CHIP_SUB()) + 26, hh = 20;
      const x = gn.x + gn.w - w + 6, y = gn.y - hh / 2 - 2;
      const flag = s('g', { class: `flag ${mk.breaks.length ? 'breaks' : 'loop'} ${may ? 'may' : ''}`, role: 'button', tabindex: '0',
        'aria-label': `${all.map((r) => r.id).join(', ')}: ${mk.breaks.length ? 'breaks here' : 'repeats forever'}. Show the path.` },
        s('title', null, all.map((r) => `${r.id}: ${mk.breaks.includes(r) ? 'breaks here' : 'repeats forever through here'}`).join('\n')),
        s('rect', { x, y, width: w, height: hh, rx: hh / 2 }),
        s('path', { class: 'glyph', d: mk.breaks.length ? `M${x + 8},${y + 6.5} l7,7 M${x + 15},${y + 6.5} l-7,7` : `M${x + 7.5},${y + 10} a3.5,3.5 0 1,1 7,0 a3.5,3.5 0 1,1 -7,0` }),
        s('text', { x: x + 20, y: y + 14 }, text));
      const open = (e) => { e.stopPropagation(); S.tab = 'rules'; renderTabs(); showTrace(all[0]); };
      flag.addEventListener('click', open);
      flag.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } });
      layer.append(flag);
    }
    drawLegend(marks);
  }

  function drawLegend(marks) {
    const lg = $('legend');
    lg.textContent = '';
    const kinds = new Set();
    for (const mk of marks.values()) { if (mk.breaks.length) kinds.add('breaks'); if (mk.loops.length) kinds.add('loop'); }
    const item = (cls, text) => h('li', null, h('span', { class: `key ${cls}` }), text);
    lg.append(item('now', 'Current state'), item('can', 'Event you can send'));
    if (kinds.has('breaks')) lg.append(item('breaks', 'A rule breaks here'));
    if (kinds.has('loop')) lg.append(item('loop', 'Can repeat forever'));
  }

  // ---------------------------------------------------------------------------
  // Pan & zoom
  // ---------------------------------------------------------------------------

  function applyView() {
    $('viewport').setAttribute('transform', `translate(${S.view.x},${S.view.y}) scale(${S.view.k})`);
  }
  // Fit shows the whole chart. The first view of a machine never shrinks text
  // below a readable size: if the chart is too big, it fits the width (or
  // starts at the initial state) and the reader pans, as in Stately's editor.
  const READABLE = 0.72;
  function fit(firstView) {
    if (!S.geo) return;
    const c = $('canvas').getBoundingClientRect();
    const pad = 28;
    const kw = (c.width - pad * 2) / S.geo.width, kh = (c.height - pad * 2) / S.geo.height;
    let k = Math.min(kw, kh, 1.25);
    if (firstView && k < READABLE) k = READABLE;
    S.view.k = Math.max(0.15, k);
    S.view.x = (c.width - S.geo.width * S.view.k) / 2;
    S.view.y = (c.height - S.geo.height * S.view.k) / 2;
    if (S.geo.height * S.view.k > c.height - pad * 2) S.view.y = pad;
    if (S.geo.width * S.view.k > c.width - pad * 2) S.view.x = pad;
    applyView();
  }
  function zoomAt(factor, cx, cy) {
    const k = Math.min(3, Math.max(0.15, S.view.k * factor));
    const f = k / S.view.k;
    S.view.x = cx - (cx - S.view.x) * f;
    S.view.y = cy - (cy - S.view.y) * f;
    S.view.k = k;
    applyView();
  }
  function setupPanZoom() {
    const cv = $('canvas');
    let drag = null;
    cv.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, vx: S.view.x, vy: S.view.y, moved: false, id: e.pointerId };
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) { try { cv.setPointerCapture(drag.id); } catch (_) { /* ignore */ } }
      drag.moved = true;
      cv.classList.add('panning');
      S.view.x = drag.vx + dx;
      S.view.y = drag.vy + dy;
      applyView();
    });
    const end = (e) => {
      if (drag && drag.moved) {
        // Swallow the click that follows a pan.
        const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        cv.addEventListener('click', stop, { capture: true, once: true });
      }
      drag = null;
      cv.classList.remove('panning');
      try { cv.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top);
      else { S.view.x -= e.deltaX; S.view.y -= e.deltaY; applyView(); }
    }, { passive: false });
    cv.addEventListener('click', () => select(null));
    $('zoom-in').addEventListener('click', () => { const r = cv.getBoundingClientRect(); zoomAt(1.25, r.width / 2, r.height / 2); });
    $('zoom-out').addEventListener('click', () => { const r = cv.getBoundingClientRect(); zoomAt(0.8, r.width / 2, r.height / 2); });
    $('fit').addEventListener('click', () => fit());
    window.addEventListener('resize', () => { clearTimeout(setupPanZoom.t); setupPanZoom.t = setTimeout(fit, 120); });
  }

  // ---------------------------------------------------------------------------
  // Simulation
  // ---------------------------------------------------------------------------

  function startSim(initIndex) {
    const { model } = S.current;
    let inits;
    try { inits = E.initialStates(model); } catch (e) { inits = []; toast(e.message); }
    S.inits = inits;
    const pick = inits[initIndex || 0];
    S.sim = pick ? { trail: [{ state: pick.state, event: null, taken: pick.taken || [], assumptions: pick.assumptions || [] }], at: 0, mode: 'sim', initIndex: initIndex || 0 } : null;
  }

  const currentStep = () => (S.sim ? S.sim.trail[S.sim.at] : null);

  function options() {
    // Every event that does something here, with each possible outcome.
    const { model } = S.current;
    const cur = currentStep();
    if (!cur) return { moves: [], ignored: [] };
    const moves = [];
    const ignored = [];
    if (E.isMachineDone(model, cur.state.leaves)) return { moves, ignored, done: true };
    for (const ev of E.candidateEvents(model, cur.state)) {
      let outs = [];
      try { outs = E.step(model, cur.state, ev); } catch (e) { outs = []; }
      if (outs.length) moves.push({ ev, outs });
      else if (!ignored.includes(ev.type) && !ev.type.includes('@')) ignored.push(ev.type);
    }
    return { moves, ignored };
  }

  function fire(ev, out) {
    const step = { state: out.state, event: ev, taken: out.taken, assumptions: out.assumptions, fresh: true };
    S.sim.trail = S.sim.trail.slice(0, S.sim.at + 1).concat(step);
    S.sim.at++;
    if (S.sim.mode !== 'sim') { S.sim.mode = 'sim'; S.sim.caption = null; S.sim.ruleId = null; }
    refreshSim();
  }

  function onTransitionClick(tid) {
    if (S.sim) {
      const { moves } = options();
      const hits = [];
      for (const mv of moves) for (const o of mv.outs) if (o.taken[0] === tid || o.taken.includes(tid)) hits.push({ mv, o });
      const first = hits.find((x) => x.o.taken[0] === tid) || hits[0];
      if (first) {
        if (hits.length > 1 && hits.some((x) => x.mv.ev.type !== first.mv.ev.type || E.stateKey(x.o.state) !== E.stateKey(first.o.state))) {
          S.tab = 'simulate';
          renderPanel();
          toast('Several outcomes are possible; pick one in Simulate.');
          return;
        }
        fire(first.mv.ev, first.o);
        return;
      }
    }
    select({ kind: 'edge', id: tid });
  }

  function refreshSim() {
    paint();
    renderRoute();
    if (S.tab === 'simulate' || S.tab === 'encoding') renderPanel();
  }

  // ---------------------------------------------------------------------------
  // Painting overlays
  // ---------------------------------------------------------------------------

  function paint() {
    if (!S.els) return;
    const { model } = S.current;
    const root = $('viewport').firstChild;
    const cur = currentStep();
    root.classList.toggle('simulating', !!cur);
    const active = cur ? E.activeSet(model, cur.state.leaves) : new Set();
    const tracing = S.sim && (S.sim.mode === 'trace' || S.sim.mode === 'witness');
    const traceCls = S.sim && S.sim.mode;

    // Edges: available / dim / route / last / trace numbering.
    const avail = new Set();
    if (cur) for (const mv of options().moves) for (const o of mv.outs) if (o.taken[0]) avail.add(o.taken[0]);
    const routeUpTo = S.sim ? S.sim.at : -1;
    const routeTids = new Map();
    if (S.sim) {
      const upto = tracing ? S.sim.trail.length - 1 : routeUpTo;
      for (let i = 1; i <= upto; i++) for (const t of S.sim.trail[i].taken) if (!routeTids.has(t)) routeTids.set(t, i);
    }
    const lastTids = new Set(cur && S.sim.at > 0 ? cur.taken : []);
    const freshStep = cur && cur.fresh;

    root.querySelectorAll('.step-badge').forEach((b) => b.remove());
    for (const [tid, els] of S.els.edges) {
      for (const el of els) {
        el.classList.remove('avail', 'dim', 'route', 'last', 'fresh', 'trace', 'witness', 'loop');
        if (!cur) continue;
        if (tracing && routeTids.has(tid)) {
          el.classList.add(traceCls);
          if (S.sim.cycleFrom != null && routeTids.get(tid) > S.sim.cycleFrom) el.classList.add('loop');
        } else if (lastTids.has(tid)) { el.classList.add('last'); if (freshStep) el.classList.add('fresh'); }
        else if (routeTids.has(tid)) el.classList.add('route');
        if (avail.has(tid)) el.classList.add('avail');
        else if (!routeTids.has(tid) && !lastTids.has(tid)) el.classList.add('dim');
      }
    }
    for (const [tid, els] of S.els.labels) {
      for (const el of els) {
        el.classList.remove('avail', 'dim', 'trace', 'witness', 'selected');
        el.setAttribute('tabindex', avail.has(tid) ? '0' : '-1');
        if (S.selection && S.selection.kind === 'edge' && S.selection.id === tid) el.classList.add('selected');
        if (!cur) continue;
        if (avail.has(tid)) el.classList.add('avail');
        else if (!routeTids.has(tid)) el.classList.add('dim');
        if (tracing && routeTids.has(tid)) el.classList.add(traceCls);
      }
    }
    for (const [tid, el] of S.els.rows) el.classList.toggle('avail', avail.has(tid));

    // Step badges on traced edges (the trace is a real sequence, so number it).
    if (tracing) {
      const badgeLayer = S.els.badgeLayer;
      for (let i = 1; i < S.sim.trail.length; i++) {
        const t = S.sim.trail[i].taken[0];
        const lab = t && S.els.labels.get(t);
        if (!lab || !lab[0]) continue;
        const rect = lab[0].querySelector('.plate');
        const x = Number(rect.getAttribute('x')), y = Number(rect.getAttribute('y')), hh = Number(rect.getAttribute('height'));
        const existing = root.querySelectorAll(`.step-badge[data-tid="${CSS.escape(t)}"]`).length;
        const cx = x - 11 - existing * 19, cy = y + hh / 2;
        badgeLayer.append(s('g', { class: `step-badge ${traceCls}`, 'data-tid': t },
          s('circle', { cx, cy, r: 9 }),
          s('text', { x: cx, y: cy + 3.6, 'text-anchor': 'middle' }, String(i))));
      }
    }

    // Nodes.
    const endState = tracing ? S.sim.trail[S.sim.trail.length - 1].state : null;
    const endSet = endState ? new Set(endState.leaves) : new Set();
    for (const [id, el] of S.els.nodes) {
      el.classList.remove('lit', 'fresh', 'breaks', 'reached', 'selected');
      if (active.has(id)) { el.classList.add('lit'); if (freshStep && !(S.sim.trail[S.sim.at - 1] || { state: { leaves: [] } }).state.leaves.includes(id)) el.classList.add('fresh'); }
      if (tracing && endSet.has(id)) el.classList.add(S.sim.mode === 'trace' ? 'breaks' : 'reached');
      if (S.selection && S.selection.kind === 'node' && S.selection.id === id) el.classList.add('selected');
    }
    if (cur) cur.fresh = false;
  }

  // ---------------------------------------------------------------------------
  // Route strip
  // ---------------------------------------------------------------------------

  function renderRoute() {
    const { model } = S.current;
    const ol = $('route-steps');
    ol.textContent = '';
    const cap = $('route-caption');
    cap.className = 'route-caption';
    cap.textContent = '';
    if (!S.sim) { $('route-back').disabled = true; $('route-fwd').disabled = true; return; }
    if (S.sim.caption) {
      cap.classList.add(S.sim.mode);
      cap.append(h('strong', null, S.sim.caption.title), S.sim.caption.sub || '');
    }
    S.sim.trail.forEach((st, i) => {
      if (i > 0) {
        if (S.sim.cycleFrom != null && i - 1 === S.sim.cycleFrom) ol.append(h('li', null, h('span', { class: 'loop-mark' }, 'loop from here')));
        ol.append(h('li', null, h('span', { class: `ev ${st.ignored ? 'ignored' : ''}`, title: st.ignored ? 'Ignored: no transition handles this event here' : null }, E.eventLabel(st.event))));
      }
      const label = st.state.leaves.map((l) => stateName(model, l)).join(' + ');
      const isEnd = S.sim.mode === 'trace' && i === S.sim.trail.length - 1;
      ol.append(h('li', null, h('button', {
        type: 'button', class: `st ${i > S.sim.at ? 'future' : ''} ${isEnd ? 'breaks' : ''}`,
        'aria-current': i === S.sim.at ? 'step' : null,
        onclick: () => { S.sim.at = i; refreshSim(); },
        title: Object.keys(st.state.ctx).length ? E.stableStringify(st.state.ctx) : null,
      }, S.sim.trail.length > 1 ? h('span', { class: 'n' }, String(i)) : null, label)));
    });
    $('route-back').disabled = S.sim.at === 0;
    $('route-fwd').disabled = S.sim.at >= S.sim.trail.length - 1;
    const curBtn = ol.querySelector('[aria-current="step"]');
    if (curBtn) curBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  $('route-back').addEventListener('click', () => { if (S.sim && S.sim.at > 0) { S.sim.at--; refreshSim(); } });
  $('route-fwd').addEventListener('click', () => { if (S.sim && S.sim.at < S.sim.trail.length - 1) { S.sim.at++; S.sim.trail[S.sim.at].fresh = true; refreshSim(); } });
  $('route-reset').addEventListener('click', () => { startSim(S.sim ? S.sim.initIndex : 0); refreshSim(); });

  // ---------------------------------------------------------------------------
  // Inspector
  // ---------------------------------------------------------------------------

  function tabsFor() {
    const m = S.current.entry.raw;
    const tabs = [{ id: 'simulate', label: 'Simulate' }];
    const chk = S.checks.get(S.current.entry.id);
    const ruleCount = (m.rules && m.rules.rules || []).length;
    const broken = chk && chk.result ? chk.result.rules.filter((r) => r.verdict === 'broken' && !r.witness).length : 0;
    tabs.push({ id: 'rules', label: 'Rules', count: ruleCount ? String(broken || ruleCount) : null, bad: broken > 0, title: broken ? `${broken} broken` : `${ruleCount} rules` });
    if (m.findings && m.findings.length) tabs.push({ id: 'findings', label: 'Findings', count: String(m.findings.length) });
    tabs.push({ id: 'evidence', label: 'Evidence' });
    if (m.encoding) tabs.push({ id: 'encoding', label: 'Encoding' });
    return tabs;
  }

  function renderTabs() {
    const nav = $('tabs');
    nav.textContent = '';
    const tabs = tabsFor();
    if (!tabs.some((t) => t.id === S.tab)) S.tab = 'simulate';
    for (const t of tabs) {
      nav.append(h('button', {
        type: 'button', role: 'tab', class: 'tab', id: `tab-${t.id}`, 'aria-selected': String(S.tab === t.id), title: t.title || null,
        onclick: () => { S.tab = t.id; renderTabs(); renderPanel(); },
      }, t.label, t.count ? h('span', { class: `count ${t.bad ? 'bad' : ''}` }, t.count) : null));
    }
  }

  function renderPanel() {
    renderTabs();
    const p = $('panel');
    p.textContent = '';
    p.setAttribute('aria-labelledby', `tab-${S.tab}`);
    ({ simulate: panelSimulate, rules: panelRules, findings: panelFindings, evidence: panelEvidence, encoding: panelEncoding }[S.tab])(p);
  }

  function panelSimulate(p) {
    const { model, entry } = S.current;
    const cur = currentStep();
    if (!cur) { p.append(h('p', null, 'This machine has no start state to simulate. Check the model for errors.')); return; }
    if (S.inits && S.inits.length > 1) {
      p.append(h('h3', null, 'Start from'));
      const row = h('div', { class: 'btn-row' });
      S.inits.forEach((ini, i) => row.append(h('button', {
        type: 'button', class: 'text-btn', 'aria-pressed': String(S.sim.initIndex === i),
        onclick: () => { startSim(i); refreshSim(); },
        title: E.stableStringify(ini.state.ctx),
      }, `${ini.state.leaves.map((l) => stateName(model, l)).join(' + ')}${Object.keys(ini.state.ctx).length ? ' ' + E.stableStringify(ini.state.ctx) : ''}`)));
      p.append(row);
    }

    p.append(h('h3', null, 'Now in'));
    const now = h('div', { class: 'now' });
    for (const l of cur.state.leaves) now.append(h('span', { class: 'lit-chip' }, shortId(model, l)));
    p.append(now);
    if (cur.assumptions && cur.assumptions.length) p.append(h('p', { class: 'callout' }, `This step assumed ${cur.assumptions.map((a) => `${a.guard} is ${a.value}`).join(' and ')}. The model has no expression for ${cur.assumptions.length > 1 ? 'these guards' : 'this guard'}.`));

    const keys = Object.keys(cur.state.ctx);
    if (keys.length) {
      const prev = S.sim.at > 0 ? S.sim.trail[S.sim.at - 1].state.ctx : null;
      const tb = h('table', { class: 'kv' });
      for (const k of keys) {
        const changed = prev && E.stableStringify(prev[k]) !== E.stableStringify(cur.state.ctx[k]);
        tb.append(h('tr', null, h('th', null, k), h('td', { class: changed ? 'changed' : null, title: changed ? `was ${fmt(prev[k])}` : null }, fmt(cur.state.ctx[k]))));
      }
      p.append(h('h3', null, 'Context'), tb);
    }

    const { moves, ignored, done } = options();
    p.append(h('h3', null, done ? 'Finished' : 'Send an event'));
    if (done) p.append(h('p', { class: 'muted' }, 'The machine reached a final state. Step back or reset to keep exploring.'));
    else if (!moves.length) p.append(h('p', { class: 'callout bad' }, 'No event moves the machine from here. This is a dead end.'));
    const list = h('div', { class: 'events' });
    for (const mv of moves) {
      for (const o of mv.outs) {
        const to = o.state.leaves.map((l) => stateName(model, l)).join(' + ');
        const why = o.assumptions.length ? `if ${o.assumptions.map((a) => `${a.guard} is ${a.value}`).join(' and ')}` : null;
        list.append(h('button', { type: 'button', class: 'event-btn', onclick: () => fire(mv.ev, o) },
          h('span', null, h('span', { class: 'ev' }, E.eventLabel(mv.ev)), why ? h('span', { class: 'why' }, why) : null),
          h('span', { class: 'to' }, `to ${to}`)));
      }
    }
    p.append(list);
    if (ignored.length) p.append(h('p', { class: 'ignored-list', style: 'margin-top:10px' }, `Ignored here: ${ignored.join(', ')}`));

    const scen = entry.raw.scenarios || [];
    if (scen.length) {
      p.append(h('h3', null, 'Scenarios'));
      for (const sc of scen) {
        p.append(h('div', { class: 'scen' },
          h('div', { class: 'head' }, h('span', { class: 't' }, sc.title || sc.id),
            h('span', { class: 'btn-row' },
              h('button', { type: 'button', class: 'text-btn', onclick: () => playScenario(sc, false) }, 'Show'),
              h('button', { type: 'button', class: 'text-btn', onclick: () => playScenario(sc, true) }, 'Play'))),
          sc.description ? h('p', null, sc.description) : null));
      }
    }
  }

  function playScenario(sc, animate) {
    const { model } = S.current;
    startSim(0);
    const trail = S.sim.trail;
    const notes = [];
    for (const raw of sc.events || []) {
      const ev = typeof raw === 'string' ? { type: raw, payload: {} } : { type: raw.type, payload: Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'type')) };
      const last = trail[trail.length - 1].state;
      let outs = [];
      try { outs = E.step(model, last, ev); } catch (e) { notes.push(e.message); }
      if (!outs.length) { trail.push({ state: last, event: ev, taken: [], assumptions: [], ignored: true }); continue; }
      if (outs.length > 1) notes.push(`${ev.type} had ${outs.length} outcomes; showing the first.`);
      trail.push({ state: outs[0].state, event: ev, taken: outs[0].taken, assumptions: outs[0].assumptions });
    }
    const ignoredCount = trail.filter((t) => t.ignored).length;
    S.sim.mode = 'witness';
    S.sim.caption = { title: sc.title || sc.id, sub: ignoredCount ? `${ignoredCount} event${ignoredCount > 1 ? 's' : ''} ignored` : 'Scenario' };
    S.sim.at = animate && !reducedMotion() ? 0 : trail.length - 1;
    refreshSim();
    if (notes.length) toast(notes[0]);
    if (animate && !reducedMotion()) {
      clearInterval(S.player);
      S.player = setInterval(() => {
        if (!S.sim || S.sim.at >= S.sim.trail.length - 1) { clearInterval(S.player); return; }
        S.sim.at++;
        S.sim.trail[S.sim.at].fresh = true;
        refreshSim();
      }, 750);
    }
  }

  function runChecks(entry, model) {
    const rec = { status: 'running' };
    S.checks.set(entry.id, rec);
    setTimeout(() => {
      try { rec.result = E.check(model); rec.status = 'done'; } catch (e) { rec.status = 'error'; rec.error = e.message; }
      if (S.current && S.current.entry === entry) { renderTabs(); drawMarks(); if (S.tab === 'rules') renderPanel(); }
    }, 30);
  }

  function panelRules(p) {
    const { entry } = S.current;
    const rules = (entry.raw.rules && entry.raw.rules.rules) || [];
    if (!rules.length) {
      p.append(h('h3', null, 'No rules yet'),
        h('p', null, 'Rules state what must never happen, what must be possible, and what must eventually happen. Add a rules block to this machine to check it.'));
      return;
    }
    const rec = S.checks.get(entry.id);
    if (!rec || rec.status === 'running') { p.append(h('p', { class: 'muted' }, 'Checking every reachable state…')); return; }
    if (rec.status === 'error') { p.append(h('p', { class: 'callout bad' }, `The check stopped: ${rec.error}`)); return; }
    const r = rec.result;
    p.append(h('p', { class: 'stat-line' }, `Explored ${r.stats.states.toLocaleString()} states and ${r.stats.transitions.toLocaleString()} steps in ${r.stats.ms} ms.`));
    if (r.stats.truncated) p.append(h('p', { class: 'callout' }, `Exploration stopped at the ${r.stats.maxStates.toLocaleString()}-state bound. A rule that found no violation is marked not checked.`));
    if (r.unresolvedGuards.length) p.append(h('p', { class: 'callout' }, `No expression for ${r.unresolvedGuards.join(', ')}. The check explored both outcomes, so a broken rule may depend on a guard value the code never produces.`));
    for (const d of r.diagnostics) p.append(h('p', { class: 'callout bad' }, d.message));
    const assumptions = entry.raw.rules.assumptions || [];
    if (assumptions.length) p.append(h('details', null, h('summary', { class: 'small' }, `Model assumptions (${assumptions.length})`), h('ul', { class: 'small' }, assumptions.map((a) => h('li', null, a)))));

    const defs = new Map(rules.map((x) => [x.id, x]));
    for (const res of r.rules) {
      const def = defs.get(res.id) || {};
      const lampCls = res.witness ? 'witness' : res.verdict;
      const active = S.sim && S.sim.ruleId === res.id;
      const verdictText = res.verdict === 'not-checked' ? 'not checked' : res.verdict;
      const expr = res.kind === 'leads-to' ? `${def.when}  ⟶  ${def.then}` : def.when || def.then || '';
      const row = h('div', { class: `rule ${active ? 'active' : ''} ${active && res.witness ? 'witness-active' : ''}` },
        h('span', { class: `lamp ${lampCls}` }),
        h('div', { class: 'r-head' }, h('span', { class: 'r-id' }, res.id), h('span', { class: 'r-kind' }, KIND_LABEL[res.kind] || res.kind), h('span', { class: `r-verdict ${res.verdict}` }, verdictText)),
        h('div', { class: 'r-body' },
          res.description ? h('p', { class: 'r-desc' }, res.description) : null,
          expr ? h('code', { class: 'r-expr' }, expr) : null,
          res.note && res.verdict !== 'holds' ? h('p', { class: 'r-note' }, res.note) : null,
          res.assumes ? h('p', { class: 'r-assume' }, `This path assumes ${res.assumes.map((a) => `${a.guard} is ${a.value}`).join(', ')}.`) : null,
          res.path ? h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'text-btn', onclick: () => showTrace(res) }, res.witness ? 'Show an example' : res.verdict === 'broken' ? 'Show the path' : 'Show the start')) : null));
      p.append(row);
    }
  }

  function showTrace(res) {
    const tr = res.trace;
    const trail = [{ state: { leaves: tr.start.leaves, ctx: tr.start.ctx }, event: null, taken: [], assumptions: [] }];
    for (const st of tr.steps) trail.push({ state: { leaves: st.state.leaves, ctx: st.state.ctx }, event: st.event, taken: st.taken, assumptions: st.assumptions });
    const mode = res.witness ? 'witness' : 'trace';
    S.sim = { trail, at: trail.length - 1, mode, ruleId: res.id, cycleFrom: res.cycleFrom == null ? null : res.cycleFrom, initIndex: 0,
      caption: { title: res.id, sub: res.witness ? 'An example that reaches it' : res.cycleFrom != null ? 'Loops forever' : `${trail.length - 1} step${trail.length === 2 ? '' : 's'} to the violation` } };
    refreshSim();
    renderPanel();
  }

  function panelFindings(p) {
    const { entry } = S.current;
    for (const f of entry.raw.findings || []) {
      const status = f.status === 'finding' ? 'finding' : 'question';
      const rule = f.rule ? (S.checks.get(entry.id) || {}).result : null;
      const ruleRes = rule ? rule.rules.find((r) => r.id === f.rule) : null;
      p.append(h('div', { class: 'finding' },
        h('div', { class: 'f-head' }, h('span', { class: `lamp ${f.severity || ''}` }), h('div', null,
          h('div', { class: 'f-title' }, f.title),
          h('div', { class: 'f-meta' }, h('span', { class: `f-status ${status}` }, status === 'finding' ? 'Finding' : 'Question'), f.kind ? `, ${f.kind}` : '', f.severity ? `, ${f.severity}` : ''))),
        f.summary ? h('p', null, f.summary) : null,
        f.steps && f.steps.length ? h('ol', null, f.steps.map((st) => h('li', null, st.text || '', st.at ? h('span', null, ' ', whereLink(st.at)) : null))) : null,
        f.consequence ? h('div', null, h('div', { class: 'label' }, 'Consequence'), h('p', null, f.consequence)) : null,
        f.test ? h('div', null, h('div', { class: 'label' }, 'Test that would catch it'), h('p', null, f.test)) : null,
        ruleRes && ruleRes.path ? h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'text-btn', onclick: () => showTrace(ruleRes) }, `Show the ${f.rule} path`)) : null));
    }
  }

  function evidenceList(items) {
    if (!items.length) return h('p', { class: 'muted' }, 'No source cited.');
    return h('div', null, items.map((ev) => h('div', { class: 'ev-item' },
      h('div', null, ev.at ? whereLink(ev.at) : null, ev.confidence ? h('span', { class: `conf ${ev.confidence}` }, ev.confidence) : null),
      ev.note ? h('p', { class: 'small', style: 'margin:4px 0 0' }, ev.note) : null)));
  }

  function panelEvidence(p) {
    const { model, entry } = S.current;
    const sel = S.selection;
    if (sel && sel.kind === 'node' && model.nodes.has(sel.id)) {
      const n = model.nodes.get(sel.id);
      p.append(h('h3', null, shortId(model, n.id)));
      p.append(h('p', { class: 'muted small' }, `${n.type} state${n.tags.length ? ', tagged ' + n.tags.join(', ') : ''}`));
      if (n.description) p.append(h('p', null, n.description));
      p.append(h('h3', null, 'Source'), evidenceList(evidenceOf(n)));
      const outs = n.transitions;
      if (outs.length) {
        p.append(h('h3', null, 'Transitions out'));
        p.append(h('ul', { class: 'link-list' }, outs.map((t) => h('li', null, h('button', { type: 'button', class: 'link-btn', onclick: () => select({ kind: 'edge', id: t.id }) }, `${E.transitionLabel(t)}${t.targets.length ? ' → ' + t.targets.map((x) => shortId(model, x)).join(', ') : ''}`)))));
      }
      return;
    }
    if (sel && sel.kind === 'edge') {
      const t = model.transitions.find((x) => x.id === sel.id);
      if (t) {
        p.append(h('h3', null, E.transitionLabel(t)));
        p.append(h('p', { class: 'muted small' }, `${shortId(model, t.source)} → ${t.targets.length ? t.targets.map((x) => shortId(model, x)).join(', ') : 'stays (no target)'}`));
        if (t.description) p.append(h('p', null, t.description));
        const g = t.guard && (entry.raw.rules && entry.raw.rules.guards || {})[t.guard];
        if (t.guard) p.append(h('p', null, 'Guard ', h('code', null, t.guard), g ? h('span', null, ' is ', h('code', null, g)) : h('span', { class: 'muted' }, ' has no expression; both outcomes are explored.')));
        for (const a of t.actions) {
          const def = (entry.raw.rules && entry.raw.rules.actions || {})[a];
          p.append(h('p', null, 'Action ', h('code', null, a), def ? h('span', null, ' sets ', h('code', null, Object.entries(def).map(([k, v]) => `${k} = ${v}`).join('; '))) : h('span', { class: 'muted' }, ' does not change context in the model.')));
        }
        const cites = (entry.raw.rules && entry.raw.rules.citations) || {};
        const extra = [t.guard, ...t.actions].filter((x) => x && cites[x]).flatMap((x) => [].concat(cites[x]).map((at) => ({ at, note: `${x}`, confidence: 'observed' })));
        p.append(h('h3', null, 'Source'), evidenceList(evidenceOf(t).concat(extra)));
        return;
      }
    }

    // Coverage overview.
    const v = E.validate(entry.raw);
    const total = v.counts.states + v.counts.transitions;
    const cited = total - v.uncited.length;
    const pct = total ? Math.round((cited / total) * 100) : 100;
    p.append(h('h3', null, 'Source coverage'));
    p.append(h('div', { class: 'meter', role: 'img', 'aria-label': `${pct}% cited` }, h('span', { style: `width:${pct}%` })));
    p.append(h('p', { class: 'small muted' }, `${cited} of ${total} states and transitions cite source. Select a state or transition in the diagram to see its evidence.`));
    const files = (entry.raw.source && entry.raw.source.files) || [];
    if (files.length) p.append(h('h3', null, 'Files'), h('ul', { class: 'link-list' }, files.map((f) => h('li', null, whereLink(f)))));
    if (entry.raw.notes && entry.raw.notes.length) p.append(h('h3', null, 'Notes'), h('ul', { class: 'small' }, entry.raw.notes.map((n) => h('li', null, n))));
    if (v.uncited.length) {
      p.append(h('h3', null, 'Not cited'));
      p.append(h('ul', { class: 'link-list' }, v.uncited.map((u) => h('li', null, h('button', { type: 'button', class: 'link-btn', onclick: () => select({ kind: u.kind === 'state' ? 'node' : 'edge', id: u.id }) }, u.kind === 'state' ? shortId(model, u.id) : u.id.replace(model.rootId + '.', ''))))));
    }
  }

  function panelEncoding(p) {
    const { model, entry } = S.current;
    const enc = entry.raw.encoding;
    const vars = enc.variables || [];
    p.append(h('p', null, 'How the code spells each state with its own values. One row per state.'));
    if (vars.length) {
      p.append(h('h3', null, 'Values'));
      p.append(h('div', null, vars.map((v) => h('div', { class: 'ev-item' }, h('code', null, v.name), v.at ? h('span', null, '  ', whereLink(v.at)) : null, v.note ? h('p', { class: 'small', style: 'margin:3px 0 0' }, v.note) : null))));
    }
    const statesMap = enc.states || {};
    const cur = currentStep();
    const active = cur ? E.activeSet(model, cur.state.leaves) : new Set();
    const resolve = (key) => (model.nodes.has(key) ? key : model.nodes.has(`${model.rootId}.${key}`) ? `${model.rootId}.${key}` : [...model.nodes.keys()].find((k) => k.endsWith('.' + key)));
    const rows = Object.entries(statesMap);
    if (rows.length) {
      const cols = vars.length ? vars.map((v) => v.name) : [...new Set(rows.flatMap(([, vals]) => Object.keys(vals)))];
      const tbl = h('table', { class: 'enc' }, h('thead', null, h('tr', null, h('th', null, 'State'), cols.map((c) => h('th', null, c)))));
      const body = h('tbody');
      for (const [key, vals] of rows) {
        const id = resolve(key);
        body.append(h('tr', { class: id && active.has(id) ? 'lit' : null, onclick: () => id && select({ kind: 'node', id }) },
          h('th', null, key), cols.map((c) => h('td', null, c in vals ? fmt(vals[c]) : '–'))));
      }
      tbl.append(body);
      p.append(h('h3', null, 'States'), h('div', { class: 'enc-wrap' }, tbl));
    }
    const invalid = enc.invalid || [];
    if (invalid.length) {
      p.append(h('h3', null, 'Combinations no state accounts for'));
      for (const c of invalid) {
        const reach = c.reachable === 'yes' ? 'high' : c.reachable === 'no' ? 'holds' : 'not-checked';
        p.append(h('div', { class: 'combo' },
          h('span', { class: `lamp ${reach}`, title: c.reachable === 'yes' ? 'Reachable' : c.reachable === 'no' ? 'Not reachable' : 'Unknown' }),
          h('div', null,
            h('div', { class: 'vals' }, Object.entries(c.values || {}).map(([k, v]) => `${k} = ${fmt(v)}`).join(', ')),
            h('div', { class: 'small' }, c.reachable === 'yes' ? 'Reachable. ' : c.reachable === 'no' ? 'Not reachable. ' : 'Reachability unknown. ', c.note || ''),
            c.at ? whereLink(c.at) : null)));
      }
    }
  }

  function select(sel) {
    S.selection = sel;
    paint();
    if (sel) { S.tab = 'evidence'; }
    renderPanel();
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); toast(`Copied ${what}`); }
    catch (_) {
      const ta = h('textarea', { style: 'position:fixed;opacity:0' }, text);
      document.body.append(ta); ta.select();
      try { document.execCommand('copy'); toast(`Copied ${what}`); } catch (e) { toast('Copy failed; your browser blocked clipboard access.'); }
      ta.remove();
    }
  }
  function download(name, text, type) {
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.append(a); a.click(); a.remove();
  }
  function svgExport() {
    const clone = $('svg').cloneNode(true);
    const vp = clone.querySelector('#viewport');
    vp.setAttribute('transform', 'translate(0,0)');
    clone.setAttribute('viewBox', `0 0 ${Math.ceil(S.geo.width)} ${Math.ceil(S.geo.height)}`);
    clone.setAttribute('width', Math.ceil(S.geo.width));
    clone.setAttribute('height', Math.ceil(S.geo.height));
    const root = getComputedStyle(document.documentElement);
    const vars = [...document.styleSheets[0].cssRules].filter((r) => r.selectorText && r.selectorText.startsWith(':root')).flatMap((r) => [...r.style].filter((p) => p.startsWith('--')));
    const decl = [...new Set(vars)].map((v) => `${v}:${root.getPropertyValue(v)}`).join(';');
    const rules = [...document.styleSheets[0].cssRules].filter((r) => r.selectorText && r.selectorText.startsWith('.sc')).map((r) => r.cssText).join('\n');
    const style = document.createElementNS(SVGNS, 'style');
    style.textContent = `svg{${decl};background:${root.getPropertyValue('--enamel')}}\n${rules}`;
    clone.insertBefore(style, clone.firstChild);
    return new XMLSerializer().serializeToString(clone);
  }
  function setupExport() {
    const btn = $('export-btn'), menu = $('export-menu');
    const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); if (!menu.hidden) menu.querySelector('button').focus(); });
    document.addEventListener('click', close);
    menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { close(); btn.focus(); } });
    menu.addEventListener('click', (e) => {
      const kind = e.target.closest('button') && e.target.closest('button').dataset.export;
      if (!kind || !S.current) return;
      const { entry, model } = S.current;
      if (kind === 'xstate') copy(JSON.stringify(entry.raw.config, null, 2), 'XState config');
      if (kind === 'mermaid') copy(E.toMermaid(model), 'Mermaid');
      if (kind === 'svg') download(`${entry.id}.svg`, svgExport(), 'image/svg+xml');
      if (kind === 'json') download(`${entry.id}.json`, JSON.stringify(entry.raw, null, 2), 'application/json');
      close();
    });
  }

  // ---------------------------------------------------------------------------
  // Opening a machine
  // ---------------------------------------------------------------------------

  async function openMachine(entry, keepView) {
    clearInterval(S.player);
    const model = E.normalize(entry.raw);
    S.current = { entry, model };
    S.selection = null;
    const r = entry.raw;
    $('machine-title').textContent = r.title || entry.id;
    const prov = PROVENANCE[r.provenance] || (r.kind === 'implicit' ? PROVENANCE['estimated-from-source'] : null);
    const chip = $('provenance');
    chip.className = `chip ${prov ? prov.cls : ''}`;
    chip.textContent = prov ? prov.label : '';
    const encodedBy = r.encoding && r.encoding.variables && r.encoding.variables.length ? `Encoded today by ${r.encoding.variables.map((v) => v.name).join(', ')}.` : '';
    const sum = $('machine-summary');
    sum.textContent = [r.summary, r.risk && r.risk.conflict, encodedBy].filter(Boolean).join(' ');
    sum.classList.remove('open');
    const more = $('summary-more');
    more.textContent = 'More';
    more.setAttribute('aria-expanded', 'false');
    more.hidden = sum.scrollHeight <= sum.clientHeight + 2;
    document.title = `${r.title || entry.id} · ${DATA.title || 'Statechart'}`;
    try { history.replaceState(null, '', `#${encodeURIComponent(entry.id)}`); } catch (_) { /* file:// */ }
    drawList($('search').value);

    const errors = model.diagnostics.filter((d) => d.level === 'error');
    $('canvas-status').textContent = errors.length ? `This model has errors: ${errors.map((e) => e.message).join(' ')}` : 'Laying out…';
    startSim(0);
    if (r.rules && r.rules.rules && r.rules.rules.length && !S.checks.has(entry.id)) runChecks(entry, model);
    renderPanel();
    renderRoute();
    const geo = await layout(model);
    if (!geo || S.current.entry !== entry) return;
    S.geo = geo;
    S.tints = groupTints(model);
    if (!errors.length) $('canvas-status').textContent = '';
    render();
    if (!keepView) fit(true);
  }

  function syncDirButtons() {
    document.querySelectorAll('.seg-btn[data-dir]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.dir === S.dirUsed)));
  }

  function setupDirection() {
    document.querySelectorAll('.seg-btn[data-dir]').forEach((b) => b.addEventListener('click', () => {
      S.dir = b.dataset.dir;
      const sim = S.sim;
      openMachine(S.current.entry).then(() => { if (sim) { S.sim = sim; refreshSim(); } });
    }));
  }

  function setupKeys() {
    document.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea')) return;
      if (e.key === '/' && machines.length > 1) { e.preventDefault(); $('search').focus(); }
      else if (e.key === 'f' || e.key === 'F') fit();
      else if (e.key === '[') $('route-back').click();
      else if (e.key === ']') $('route-fwd').click();
      else if (e.key === 'r' || e.key === 'R') $('route-reset').click();
      else if (e.key === '+' || e.key === '=') $('zoom-in').click();
      else if (e.key === '-') $('zoom-out').click();
      else if (e.key === 'Escape') { if (S.sim && S.sim.mode !== 'sim') { startSim(0); refreshSim(); renderPanel(); } else select(null); }
    });
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  $('summary-more').addEventListener('click', () => {
    const open = $('machine-summary').classList.toggle('open');
    $('summary-more').textContent = open ? 'Less' : 'More';
    $('summary-more').setAttribute('aria-expanded', String(open));
  });
  renderRail();
  setupPanZoom();
  setupExport();
  setupDirection();
  setupKeys();
  const fromHash = decodeURIComponent((location.hash || '').slice(1));
  const first = machines.find((m) => m.id === fromHash) || ranked[0];
  if (first) openMachine(first);
  else $('canvas-status').textContent = 'This file has no machines. Rebuild it from a model with at least one machine.';
})();
