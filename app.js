/* Offbeat — UI, map and game loop */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var Q = 1e6;
  var $ = function (id) { return document.getElementById(id); };
  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  var states, index, prompts, deck = [], prompt = null, DATA;
  var svg = $('map'), mapWrap = $('mapWrap');
  var flip, statesG, marksG, pathById = {};
  var guessed = {};                     // name -> {score, color, views}
  var stats = { rounds: 0, total: 0, hist: [], uniq: { set: [], stack: 0 } }, pendingBonus = 0;
  var roundDone = false, lastPromptId = null, currentName = null;

  /* ---------- storage (convenience only; may be unavailable) ---------- */
  var KEY = 'offbeat:v1';
  function loadStats() { try { var s = JSON.parse(localStorage.getItem(KEY)); if (s && typeof s.rounds === 'number') { stats = s; if (!stats.hist) stats.hist = []; if (!stats.uniq) stats.uniq = { set: [], stack: 0 }; } } catch (e) {} }
  function saveStats() { try { localStorage.setItem(KEY, JSON.stringify(stats)); } catch (e) {} }

  /* ---------- helpers ---------- */
  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text != null) n.textContent = text;
    return n;
  }
  function sv(tag, attrs) {
    var n = document.createElementNS(NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  function fmtInt(n) { return Math.round(n).toLocaleString('en-US'); }
  function fmtMonth(yyyymm) {
    var m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return m[+yyyymm.slice(4, 6) - 1] + ' ' + yyyymm.slice(0, 4);
  }
  /* "*bold*" segments -> <strong>, built with DOM (no innerHTML) */
  function setRich(node, text) {
    node.textContent = '';
    text.split('*').forEach(function (part, i) {
      if (!part) return;
      if (i % 2) node.appendChild(el('strong', null, part)); else node.appendChild(document.createTextNode(part));
    });
  }

  /* ---------- map: view state ---------- */
  var WORLD, view = { cx: 0, cy: 0, w: 1 }, cw = 1, ch = 1, anim = null;
  function initWorld() {
    var px = Logic.project(180, 0)[0] * Q, yt = Logic.project(0, 84)[1] * Q, yb = Logic.project(0, -57)[1] * Q;
    WORLD = { x0: -px, x1: px, y0: yb, y1: yt, w: 2 * px, h: yt - yb, cx: 0, cy: (yt + yb) / 2 };
  }
  function measure() { var r = mapWrap.getBoundingClientRect(); cw = Math.max(1, r.width); ch = Math.max(1, r.height); }
  function clampView() {
    var wMax = Math.max(WORLD.w, WORLD.h * cw / ch), wMin = 2.5e4;
    view.w = Math.max(wMin, Math.min(wMax, view.w));
    var h = view.w * ch / cw;
    view.cx = view.w >= WORLD.w ? WORLD.cx : Math.max(WORLD.x0 + view.w / 2, Math.min(WORLD.x1 - view.w / 2, view.cx));
    view.cy = h >= WORLD.h ? WORLD.cy : Math.max(WORLD.y0 + h / 2, Math.min(WORLD.y1 - h / 2, view.cy));
  }
  function applyView() {
    var h = view.w * ch / cw;
    svg.setAttribute('viewBox', (view.cx - view.w / 2) + ' ' + (-(view.cy + h / 2)) + ' ' + view.w + ' ' + h);
    updateMarkers(); hideTip(); updateBevel();
  }
  function setView(v) { view.cx = v.cx; view.cy = v.cy; view.w = v.w; clampView(); applyView(); }
  var mapLocked = false, lockTimer = null;
  function lockMap(ms) { mapLocked = true; clearTimeout(lockTimer); lockTimer = setTimeout(function () { mapLocked = false; }, ms); }
  function unlockMap() { mapLocked = false; clearTimeout(lockTimer); }
  function cancelAnim() { if (anim) { cancelAnimationFrame(anim); anim = null; } }
  function flyTo(t, ms) {
    cancelAnim();
    if (reduceMotion) { setView(t); return; }
    var s = { cx: view.cx, cy: view.cy, w: view.w }, t0 = performance.now(); ms = ms || 850;
    function step(now) {
      var p = Math.min(1, (now - t0) / ms), e = p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      setView({ cx: s.cx + (t.cx - s.cx) * e, cy: s.cy + (t.cy - s.cy) * e,
                w: Math.exp(Math.log(s.w) + (Math.log(t.w) - Math.log(s.w)) * e) });
      anim = p < 1 ? requestAnimationFrame(step) : null;
    }
    anim = requestAnimationFrame(step);
  }
  function worldAt(px, py) {
    var r = mapWrap.getBoundingClientRect(), h = view.w * ch / cw;
    return { x: view.cx - view.w / 2 + (px - r.left) / cw * view.w, y: view.cy + h / 2 - (py - r.top) / ch * h };
  }
  function zoomAt(px, py, newW) {
    var r = mapWrap.getBoundingClientRect(), p = worldAt(px, py);
    view.w = newW; clampView();
    var h = view.w * ch / cw;
    view.cx = p.x - ((px - r.left) / cw - .5) * view.w;
    view.cy = p.y + ((py - r.top) / ch - .5) * h;
    clampView(); applyView();
  }
  function fitTarget(s) {
    var b = s.view, bw = b[2] - b[0], bh = b[3] - b[1];
    var minW = (s.markers && s.markers.length) ? 2.5e5 : 0.8e5;
    var w = Math.max(bw * 1.9, bh * 1.9 * cw / ch, minW);
    return { cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, w: w };
  }
  function resetView() { flyTo({ cx: WORLD.cx, cy: WORLD.cy, w: Math.max(WORLD.w, WORLD.h * cw / ch) }, 600); }

  /* ---------- map: build ---------- */
  var markerEls = [];
  function buildMap() {
    svg.textContent = '';
    svg.appendChild(sv('rect', { x: -1e8, y: -1e8, width: 2e8, height: 2e8, class: 'ocean' }));
    flip = sv('g', { transform: 'scale(1,-1)' });
    flip.appendChild(sv('path', { d: DATA.context, class: 'ctx' }));
    var defs = sv('defs'), gr = sv('linearGradient', { id: 'sheen', x1: 0, y1: 1, x2: 1, y2: 0 });
    [[0, '#fff', .2], [.4, '#fff', .03], [.6, '#000', .03], [1, '#000', .15]].forEach(function (st) { gr.appendChild(sv('stop', { offset: st[0], 'stop-color': st[1], 'stop-opacity': st[2] })); });
    defs.appendChild(gr);
    function lightFilter(id, kind) {
      var f = sv('filter', { id: id, x: '-6%', y: '-6%', width: '112%', height: '112%', 'color-interpolation-filters': 'sRGB' });
      f.appendChild(sv('feGaussianBlur', { 'in': 'SourceAlpha', stdDeviation: 1, result: 'b', 'class': 'bevblur' }));
      var lt = sv(kind === 'spec' ? 'feSpecularLighting' : 'feDiffuseLighting', kind === 'spec'
        ? { 'in': 'b', surfaceScale: 8, specularConstant: 1.2, specularExponent: 24, 'lighting-color': '#fff', result: 'l' }
        : { 'in': 'b', surfaceScale: 7, diffuseConstant: 1, 'lighting-color': '#fff', result: 'l' });
      lt.appendChild(sv('feDistantLight', { azimuth: 135, elevation: kind === 'spec' ? 45 : 40 })); f.appendChild(lt);
      f.appendChild(sv('feComposite', { 'in': 'l', in2: 'SourceAlpha', operator: 'in' })); defs.appendChild(f);
    }
    lightFilter('bevSpec', 'spec'); lightFilter('bevShade', 'diff'); svg.appendChild(defs);
    statesG = sv('g'); marksG = sv('g');
    states.forEach(function (s) {
      if (!s.playable) return;
      var p = sv('path', { d: s.d, class: 'st', 'data-name': s.name });
      statesG.appendChild(p); pathById[s.name] = p;
    });
    // overseas territories / island colonies: drawn under the mainland, always painted in their sovereign state's colour
    var terrG = sv('g'), terrEls = {};
    states.forEach(function (s) {
      if (!s.playable || !s.terr) return;
      var t = sv('path', { d: s.terr, class: 'terr', 'data-name': s.name }); terrG.appendChild(t); terrEls[s.name] = t;
    });
    flip.appendChild(terrG); flip.appendChild(statesG); flip.appendChild(marksG); svg.appendChild(flip);
    new MutationObserver(function (recs) {                           // mirror any fill / guessed change on a mainland path to its territories
      recs.forEach(function (m) {
        var t = m.target, e = terrEls[t.getAttribute && t.getAttribute('data-name')];
        if (!e || !t.classList.contains('st')) return;
        e.style.fill = t.style.fill; e.classList.toggle('guessed', t.classList.contains('guessed'));
      });
    }).observe(statesG, { attributes: true, subtree: true, attributeFilter: ['style', 'class'] });
  }
  var bevelEls = [];
  function updateBevel() {                                          // keep the bevel width ~constant in screen pixels as the map zooms
    if (!bevelEls.length) return;
    var sd = (2.2 * view.w / Math.max(1, mapWrap.clientWidth)).toFixed(1);
    svg.querySelectorAll('.bevblur').forEach(function (b) { b.setAttribute('stdDeviation', sd); });
  }
  function clearBevel() { bevelEls.forEach(function (e) { if (e.parentNode) e.parentNode.removeChild(e); }); bevelEls = []; }
  function addBevel(name) {                                         // lit rim + soft shading on the freshly picked country
    clearBevel(); var p = pathById[name]; if (!p) return;
    ['bevel-shade', 'bevel-spec'].forEach(function (cl) { var e = sv('path', { d: p.getAttribute('d'), class: cl }); statesG.appendChild(e); bevelEls.push(e); });
    updateBevel();
  }
  var sheenById = {};
  function addSheen(name) {                                         // gradient overlay that makes a picked country look subtly 3D
    var p = pathById[name]; if (!p) return;
    var sh = sheenById[name];
    if (!sh) { sh = sv('path', { d: p.getAttribute('d'), class: 'sheen' }); sheenById[name] = sh; }
    statesG.appendChild(sh);
  }
  function addMarkers(s, color, pulse) {
    (s.markers || []).forEach(function (m) {
      var c = sv('circle', { class: 'mk' + (pulse ? ' pulse' : ''), cx: m[0], cy: m[1], r: 1 });
      c.style.fill = color; c.setAttribute('data-name', s.name);
      marksG.appendChild(c); markerEls.push({ el: c, x: m[0], y: m[1], diag: m[2], name: s.name });
    });
    updateMarkers();
  }
  function updateMarkers() {
    if (!markerEls.length) return;
    var upx = view.w / cw;
    for (var i = 0; i < markerEls.length; i++) {
      var m = markerEls[i], small = m.diag / upx < 9;
      m.el.style.display = small ? '' : 'none';
      if (small) m.el.setAttribute('r', 6 * upx);
    }
  }

  /* ---------- map: interaction ---------- */
  var ptrs = new Map(), start = null, moved = false, downT = 0, pinch = null;
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function bindMap() {
    svg.addEventListener('pointerdown', function (e) {
      if (mapLocked) return;
      cancelAnim(); try { svg.setPointerCapture(e.pointerId); } catch (x) {}
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 1) { start = { x: e.clientX, y: e.clientY }; moved = false; downT = performance.now(); }
      if (ptrs.size === 2) { var a = Array.from(ptrs.values()); pinch = { d: dist(a[0], a[1]), w: view.w }; moved = true; }
    });
    svg.addEventListener('pointermove', function (e) {
      if (mapLocked) return;
      var p = ptrs.get(e.pointerId); if (!p) return;
      var dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (ptrs.size === 1) {
        if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) moved = true;
        if (moved) { var u = view.w / cw; view.cx -= dx * u; view.cy += dy * u; clampView(); applyView(); }
      } else if (ptrs.size === 2 && pinch) {
        var a = Array.from(ptrs.values()), d = dist(a[0], a[1]);
        if (d > 0) zoomAt((a[0].x + a[1].x) / 2, (a[0].y + a[1].y) / 2, pinch.w * pinch.d / d);
      }
    });
    function up(e) {
      var had = ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (had && e.type === 'pointerup' && !moved && ptrs.size === 0 && performance.now() - downT < 600) tap(e.clientX, e.clientY);
    }
    svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
    svg.addEventListener('wheel', function (e) {
      e.preventDefault(); if (mapLocked) return; cancelAnim();
      zoomAt(e.clientX, e.clientY, view.w * Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)));
    }, { passive: false });
    svg.addEventListener('dblclick', function (e) { if (mapLocked) return; zoomAt(e.clientX, e.clientY, view.w * 0.5); });
    $('zin').addEventListener('click', function () { if (mapLocked) return; cancelAnim(); var r = mapWrap.getBoundingClientRect(); zoomAt(r.left + cw / 2, r.top + ch / 2, view.w * 0.6); });
    $('zout').addEventListener('click', function () { if (mapLocked) return; cancelAnim(); var r = mapWrap.getBoundingClientRect(); zoomAt(r.left + cw / 2, r.top + ch / 2, view.w / 0.6); });
    $('zreset').addEventListener('click', function () { if (!mapLocked) resetView(); });
    window.addEventListener('resize', function () { measure(); clampView(); applyView(); });
  }
  var tipEl = $('tip');
  function hideTip() { tipEl.hidden = true; }
  function tap(x, y) {
    var t = document.elementFromPoint(x, y), n = t && t.getAttribute && t.getAttribute('data-name');
    var r = mapWrap.getBoundingClientRect();
    if (mode === 'ex') {
      var ke = n ? ex.order.indexOf(n) : -1; if (ke < 0) { hideTip(); return; }
      tipEl.textContent = n + ' · #' + (ke + 1);
    } else if (mode === 'nb') {
      var k = n ? nb.filled.indexOf(n) : -1; if (k < 0) { hideTip(); return; }
      tipEl.textContent = n + (k === 0 ? ' · your start' : ' · #' + (k + 1));
    } else {
    if (!n || !guessed[n]) { hideTip(); return; }
    var g = guessed[n];
    tipEl.textContent = n + ' · ' + g.score.toFixed(1) + ' pts · ' + fmtInt(g.views) + ' views';
    }
    tipEl.hidden = false;
    var tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    tipEl.style.left = Math.max(tw / 2 + 6, Math.min(cw - tw / 2 - 6, x - r.left)) + 'px';
    tipEl.style.top = Math.max(th * 1.3 + 6, y - r.top) + 'px';
  }

  /* ---------- game flow ---------- */
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function nextPrompt() {
    if (!deck.length) deck = shuffle(prompts.filter(function (q) { return !/^(has|not)-[a-z]$/.test(q.id) || Math.random() < 0.5; }));   // "contains / doesn't contain letter" prompts show half as often
    var p = deck.pop();
    if (p.id === lastPromptId && deck.length) { var q = deck.pop(); deck.unshift(p); p = q; }
    lastPromptId = p.id; return p;
  }
  function renderStat() { if (mode !== 'niche') return; $('stat').textContent = 'Round ' + (stats.rounds + (roundDone ? 0 : 1)) + ' · ' + (Math.round((stats.total - pendingBonus) * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' pts'; }
  function feedback(msg, err) { var f = $('feedback'); f.textContent = msg || ''; f.className = 'feedback' + (err ? ' err' : ''); }
  function newRound() {
    if (pendingBonus) { pendingBonus = 0; }
    prompt = nextPrompt(); roundDone = false; unlockMap(); clearGlow(); clearHints(); clearBevel();
    setRich($('prompt'), prompt.text);
    $('meta').textContent = prompt.N + ' countries qualify';
    feedback('');
    $('result').hidden = true; $('form').hidden = false; $('skip').hidden = false;
    $('guess').value = '';
    if (currentName && pathById[currentName]) pathById[currentName].classList.remove('current');
    markerEls.forEach(function (m) { m.el.classList.remove('pulse'); });
    renderStat();
    try { $('guess').focus({ preventScroll: true }); } catch (e) {}
  }
  function submit(ev) {
    if (ev) ev.preventDefault();
    if (roundDone && mode === 'niche') return;
    var raw = $('guess').value, r = Logic.resolve(raw, index);
    if (r.status === 'empty') return;
    Sfx.play('btn-submit');                                         // the submit press itself
    if (r.status === 'ambiguous') { setTimeout(function () { Sfx.play('disabled-blip'); }, 130); return feedback('“' + raw.trim() + '” could be ' + r.options.join(' or ') + ' — type which one.', true); }
    if (r.status === 'noshape') { setTimeout(function () { Sfx.play('disabled-blip'); }, 130); return feedback(r.state.name + ' is on Wikipedia’s list but isn’t playable here (the map has no separate shape for it).', true); }
    if (r.status === 'unknown') {
      var m = '“' + raw.trim() + '” isn’t a country on the list.';
      if (r.suggestions.length) m += ' Did you mean ' + r.suggestions.join(' or ') + '?';
      setTimeout(function () { Sfx.play('disabled-blip'); }, 130); return feedback(m, true);
    }
    var s = r.state;
    if (mode === 'nb') return nbTry(s, r.corrected && Logic.fold(raw) !== Logic.fold(s.name));
    if (mode === 'ex') return exTry(s, r.corrected && Logic.fold(raw) !== Logic.fold(s.name));
    if (!prompt.test(s)) {
      setTimeout(function () { Sfx.play('invalid-thunk'); }, 130);
      return feedback((r.corrected && Logic.fold(raw) !== Logic.fold(s.name) ? 'Read as ' + s.name + ' — ' : '') + s.name + ' is a country, but it ' + prompt.neg + '.', true);
    }
    success(s, r.corrected && Logic.fold(raw) !== Logic.fold(s.name) ? raw.trim() : null);
  }
  var pendingCombo = null;
  function success(s, readFrom) {
    roundDone = true; currentName = s.name;
    setTimeout(function () { Sfx.play('transition-glide'); }, 110);
    var sc = Logic.scoreFor(s, prompt.valid), color = Logic.scoreColor(sc.score);
    var uq = Logic.uniqStep(stats.uniq, s.name), combos = Logic.combosFor({ hist: stats.hist, uniqStack: uq.stack, name: s.name, score: sc.score, rank: sc.rank, views: s.views }), mult = combos.reduce(function (m, c) { return m * c.mult; }, 1), finalScore = sc.score * mult;
    pendingCombo = { combos: combos, raw: sc.score, final: finalScore };
    pendingBonus = finalScore - sc.score;
    stats.rounds += 1; stats.total += finalScore; stats.uniq = uq; stats.hist.push({ name: s.name, score: sc.score, top: sc.rank === 1 }); stats.hist = stats.hist.slice(-3); saveStats(); renderStat();
    guessed[s.name] = { score: sc.score, color: color, views: s.views };
    var p = pathById[s.name];
    p.style.fill = LIGHT_GRAY; p.classList.add('guessed', 'current'); statesG.appendChild(p); addSheen(s.name); addBevel(s.name);
    markerEls = markerEls.filter(function (m) { if (m.name === s.name) { marksG.removeChild(m.el); return false; } return true; });
    addMarkers(s, color, true);
    setCountryColor(s.name, LIGHT_GRAY, 0);
    flyTo(fitTarget(s));
    lockMap(850 + 4000);                                         // keep the map still for the fly-in + results animation (extended in countUp)
    screenFlash(color, sc.score);
    if (sc.score > 50) Sfx.play('whoosh-short', { rate: 1.1 });
    feedback('');
    showResult(s, sc, color, readFrom);
  }
  function showResult(s, sc, color, readFrom) {
    $('form').hidden = true; $('skip').hidden = true;
    var box = $('result'); box.textContent = ''; box.hidden = false;
    box.classList.remove('enter', 'flooded'); box.style.removeProperty('--fill'); box.style.removeProperty('--fg');
    box.classList.remove('enter'); void box.offsetWidth; box.classList.add('enter');
    var top = el('div', { class: 'top' });
    var score = el('span', { class: 'score' }, '0.0'); score.style.color = color; score.style.fontSize = (40 + Math.min(100, sc.score) * 0.26).toFixed(0) + 'px';   // rarer = bigger number
    var sbox = el('div', { class: 'scorebox' }); sbox.appendChild(score); sbox.appendChild(el('span', { class: 'pts' }, 'points'));
    top.appendChild(sbox);
    var cbox = el('div', { class: 'combos' });
    (pendingCombo ? pendingCombo.combos : []).forEach(function (c) {
      var chip = el('div', { class: 'chip', title: c.tip }); chip.appendChild(el('span', { class: 'cn' }, c.label)); chip.appendChild(el('span', { class: 'cm' }, '×' + c.mult));  chip.dataset.id = c.id;
      chip.hidden = true; cbox.appendChild(chip);
    });
    top.appendChild(cbox);
    box.appendChild(top); box.appendChild(el('p', { class: 'name' }, s.name));
    var months = DATA.meta.range;
    box.appendChild(el('p', { class: 'line' }, fmtInt(s.views) + ' Wikipedia views, ' + fmtMonth(months[0]) + ' – ' + fmtMonth(months[1])));
    box.appendChild(el('p', { class: 'line' }, '#' + sc.rank + ' most obscure of ' + sc.N + ' valid answers' + (sc.rank === 1 ? ' — the rarest possible' : sc.moreCommon === 0 ? ' — the most common answer' : '')));
    if (readFrom) box.appendChild(el('p', { class: 'note' }, 'Read “' + readFrom + '” as ' + s.name + '.'));
    var det = el('details'); det.appendChild(el('summary', null, 'All ' + sc.N + ' valid answers'));
    var ol = el('ol');
    prompt.valid.slice().sort(function (a, b) { return a.views - b.views; }).forEach(function (v) {
      var li = el('li', v === s ? { class: 'me' } : null);
      li.appendChild(el('span', null, v.name)); li.appendChild(el('span', null, Logic.scoreFor(v, prompt.valid).score.toFixed(1) + ' · ' + fmtInt(v.views)));
      ol.appendChild(li);
    });
    det.appendChild(ol); box.appendChild(det);
    var nx = el('button', { type: 'button', class: 'primary next' }, 'Next prompt'); nx.addEventListener('click', newRound);
    box.appendChild(nx);
    var kids = box.children;
    for (var k = 1; k < kids.length; k++) { kids[k].classList.add('rv'); kids[k].style.animationDelay = (0.12 + k * 0.1) + 's'; }
    countUp(box, score, sc.score, color, s.name);
    setTimeout(function () { try { nx.focus({ preventScroll: true }); } catch (e) {} }, 0);
  }



  /* ---------- combo multipliers: chips crash into the score box one by one ---------- */
  function comboLater(box, scoreEl, token, delay, instant) {
    var pc = pendingCombo; if (!pc || !pc.combos.length) { pendingBonus = 0; renderStat(); return; }
    var chips = [].slice.call(box.querySelectorAll('.chip')), sbox = box.querySelector('.scorebox'), fs0 = parseFloat(scoreEl.style.fontSize) || 40;
    function live() { return token === animToken && !box.hidden; }
    function setScore(v) { scoreEl.textContent = v.toFixed(1); }
    if (instant) {
      scoreEl.style.minWidth = ''; setScore(pc.final); scoreEl.style.fontSize = Math.min(88, fs0 * (1 + 0.1 * chips.length)).toFixed(0) + 'px';
      chips.forEach(function (c) { c.hidden = true; }); pendingBonus = 0; renderStat(); return;
    }
    var cur = pc.raw, i = 0;
    function intro() {
      chips.forEach(function (c, k) { c.hidden = false; c.style.visibility = 'visible'; c.animate([{ transform: 'translateX(40px) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 320, delay: k * 110, easing: 'cubic-bezier(.2,1.5,.4,1)', fill: 'backwards' }); });
      Sfx.play('popover-pop', { rate: 1.2, vol: 0.8 });
      setTimeout(next, 320 + chips.length * 110 + 350);
    }
    function next() {
      if (!live()) return;
      if (i >= chips.length) { pendingBonus = 0; renderStat(); return; }
      var chip = chips[i], mult = pc.combos[i].mult, from = cur, to = cur * mult, n = i; i++;
      var cr = chip.getBoundingClientRect(), sr = sbox.getBoundingClientRect();
      var dx = (sr.left + sr.width * 0.55) - (cr.left + cr.width / 2), dy = (sr.top + sr.height / 2) - (cr.top + cr.height / 2);
      Sfx.play('whoosh-short', { rate: 1.3 + n * 0.1, vol: 0.6 });
      var a = chip.animate([{ transform: 'none' }, { transform: 'translate(' + (dx * 0.08) + 'px,' + (dy * 0.08) + 'px) scale(1.12)', offset: 0.15 }, { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(.8)' }], { duration: 300, easing: 'cubic-bezier(.55,0,.85,.45)', fill: 'forwards' });
      a.onfinish = function () {
        if (!live()) return;
        chip.style.visibility = 'hidden'; cur = to;
        // impact: thud, bump, grow, count up
        Sfx.play('thock-3', { rate: 0.9 + n * 0.12, vol: 0.95 }); Sfx.play('pop-bubble', { rate: 1.0 + n * 0.15, vol: 0.7 });
        scoreEl.style.minWidth = ''; scoreEl.style.transition = 'font-size .28s cubic-bezier(.2,1.6,.4,1), text-shadow .3s';
        scoreEl.style.fontSize = Math.min(88, fs0 * (1 + 0.1 * (n + 1))).toFixed(1) + 'px';
        sbox.classList.remove('bam'); void sbox.offsetWidth; sbox.classList.add('bam');
        var t0 = performance.now(), D = 420;
        (function tw(now) { if (!live()) return; var p = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - p, 3); setScore(from + (to - from) * e); if (p < 1) requestAnimationFrame(tw); else setScore(to); })(t0);
        var ring = document.createElement('span'); ring.className = 'cring'; sbox.appendChild(ring); setTimeout(function () { if (ring.parentNode) ring.parentNode.removeChild(ring); }, 600);
        setTimeout(next, chips.length > 4 ? 430 : 720);
      };
    }
    setTimeout(function () { if (live()) intro(); }, delay);
  }

  /* ---------- "where were the other answers?" direction hints ---------- */
  var hintLayer = null, hintRaf = null, hintToken = 0;
  function hintsLater(cs, tk) { setTimeout(function () { if (tk === animToken && roundDone && currentName === cs) showHints(states.filter(function (q) { return q.name === cs; })[0]); }, 700); }
  var tinted = [];
  function tintStates(list) {
    list.forEach(function (it) {
      var p = pathById[it.st.name]; if (!p || guessed[it.st.name]) return;
      p.classList.add('tint'); p.style.fill = 'color-mix(in srgb, ' + it.col + ' 55%, var(--land))'; tinted.push(p);
    });
  }
  function untint() { var ps = tinted; tinted = []; ps.forEach(function (p) { if (!guessed[p.getAttribute('data-name')]) p.style.fill = ''; setTimeout(function () { p.classList.remove('tint'); }, 600); }); }
  function clearHints() { untint(); hintToken++; if (hintRaf) cancelAnimationFrame(hintRaf); hintRaf = null; if (hintLayer && hintLayer.parentNode) hintLayer.parentNode.removeChild(hintLayer); hintLayer = null; }
  function screenOf(st) {                                           // a state's main landmass centre on screen
    var r = mapWrap.getBoundingClientRect(), sc = r.width / view.w, b = st.view;
    return { x: (r.width / 2) + ((b[0] + b[2]) / 2 - view.cx) * sc, y: (r.height / 2) - ((b[1] + b[3]) / 2 - view.cy) * sc, w: r.width, h: r.height };
  }
  function showHints(chosen) {
    clearHints();
    var scored = prompt.valid.map(function (v) { return { st: v, sc: Logic.scoreFor(v, prompt.valid).score }; });
    var hi = scored.reduce(function (a, b) { return b.sc > a.sc ? b : a; }), lo = scored.reduce(function (a, b) { return b.sc < a.sc ? b : a; });
    var mid = scored.reduce(function (a, b) { return Math.abs(b.sc - 50) < Math.abs(a.sc - 50) ? b : a; });
    var picks = [[hi, 'Rarest'], [mid, 'Near 50'], [lo, 'Most common']], seen = {};
    picks = picks.filter(function (p) { if (p[0].st === chosen || seen[p[0].st.name]) return false; seen[p[0].st.name] = 1; return true; });
    if (!picks.length) return;
    var tok = hintToken; hintLayer = document.createElement('div'); hintLayer.className = 'hints'; mapWrap.appendChild(hintLayer);
    var items = picks.map(function (p) {
      var col = Logic.scoreColor(p[0].sc), e = document.createElement('div'); e.className = 'hint'; e.style.setProperty('--c', col);
      var ic = document.createElement('span'); ic.className = 'hi'; e.appendChild(ic);
      var lb = document.createElement('span'); lb.className = 'hl'; lb.textContent = p[1] + ' · ' + p[0].st.name + ' · ' + p[0].sc.toFixed(0); e.appendChild(lb);
      hintLayer.appendChild(e); return { e: e, ic: ic, st: p[0].st, col: col };
    });
    tintStates(items);
    var t0 = performance.now(), TOTAL = 16000;
    function tick(now) {
      if (tok !== hintToken) return;
      var age = now - t0; if (age > TOTAL) { clearHints(); return; }
      hintLayer.style.opacity = age < 350 ? age / 350 : age > TOTAL - 900 ? Math.max(0, (TOTAL - age) / 900) : 1;
      items.forEach(function (it) {
        var o = screenOf(it.st), pad = 26, inside = o.x > pad && o.x < o.w - pad && o.y > pad && o.y < o.h - pad, x = o.x, y = o.y, ang = 0;
        if (inside) { it.e.className = 'hint on'; }
        else {
          var dx = o.x - o.w / 2, dy = o.y - o.h / 2, k = Math.min((o.w / 2 - pad) / Math.abs(dx || 1e-6), (o.h / 2 - pad) / Math.abs(dy || 1e-6));
          x = o.w / 2 + dx * k; y = o.h / 2 + dy * k; ang = Math.atan2(dy, dx) * 180 / Math.PI; it.e.className = 'hint off';
        }
        it.e.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
        it.ic.style.transform = inside ? '' : 'rotate(' + ang.toFixed(1) + 'deg)';
        it.e.classList.toggle('left', x > o.w * 0.62); it.e.classList.toggle('right', x < o.w * 0.38);
      });
      hintRaf = requestAnimationFrame(tick);
    }
    hintRaf = requestAnimationFrame(tick);
  }

  /* ---------- glow helpers ---------- */
  function rgba(color, al) { return color.replace('rgb(', 'rgba(').replace(')', ',' + al.toFixed(2) + ')'); }
  function glowShadow(color, score) {                              // subtle always, stronger past 50
    var k = score / 100, strong = Math.max(0, (score - 50) / 50);
    var s = '0 0 ' + (4 + k * 8).toFixed(1) + 'px ' + rgba(color, 0.22 + 0.2 * k);
    if (strong > 0) s += ', 0 0 ' + (10 + strong * 16).toFixed(1) + 'px ' + rgba(color, 0.25 + 0.4 * strong);
    return s;
  }
  function setCountryGlow(name, color, score) {
    var r = 3 + score * 0.07, f = 'drop-shadow(0 1px 1.2px rgba(0,0,0,.3)) drop-shadow(0 0 ' + r.toFixed(1) + 'px ' + color + ')' + (score > 50 ? ' drop-shadow(0 0 ' + (r * 2).toFixed(1) + 'px ' + rgba(color, 0.7) + ')' : '');
    var p = pathById[name]; if (p) p.style.filter = f;
    markerEls.forEach(function (m) { if (m.name === name) m.el.style.filter = f; });
  }
  function setCountryColor(name, col, score) {
    var p = pathById[name]; if (p) p.style.fill = col;
    markerEls.forEach(function (m) { if (m.name === name) m.el.style.fill = col; });
    setCountryGlow(name, col, score);
  }
  function clearGlow() {
    Object.keys(pathById).forEach(function (n) { if (pathById[n].style.filter) pathById[n].style.filter = ''; });
    markerEls.forEach(function (m) { if (m.el.style.filter) m.el.style.filter = ''; });
  }
  function setGlow(scoreEl, name, color, score) { scoreEl.style.textShadow = glowShadow(color, score); setCountryGlow(name, color, score); }

  /* ---------- full-screen flash on submit + edge sparkles (4-point >50, 5-point >75) ---------- */
  var SVGNS = 'http://www.w3.org/2000/svg';
  function starSvg(points, color) {
    var s = document.createElementNS(SVGNS, 'svg'); s.setAttribute('viewBox', '-12 -12 24 24'); s.setAttribute('width', '100%'); s.setAttribute('height', '100%');
    var pts = [], n = points * 2, outer = 11, inner = points === 4 ? 3.2 : 4.6;
    for (var k = 0; k < n; k++) { var ang = -Math.PI / 2 + k * Math.PI / points, r = k % 2 ? inner : outer; pts.push((Math.cos(ang) * r).toFixed(2) + ',' + (Math.sin(ang) * r).toFixed(2)); }
    var poly = document.createElementNS(SVGNS, 'polygon'); poly.setAttribute('points', pts.join(' ')); poly.setAttribute('fill', color);
    poly.setAttribute('stroke', 'rgba(255,255,255,.9)'); poly.setAttribute('stroke-width', '0.8'); poly.setAttribute('stroke-linejoin', 'round');
    s.appendChild(poly); return s;
  }
  function screenFlash(color, score) {
    if (reduceMotion) return;
    var f = document.createElement('div'); f.className = 'flash';
    f.style.background = 'radial-gradient(ellipse at 50% 45%, ' + rgba(color, 0.55) + ' 0%, ' + rgba(color, 0.85) + ' 100%)';
    document.body.appendChild(f); setTimeout(function () { if (f.parentNode) f.parentNode.removeChild(f); }, 560);
    if (score <= 50) return;
    var points = score > 75 ? 5 : 4, n = score > 75 ? 22 : 16, W = window.innerWidth, H = window.innerHeight, m = 16;
    for (var i = 0; i < n; i++) {
      var sp = document.createElement('span'); sp.className = 'spark';
      var side = Math.floor(Math.random() * 4), x, y;                 // somewhere along the screen border
      if (side < 2) { x = m + Math.random() * (W - 2 * m); y = side === 0 ? m : H - m; }
      else { y = m + Math.random() * (H - 2 * m); x = side === 2 ? m : W - m; }
      var sz = 16 + Math.random() * 18;
      sp.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:' + sz + 'px;height:' + sz + 'px;animation-delay:' + (Math.random() * 0.25).toFixed(2) + 's;filter:drop-shadow(0 0 5px ' + color + ')';
      sp.appendChild(starSvg(points, color));
      document.body.appendChild(sp);
      (function (sp) { setTimeout(function () { if (sp.parentNode) sp.parentNode.removeChild(sp); }, 800); })(sp);
    }
  }

  /* ---------- result sequence ----------
     1. fly-in, country light gray   2. country climbs gray -> rarity colour while dots pop up around it (more dots = rarer)
     3. dots stream into the score, which fills up and snaps to the rarity colour   4. ring (>50) / confetti + ring (>75) */
  var animToken = 0, LIGHT_GRAY = 'rgb(204,208,216)';
  function parseRgb(c) { var m = c.match(/\d+/g); return [+m[0], +m[1], +m[2]]; }
  function shade(c, k) {                                         // k>0 lighten towards white, k<0 darken towards black
    var t = k > 0 ? 255 : 0, f = Math.abs(k);
    return 'rgb(' + c.map(function (v) { return Math.round(v + (t - v) * f); }).join(',') + ')';
  }
  function drawDot(ctx, x, y, r, col, alpha) {                   // 2D dot: subtle gradient for dimension + clear edge stroke (no glow)
    var c = parseRgb(col);
    ctx.save(); ctx.globalAlpha = alpha;
    var g = ctx.createLinearGradient(x - r * 0.7, y - r * 0.9, x + r * 0.7, y + r * 0.9);
    g.addColorStop(0, shade(c, 0.32)); g.addColorStop(0.55, col); g.addColorStop(1, shade(c, -0.22));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.16); ctx.strokeStyle = shade(c, -0.45); ctx.stroke();
    ctx.restore();
  }
  function confettiSound(later) {                                   // party-popper pop, then paper crinkles that thin out (layered from library sounds)
    Sfx.play('pop-bubble', { rate: 0.8, vol: 1 }); later(40, 'popover-pop', { rate: 0.7, vol: 0.9 });
    [0, 110, 230, 380, 560, 780].forEach(function (ms, k) { later(60 + ms, 'trash-crumple', { rate: 1.6 + Math.random() * 0.5, vol: 0.6 - k * 0.07 }); });
    [150, 330, 520, 700].forEach(function (ms) { later(ms, 'coin-collect', { rate: 1.9 + Math.random() * 0.4, vol: 0.28 }); });   // tiny glitter tinkles
  }
  function finishSound(t) {                                        // thock + creamy hits from the user's recordings; rarer = higher-pitched and more layered
    function later(ms, id, o) { setTimeout(function () { Sfx.play(id, o); }, ms); }
    if (t > 75) {
      Sfx.play('thock-5', { rate: 1.1 }); later(70, 'thock-6', { rate: 1.05 });
      [1.2, 1.4, 1.6, 1.85].forEach(function (r, k) { later(150 + k * 65, 'creamy', { rate: r, vol: 0.85 }); });   // rising sparkle of key presses
      later(430, 'thock-6', { rate: 1.3, vol: 1 });
      confettiSound(later);
    } else if (t > 50) { Sfx.play('thock-4', { rate: 1.05 }); later(80, 'thock-7', { rate: 1.05 }); later(170, 'creamy', { rate: 1.45, vol: 0.8 }); }
    else if (t > 25) { Sfx.play('thock-3'); later(90, 'creamy', { rate: 1.2, vol: 0.7 }); }
    else Sfx.play('thock-1', { rate: 1.05 });
  }
  function floodResult(box, scoreEl, color, T, instant) {
    var c = parseRgb(color), lum = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2], fg = lum > 150 ? '#15181f' : '#ffffff';
    box.style.setProperty('--fill', color); box.style.setProperty('--fg', fg);
    var fl = document.createElement('div'); fl.className = 'flood';
    var br = box.getBoundingClientRect(), ox = T ? T.x - br.left : 60, oy = T ? T.y - br.top : 30;
    fl.style.background = color;
    fl.style.clipPath = instant ? 'circle(150% at ' + ox + 'px ' + oy + 'px)' : 'circle(0px at ' + ox + 'px ' + oy + 'px)';
    box.insertBefore(fl, box.firstChild);
    if (!instant) { void fl.offsetWidth; fl.style.transition = 'clip-path .75s cubic-bezier(.2,.7,.2,1)'; fl.style.clipPath = 'circle(150% at ' + ox + 'px ' + oy + 'px)'; }
    box.classList.add('flooded'); if (instant) box.classList.add('instant');
    scoreEl.style.color = fg; scoreEl.style.textShadow = lum > 150 ? 'none' : '0 1px 10px rgba(0,0,0,.25)';
  }
  function countUp(box, scoreEl, target, color, name) {
    var token = ++animToken;
    if (reduceMotion || target <= 0.05) { scoreEl.textContent = target.toFixed(1); setGlow(scoreEl, name, color, Math.min(100, target)); floodResult(box, scoreEl, color, null, true); finishSound(target); hintsLater(name, token); comboLater(box, scoreEl, token, 0, true); return; }
    var START_DELAY = 880;                                         // wait for the zoom-in to finish
    var scoreFull = target.toFixed(1);
    scoreEl.style.minWidth = ''; scoreEl.textContent = scoreFull; scoreEl.style.minWidth = scoreEl.getBoundingClientRect().width + 'px';
    scoreEl.textContent = '0.0'; scoreEl.style.color = Logic.scoreColor(0); scoreEl.style.textShadow = 'none';
    setCountryColor(name, LIGHT_GRAY, 0);
    var vis = Math.min(target, 100);                              // scores can exceed 100 (rank 1 = 200); visuals scale up to 100
    var dA = 900 + vis * 8, hold = 250, dB = 800 + vis * 6, tB0 = dA + hold;
    lockMap(START_DELAY + tB0 + dB + (target > 75 ? 2600 : 1400));
    var nDots = Math.round(6 + vis * 1.4), DOT_R = 3 + vis * 0.04;   // every dot is the same size; rarer answers get bigger dots
    var dpr = Math.min(2, window.devicePixelRatio || 1), W = window.innerWidth, H = window.innerHeight;
    var cv = document.createElement('canvas'); cv.className = 'fx';
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    document.body.appendChild(cv);
    var ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    var pathEl = pathById[name];
    function dest() { var r = scoreEl.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
    var geo = null;
    function countryGeo() {                                         // country's on-screen box, clipped to the map
      var mr = mapWrap.getBoundingClientRect(), r = pathEl.getBoundingClientRect();
      var x0 = Math.max(r.left, mr.left), x1 = Math.min(r.right, mr.right), y0 = Math.max(r.top, mr.top), y1 = Math.min(r.bottom, mr.bottom);
      if (x1 < x0 || y1 < y0) { x0 = x1 = mr.left + mr.width / 2; y0 = y1 = mr.top + mr.height / 2; }
      return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: Math.max(10, (x1 - x0) / 2), ry: Math.max(10, (y1 - y0) / 2), mr: mr, pts: insidePoints(mr) };
    }
    function insidePoints(mr) {                                     // random on-screen points that lie inside the country's fill
      var out = [];
      try {
        var bb = pathEl.getBBox(), m = pathEl.getScreenCTM(), svg = pathEl.ownerSVGElement;
        if (!bb || !m || !svg || !bb.width || !bb.height) return out;
        for (var n = 0; n < 300 && out.length < 40; n++) {
          var pt = svg.createSVGPoint(); pt.x = bb.x + Math.random() * bb.width; pt.y = bb.y + Math.random() * bb.height;
          if (!pathEl.isPointInFill(pt)) continue;
          var sp = pt.matrixTransform(m);
          if (sp.x > mr.left + 8 && sp.x < mr.right - 8 && sp.y > mr.top + 8 && sp.y < mr.bottom - 8) out.push({ x: sp.x, y: sp.y });
        }
      } catch (e) {}
      return out;
    }
    var dots = [];
    for (var i = 0; i < nDots; i++) {
      dots.push({ spawn: Math.pow(i / nDots, 0.9) * dA * 0.95, fly: tB0 + Math.random() * dB * 0.72, life: 600 + Math.random() * 300,
                  r: DOT_R, bend: (Math.random() - 0.5) * 90, ph: Math.random() * 6.28, x: null, y: null, col: null, done: false });
    }
    var tickN = 0, tickMax = Math.round(target / 3);
    function tickSound(frac) { Sfx.play('creamy', { rate: (0.85 + 0.5 * frac) * (1 + vis / 300), vol: tickMax > 20 ? 0.8 : 0.95 }); }   // rises as the number fills, higher for rarer answers
    var sbox = box.querySelector('.scorebox'), kick = 0, lastArr = 0;
    var arrived = 0, disp = 0, start = null, finished = false, finishT = 0, confetti = null;
    function ease(p) { return p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; }
    function clean() { if (cv.parentNode) cv.parentNode.removeChild(cv); }
    function makeConfetti(T) {
      var pal = [color, 'rgb(242,188,52)', 'rgb(255,255,255)', 'rgb(142,88,206)', 'rgb(58,128,222)', 'rgb(226,58,62)', 'rgb(72,176,108)'], out = [];
      for (var k = 0; k < 90; k++) {
        var ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.6, sp = 180 + Math.random() * 420;
        out.push({ x: T.x, y: T.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, w: 4 + Math.random() * 5, h: 7 + Math.random() * 6,
                   rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 14, col: pal[k % pal.length] });
      }
      return out;
    }
    var last = null;
    function frame(ts) {
      if (token !== animToken || box.hidden) { clean(); return; }
      if (start === null) start = ts + START_DELAY;
      var t = ts - start, dt = last === null ? 16 : Math.min(50, ts - last); last = ts;
      if (t < 0) { requestAnimationFrame(frame); return; }
      if (!geo) geo = countryGeo();
      var T = dest();
      ctx.clearRect(0, 0, W, H);
      // country colour climbs through the ramp as dots appear
      var a = Math.min(1, t / dA), cur = vis * ease(a), col = Logic.scoreColor(cur);
      if (t < dA + 40) setCountryColor(name, col, cur);
      // dots
      var live = 0;
      dots.forEach(function (d) {
        if (d.done) return;
        if (t < d.spawn) { live++; return; }
        live++;
        if (d.x === null) {                                         // pops up somewhere around the country
          var tk = ['thock-1', 'thock-2', 'thock-3', 'thock-7', 'thock-6'], ti = Math.min(4, Math.floor(vis / 25) + (Math.random() < 0.5 ? 0 : 1));
          Sfx.play(tk[ti], { rate: (0.95 + Math.random() * 0.12) * (1 + vis / 400), vol: 0.75, gap: 40 });   // rarer answers: higher-pitched thocks
          var fresh = insidePoints(geo.mr);                             // re-sample with the map's current position
          if (fresh.length) geo.pts = fresh;
          if (geo.pts.length) {                                     // spread dots out: best of several random spots = farthest from the dots already placed
            var best = null, bd = -1;
            for (var ci = 0; ci < 14; ci++) {
              var cp = geo.pts[Math.floor(Math.random() * geo.pts.length)], md = 1e9;
              dots.forEach(function (o) { if (o.x !== null) md = Math.min(md, Math.hypot(o.x - cp.x, o.y - cp.y)); });
              if (md > bd) { bd = md; best = cp; }
            }
            d.x = best.x; d.y = best.y;
          }
          else {                                                    // markers / tiny states: ring around them
          var ang = Math.random() * 6.2832, k = 0.85 + Math.random() * 0.55;
          d.x = geo.cx + Math.cos(ang) * (geo.rx * k + 14); d.y = geo.cy + Math.sin(ang) * (geo.ry * k + 14);
          d.x = Math.max(geo.mr.left + 8, Math.min(geo.mr.right - 8, d.x)); d.y = Math.max(geo.mr.top + 8, Math.min(geo.mr.bottom - 8, d.y));
          }
        }
        if (t < d.fly) {
          var pu = Math.min(1, (t - d.spawn) / 240), pop = 1 + 1.7 * Math.pow(pu - 1, 3) + 0.7 * Math.pow(pu - 1, 2);   // easeOutBack
          var bx = d.x + Math.sin(t / 380 + d.ph) * 3, by = d.y + Math.cos(t / 440 + d.ph) * 3;
          drawDot(ctx, bx, by, d.r * Math.max(0, pop), col, Math.min(1, pu * 3));
          d.hx = bx; d.hy = by; return;
        }
        var u = (t - d.fly) / d.life;
        if (u >= 1) { d.done = true; arrived++; return; }
        var sx = d.hx === undefined ? d.x : d.hx, sy = d.hy === undefined ? d.y : d.hy, m = u * u;
        var dx = T.x - sx, dy = T.y - sy, len = Math.hypot(dx, dy) || 1, bd = d.bend * Math.sin(Math.PI * m);
        drawDot(ctx, sx + dx * m + (-dy / len) * bd, sy + dy * m + (dx / len) * bd, d.r * (u > 0.88 ? (1 - u) / 0.12 : 1), col, 1);
      });
      if (arrived > lastArr) { kick = Math.min(1, kick + 0.4 * (arrived - lastArr)); lastArr = arrived; }
      kick *= Math.pow(0.004, dt / 1000);
      if (sbox) sbox.style.transform = kick > 0.01 ? 'translateY(' + (-6 * kick).toFixed(2) + 'px) scale(' + (1 + 0.08 * kick).toFixed(3) + ')' : '';
      // score fills as dots arrive, snapping from the gray 0 colour to the rarity colour
      if (arrived > 0 && !finished) {
        if (scoreEl.style.color !== color) scoreEl.style.color = color;
        disp += (target * arrived / nDots - disp) * Math.min(1, dt / 90);
        scoreEl.textContent = disp.toFixed(1); scoreEl.style.textShadow = glowShadow(color, Math.min(100, disp));
        while (tickN < tickMax && disp >= (tickN + 1) * 3) { tickN++; tickSound(tickN / tickMax); }          // one click per point as the number climbs
      }
      if (!finished && arrived >= nDots) {
        finished = true; finishT = t; if (sbox) sbox.style.transform = '';
        comboLater(box, scoreEl, token, 0, false);
        for (var rt = tickN; rt < tickMax && rt - tickN < 12; rt++) setTimeout(tickSound.bind(null, (rt + 1) / tickMax), (rt - tickN) * 30);
        scoreEl.textContent = scoreFull; scoreEl.style.color = color; scoreEl.style.textShadow = glowShadow(color, vis);
        setCountryColor(name, color, vis); scoreEl.classList.add('pop'); floodResult(box, scoreEl, color, T, false); finishSound(target); hintsLater(name, token);
        if (target > 50) {
          var br = box.getBoundingClientRect(), w = 54, rings = target > 75 ? 2 : 1;
          for (var q = 0; q < rings; q++) {
            var ring = document.createElement('span'); ring.className = 'ring';
            ring.style.cssText = 'width:' + w + 'px;height:' + w + 'px;border-color:' + color + ';left:' + (T.x - br.left - w / 2) + 'px;top:' + (T.y - br.top - w / 2) + 'px;animation-delay:' + (q * 0.18) + 's';
            box.appendChild(ring); (function (r) { setTimeout(function () { if (r.parentNode) r.parentNode.removeChild(r); }, 1300); })(ring);
          }
        }
        if (target > 75) confetti = makeConfetti(T);
      }
      if (confetti) {
        var s = dt / 1000, alive = 0;
        confetti.forEach(function (c) {
          c.vy += 900 * s; c.vx *= 0.992; c.x += c.vx * s; c.y += c.vy * s; c.rot += c.vr * s;
          var life = (t - finishT) / 1900; if (life >= 1 || c.y > H + 20) return; alive++;
          ctx.save(); ctx.globalAlpha = life > 0.7 ? (1 - life) / 0.3 : 1; ctx.translate(c.x, c.y); ctx.rotate(c.rot);
          ctx.fillStyle = c.col; ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h); ctx.restore();
        });
        if (!alive) confetti = null;
      }
      if (!finished || confetti) requestAnimationFrame(frame); else clean();
    }
    requestAnimationFrame(frame);
  }

  /* ---------- about / wiring ---------- */
  function bindUI() {
    $('form').addEventListener('submit', submit);
    $('skip').addEventListener('click', newRound);
    $('nbHint').addEventListener('click', nbHint);
    $('nbNew').addEventListener('click', nbNewGame);
    var modes = $('modes');
    function openModes(v) { modes.hidden = !v; $('modesBtn').setAttribute('aria-expanded', String(v)); }
    $('modesBtn').addEventListener('click', function () { openModes(modes.hidden); });
    modes.addEventListener('click', function (e) {
      var c = e.target.closest && e.target.closest('.modecard');
      if (c) { openModes(false); if (c.getAttribute('data-mode') !== mode) setMode(c.getAttribute('data-mode')); return; }
      if (e.target === modes || e.target.id === 'modesClose') openModes(false);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') openModes(false); });
    var about = $('about');
    function openAbout(v) { about.hidden = !v; $('infoBtn').setAttribute('aria-expanded', String(v)); }
    Sfx.preload();
    document.addEventListener('pointerdown', function (e) {
      var b = e.target.closest && e.target.closest('button'); if (!b || b.disabled || b.id === 'submit' || b.id === 'sfxBtn') return;
      if (b.classList.contains('next')) Sfx.play('btn-next');
      else Sfx.play('btn-misc');                                  // skip, zoom, info, close, etc.
    });
    $('guess').addEventListener('input', function () { Sfx.play('creamy', { rate: 0.92 + Math.random() * 0.2, vol: 0.85, gap: 30 }); });
    var sb = $('sfxBtn');
    function paintSfx() { sb.setAttribute('aria-pressed', String(Sfx.isMuted())); sb.setAttribute('aria-label', Sfx.isMuted() ? 'Unmute sound effects' : 'Mute sound effects'); sb.classList.toggle('off', Sfx.isMuted()); }
    sb.addEventListener('click', function () { var m = Sfx.toggle(); paintSfx(); if (!m) Sfx.play('btn-misc'); });
    paintSfx();
    $('infoBtn').addEventListener('click', function () { openAbout(about.hidden); });
    $('aboutClose').addEventListener('click', function () { openAbout(false); });
    about.addEventListener('click', function (e) { if (e.target === about) openAbout(false); });
    $('resetScore').addEventListener('click', function () { stats = { rounds: 0, total: 0, hist: [], uniq: { set: [], stack: 0 } }; pendingBonus = 0; saveStats(); renderStat(); openAbout(false); });
    var r = DATA.meta.range;
    $('aboutData').textContent = 'Pageview snapshot: English Wikipedia, ' + fmtMonth(r[0]) + ' – ' + fmtMonth(r[1]) + ' (12 months), human traffic, fetched ' + DATA.meta.fetched + '. News spikes are included.';
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') openAbout(false); });
  }


  /* ================= game modes ================= */
  var MODE_KEY = 'offbeat:mode', mode = 'niche', byName = {};
  try { var sm = localStorage.getItem(MODE_KEY); if (sm === 'nb' || sm === 'ex') mode = sm; } catch (e) {}
  var MODES = { niche: 'Niche Picker', nb: 'Neighbours', ex: 'Explore' };
  function clearPaint() {                                            // wipe every colour / marker / effect off the map
    animToken++; clearGlow(); clearHints(); clearBevel(); nbClearHint();
    Object.keys(pathById).forEach(function (n) {
      var p = pathById[n]; p.style.fill = ''; p.style.filter = '';
      p.classList.remove('guessed', 'current', 'tint', 'nbfill', 'nbstart', 'nbpop', 'nbhint');
    });
    Object.keys(sheenById).forEach(function (n) { var e = sheenById[n]; if (e.parentNode) e.parentNode.removeChild(e); });
    markerEls.forEach(function (m) { if (m.el.parentNode) m.el.parentNode.removeChild(m.el); }); markerEls = [];
    var fx = document.querySelector('canvas.fx'); if (fx) fx.getContext('2d').clearRect(0, 0, fx.width, fx.height);
    hideTip(); feedback('');
  }
  function paintNiche() {
    Object.keys(guessed).forEach(function (n) {
      var g = guessed[n], p = pathById[n]; if (!p) return;
      p.style.fill = g.color; p.classList.add('guessed'); statesG.appendChild(p); addSheen(n); addMarkers(byName[n], g.color, false);
    });
  }
  function setMode(m, first) {
    mode = m; try { localStorage.setItem(MODE_KEY, m); } catch (e) {}
    document.body.classList.toggle('nb', m !== 'niche'); document.body.classList.toggle('ex', m === 'ex');
    $('modesBtn').firstChild.textContent = MODES[m] + ' ';
    [].forEach.call(document.querySelectorAll('.modecard'), function (b) { b.classList.toggle('on', b.getAttribute('data-mode') === m); });
    clearPaint(); unlockMap(); roundDone = false;
    $('result').hidden = true; $('form').hidden = false;
    if (m === 'nb') nbStart(!first);
    else if (m === 'ex') exStart(!first);
    else { paintNiche(); newRound(); if (!first) resetView(); }
  }

  /* ================= Neighbours ================= */
  var NBR = {}, NB_KEY = 'offbeat:nb:v1', nb = { filled: [], wrong: 0, hints: 0 }, nbArmed = 0;
  var NB_START = 'rgb(242,188,52)', NB_FILL = 'rgb(72,176,108)', NB_GHOST = 'rgb(120,128,140)';
  function nbLoad() { try { var s = JSON.parse(localStorage.getItem(NB_KEY)); if (s && s.filled) nb = s; } catch (e) {} nb.filled = nb.filled.filter(function (n) { return pathById[n]; }); }
  function nbSave() { try { localStorage.setItem(NB_KEY, JSON.stringify(nb)); } catch (e) {} }
  function nbTotal() { return Object.keys(pathById).length; }
  function nbHas(n) { return nb.filled.indexOf(n) >= 0; }
  function nbFrontier() {
    var f = {};
    nb.filled.forEach(function (n) { (NBR[n] || []).forEach(function (e) { if (!nbHas(e[0])) f[e[0]] = 1; }); });
    return Object.keys(f);
  }
  function nbColor(n) { return nb.filled[0] === n ? NB_START : NB_FILL; }
  function nbPaint(n, pulse) {
    var p = pathById[n]; if (!p) return;
    p.style.fill = nbColor(n); p.classList.add('guessed', 'nbfill'); if (nb.filled[0] === n) p.classList.add('nbstart');
    statesG.appendChild(p); addSheen(n);
    markerEls = markerEls.filter(function (m) { if (m.name === n) { if (m.el.parentNode) m.el.parentNode.removeChild(m.el); return false; } return true; });
    addMarkers(byName[n], nbColor(n), pulse);
  }
  function nbGhosts() {                                              // grey dots for tiny countries that aren't filled yet, so islands can be found
    states.forEach(function (s) {
      if (!s.playable || (mode === 'ex' ? exHas(s.name) : nbHas(s.name)) || !(s.markers && s.markers.length)) return;
      addMarkers(s, NB_GHOST, false);
      markerEls.forEach(function (m) { if (m.name === s.name) m.el.classList.add('ghost'); });
    });
  }
  function nbStart(fly) {
    nbLoad(); nbGhosts();
    nb.filled.forEach(function (n) { nbPaint(n, false); });
    var last = nb.filled[nb.filled.length - 1];
    if (last) { pathById[last].classList.add('current'); addBevel(last); }
    nbRender();
    if (fly) { if (last) flyTo(nbView(byName[last])); else resetView(); }
    try { $('guess').focus({ preventScroll: true }); } catch (e) {}
  }
  function nbView(s) { return fitTarget(s); }
  function nbRender(msg) {
    var k = nb.filled.length, T = nbTotal(), fr = k ? nbFrontier().length : T;
    $('nbNew').textContent = 'New game';
    nbArmed = 0;
    if (k >= T) {
      setRich($('prompt'), 'You filled *the whole world*!');
      $('meta').textContent = T + ' countries · ' + nb.wrong + ' wrong guess' + (nb.wrong === 1 ? '' : 'es') + ' · ' + nb.hints + ' hint' + (nb.hints === 1 ? '' : 's');
      $('form').hidden = true; $('nbHint').hidden = true;
    } else if (!k) {
      setRich($('prompt'), 'Pick *any country* to start');
      $('meta').textContent = 'Then grow your territory one neighbour at a time';
      $('form').hidden = false; $('nbHint').hidden = true;
    } else {
      setRich($('prompt'), 'Name a country that *borders your territory*');
      $('meta').textContent = k + ' of ' + T + ' filled · ' + fr + ' neighbour' + (fr === 1 ? '' : 's') + ' available';
      $('form').hidden = false; $('nbHint').hidden = false;
    }
    $('stat').textContent = k + ' / ' + T + ' filled';
    if (msg) feedback(msg);
  }
  function nbTry(s, corrected) {
    var pre = corrected ? 'Read as ' + s.name + ' — ' : '';
    if (nbHas(s.name)) { setTimeout(function () { Sfx.play('disabled-blip'); }, 130); return feedback(pre + s.name + ' is already in your territory.', true); }
    if (nb.filled.length && nbFrontier().indexOf(s.name) < 0) {
      nb.wrong++; nbSave(); setTimeout(function () { Sfx.play('invalid-thunk'); }, 130);
      return feedback(pre + s.name + ' doesn’t border your territory yet.', true);
    }
    nbFill(s);
  }
  function nbFill(s) {
    var before = nb.filled.length ? nbFrontier().length : 0, prev = nb.filled[nb.filled.length - 1];
    nb.filled.push(s.name); nbSave(); nbClearHint();
    if (prev && pathById[prev]) pathById[prev].classList.remove('current');
    nbPaint(s.name, true);
    var p = pathById[s.name]; p.classList.add('current'); addBevel(s.name);
    p.classList.remove('nbpop'); void p.getBoundingClientRect(); p.classList.add('nbpop');
    Sfx.play('thock-3', { rate: 1.05, vol: 0.9 }); setTimeout(function () { Sfx.play('pop-bubble', { rate: 1.1, vol: 0.7 }); }, 70);
    flyTo(nbView(s), 700);
    $('guess').value = '';
    var after = nbFrontier(), gained = (NBR[s.name] || []).filter(function (e) { return !nbHas(e[0]); }).length;
    if (nb.filled.length >= nbTotal()) {
      nbRender(); confettiSound(function (ms, id, o) { setTimeout(function () { Sfx.play(id, o); }, ms); }); screenFlash(NB_START, 100); resetView(); return;
    }
    var newOnes = after.length - before + (before ? 1 : 0);
    nbRender('✓ ' + s.name + (nb.filled.length === 1 ? ' is your start — ' + gained + ' neighbour' + (gained === 1 ? '' : 's') + ' to find' : ' added' + (newOnes > 0 ? ' · ' + newOnes + ' new neighbour' + (newOnes === 1 ? '' : 's') + ' unlocked' : '')));
    if (!after.length) feedback('No neighbours left to reach — start a new game.', true);
  }
  var nbHintTimer = null, nbHintName = null;
  function nbClearHint() {
    clearTimeout(nbHintTimer);
    if (nbHintName && pathById[nbHintName]) pathById[nbHintName].classList.remove('nbhint');
    markerEls.forEach(function (m) { m.el.classList.remove('hintmk'); });
    nbHintName = null;
  }
  function nbHint() {
    var fr = mode === 'ex' ? exRemaining() : nbFrontier(); if (!fr.length) return;
    nbClearHint();
    var n = fr[Math.floor(Math.random() * fr.length)]; nbHintName = n; if (mode === 'nb') { nb.hints++; nbSave(); }
    pathById[n].classList.add('nbhint'); statesG.appendChild(pathById[n]);
    markerEls.forEach(function (m) { if (m.name === n) m.el.classList.add('hintmk'); });
    flyTo(nbView(byName[n]), 700);
    feedback(mode === 'ex' ? 'A country you haven’t named yet is flashing on the map.' : 'One of your neighbours is flashing on the map.');
    nbHintTimer = setTimeout(nbClearHint, 4500);
  }
  function nbNewGame() {
    if (mode === 'ex') return exNewGame();
    if (nb.filled.length > 3 && !nbArmed) { nbArmed = 1; $('nbNew').textContent = 'Tap again to restart'; setTimeout(function () { if (nbArmed) { nbArmed = 0; $('nbNew').textContent = 'New game'; } }, 3000); return; }
    nb = { filled: [], wrong: 0, hints: 0 }; nbSave();
    clearPaint(); nbStart(true); $('guess').value = '';
  }

  /* ================= Explore ================= */
  var EX_KEY = 'offbeat:ex:v1', ex = { order: [], wrong: 0 }, exArmed = 0;
  var RAIN = [[0, 0], [.17, 28], [.34, 52], [.52, 125], [.76, 215], [1, 280]];   // position along the run -> hue: red, orange, yellow, green, blue, purple
  function exColor(i, T) {
    if (i >= T - 1) return 'rgb(255,255,255)';                       // the very last country is white
    var f = T > 2 ? i / (T - 2) : 0, k = 1;
    while (k < RAIN.length - 1 && f > RAIN[k][0]) k++;
    var a = RAIN[k - 1], b = RAIN[k], h = a[1] + (b[1] - a[1]) * ((f - a[0]) / (b[0] - a[0]));
    return 'hsl(' + h.toFixed(1) + ',78%,52%)';
  }
  function exLoad() { try { var s = JSON.parse(localStorage.getItem(EX_KEY)); if (s && s.order) ex = s; } catch (e) {} ex.order = ex.order.filter(function (n) { return pathById[n]; }); }
  function exSave() { try { localStorage.setItem(EX_KEY, JSON.stringify(ex)); } catch (e) {} }
  function exHas(n) { return ex.order.indexOf(n) >= 0; }
  function exRemaining() { return Object.keys(pathById).filter(function (n) { return !exHas(n); }); }
  function exPaint(n, pulse) {
    var p = pathById[n]; if (!p) return; var col = exColor(ex.order.indexOf(n), nbTotal());
    p.style.fill = col; p.classList.add('guessed', 'nbfill'); statesG.appendChild(p); addSheen(n);
    markerEls = markerEls.filter(function (m) { if (m.name === n) { if (m.el.parentNode) m.el.parentNode.removeChild(m.el); return false; } return true; });
    addMarkers(byName[n], col, pulse);
  }
  function exStart(fly) {
    exLoad(); nbGhosts();
    ex.order.forEach(function (n) { exPaint(n, false); });
    var last = ex.order[ex.order.length - 1];
    if (last) { pathById[last].classList.add('current'); addBevel(last); }
    exRender();
    if (fly) { if (last) flyTo(fitTarget(byName[last])); else resetView(); }
    try { $('guess').focus({ preventScroll: true }); } catch (e) {}
  }
  function exRender(msg) {
    var k = ex.order.length, T = nbTotal(); exArmed = 0; $('nbNew').textContent = 'New game';
    if (k >= T) {
      setRich($('prompt'), 'You explored *the whole world*!');
      $('meta').textContent = T + ' countries · ' + ex.wrong + ' wrong guess' + (ex.wrong === 1 ? '' : 'es');
      $('form').hidden = true; $('nbHint').hidden = true;
    } else {
      setRich($('prompt'), 'Name *any country* — fill the whole map');
      $('meta').textContent = k ? (T - k) + ' left · colours run red → purple, and the last country turns white' : 'The first country is red; every new one moves through the rainbow';
      $('form').hidden = false; $('nbHint').hidden = false;
    }
    $('stat').textContent = k + ' / ' + T + ' explored';
    if (msg) feedback(msg);
  }
  function exTry(s, corrected) {
    var pre = corrected ? 'Read as ' + s.name + ' — ' : '';
    if (exHas(s.name)) { setTimeout(function () { Sfx.play('disabled-blip'); }, 130); return feedback(pre + s.name + ' is already on the map.', true); }
    exFill(s);
  }
  function exFill(s) {
    var T = nbTotal(), prev = ex.order[ex.order.length - 1], i = ex.order.length;
    ex.order.push(s.name); exSave(); nbClearHint();
    if (prev && pathById[prev]) pathById[prev].classList.remove('current');
    exPaint(s.name, true);
    var p = pathById[s.name]; p.classList.add('current'); addBevel(s.name);
    p.classList.remove('nbpop'); void p.getBoundingClientRect(); p.classList.add('nbpop');
    Sfx.play('thock-3', { rate: 0.8 + 0.6 * i / T, vol: 0.9 }); setTimeout(function () { Sfx.play('pop-bubble', { rate: 0.9 + 0.5 * i / T, vol: 0.65 }); }, 70);
    $('guess').value = '';
    if (ex.order.length >= T) {
      exRender(''); feedback(''); flyTo(fitTarget(s), 500);
      setTimeout(function () { confettiSound(function (ms, id, o) { setTimeout(function () { Sfx.play(id, o); }, ms); }); screenFlash('rgb(255,255,255)', 100); resetView(); }, 700);
      return;
    }
    flyTo(fitTarget(s), 700);
    exRender('✓ ' + s.name + ' · #' + (i + 1));
  }
  function exNewGame() {
    if (ex.order.length > 3 && !exArmed) { exArmed = 1; $('nbNew').textContent = 'Tap again to restart'; setTimeout(function () { if (exArmed) { exArmed = 0; $('nbNew').textContent = 'New game'; } }, 3000); return; }
    ex = { order: [], wrong: 0 }; exSave(); clearPaint(); exStart(true); $('guess').value = '';
  }

  /* ---------- boot ---------- */
  function boot(data) {
    DATA = data;
    states = Logic.prepare(data.states); index = Logic.buildIndex(states); prompts = Logic.buildPrompts(states);
    initWorld(); loadStats(); buildMap(); measure();
    setView({ cx: WORLD.cx, cy: WORLD.cy, w: Math.max(WORLD.w, WORLD.h * cw / ch) });
    states.forEach(function (x) { byName[x.name] = x; });
    NBR = DATA.neighbours || {};
    bindMap(); bindUI(); setMode(mode, true);
  }
  var timer = setTimeout(function () { $('prompt').textContent = 'Still loading the map… check your connection and reload.'; }, 10000);
  function getJson(u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  Promise.all([getJson('data/game.json'), getJson('data/neighbours.json')])
    .then(function (d) { clearTimeout(timer); d[0].neighbours = d[1]; boot(d[0]); })
    .catch(function (e) { clearTimeout(timer); $('prompt').textContent = 'Couldn’t load the game data. Please reload.'; if (window.console) console.error(e); });
})();
