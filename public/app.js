/* SkillEcho browser app: voice I/O (Web Speech API), display, profile, and offline queue. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const E = window.Engine, F = window.Flows;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
  };

  const state = {
    lang: 'hi-IN', role: null, langChosen: false, mode: SR ? 'voice' : 'typed',
    guides: store.get('skillecho.guides', []), wanted: [], filter: '',
    profile: store.get('skillecho.profile', null),
  };
  const body = document.body;
  let active = null;
  let currentGuide = null;

  // ---------- display helpers ----------
  const LABELS = { idle: 'Tap the mic and talk', listening: 'Listening... tap when you are done', speaking: 'Speaking... tap to stop me' };
  const setState = (s) => { body.dataset.state = s; $('micLabel').textContent = LABELS[s] || ''; $('mic').setAttribute('aria-label', LABELS[s] || ''); };
  const notice = (msg) => { const n = $('notice'); n.textContent = msg; n.hidden = !msg; };
  const caption = (t) => { $('caption').textContent = t || ''; };
  function bubble(who, text) {
    const empty = $('logEmpty'); if (empty) empty.remove();
    const d = document.createElement('div');
    d.className = 'bub ' + who;
    d.innerHTML = E.highlightHTML(text);
    $('log').appendChild(d);
    $('log').scrollTop = $('log').scrollHeight;
  }
  function resetLog() {
    $('log').innerHTML = '<p class="empty" id="logEmpty">Press <b>Teach</b> or <b>Learn</b>. The app will speak to you and listen. You do not need to type.</p>';
  }
  const GUIDE_EMPTY = '<p class="empty">Your guide will appear here. Press <b>Learn</b> and ask a question, or open a saved guide below.</p>';
  function resetGuide() { currentGuide = null; $('guideView').hidden = false; $('guideView').innerHTML = GUIDE_EMPTY; }
  function setRoleButtons(role) {
    $('teachBtn').setAttribute('aria-pressed', String(role === 'teach'));
    $('learnBtn').setAttribute('aria-pressed', String(role === 'learn'));
  }

  // ---------- voice I/O ----------
  function makeIO() {
    const io = { dead: false, rec: null, finishNow: null, inject: null, pending: null, interrupted: false, cancelSpeech: null };
    const guard = () => { if (io.dead) throw new Error('aborted'); };
    const warned = {};

    io.say = function (text, opts) {
      guard();
      opts = opts || {};
      const lang = opts.lang || state.lang;
      bubble('app', text);
      if (io.interrupted) return Promise.resolve(); // user stopped the app: show text, do not speak until it listens again
      return new Promise((resolve) => {
        const rate = opts.rate || 0.95;
        if (!synth || typeof SpeechSynthesisUtterance === 'undefined') { setTimeout(resolve, Math.min(2500, 300 + text.length * 25)); return; }
        const u = new SpeechSynthesisUtterance(text);
        u.lang = lang; u.rate = rate;
        const short = lang.split('-')[0];
        const all = synth.getVoices();
        const v = all.find((x) => x.lang.replace('_', '-') === lang) || all.find((x) => x.lang.toLowerCase().startsWith(short));
        if (v) u.voice = v;
        else if (!warned[short] && all.length) { warned[short] = true; notice('No ' + lang + ' voice is installed on this device, so the app will show text only. Add a voice in your phone or browser language settings.'); }
        setState('speaking');
        let ended = false, safety;
        const end = () => { if (ended) return; ended = true; clearTimeout(safety); if (!io.dead) setState('idle'); resolve(); };
        u.onend = end; u.onerror = end;
        io.cancelSpeech = () => { try { synth.cancel(); } catch (e) { /* ignore */ } };
        synth.cancel();
        synth.speak(u);
        safety = setTimeout(end, (4000 + text.length * 120) / rate); // some browsers never fire onend
      });
    };

    io.listen = function (opts) {
      guard();
      opts = opts || {};
      io.interrupted = false;
      const silenceMs = opts.silenceMs || 2000, maxMs = opts.maxMs || 120000, noSpeechMs = opts.noSpeechMs || 7000;
      const lang = opts.langOverride || state.lang;
      return new Promise((resolve, reject) => {
        // A button pressed while the app was talking is used as the answer.
        if (io.pending) {
          const t = io.pending; io.pending = null;
          bubble('me', E.cleanTranscript(t));
          return resolve({ text: t, confidence: undefined });
        }
        setState('listening');
        caption('');
        if (state.mode === 'typed') {
          io.inject = (text) => { io.inject = null; io.abortTyped = null; setState('idle'); bubble('me', E.cleanTranscript(text)); resolve({ text, confidence: undefined }); };
          io.abortTyped = () => reject(new Error('aborted'));
          return;
        }
        const r = new SR();
        io.rec = r;
        r.lang = lang; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
        const finals = [], confs = [];
        let interim = '', silenceT, noSpeechT, maxT, done = false;
        const clearTimers = () => { clearTimeout(silenceT); clearTimeout(noSpeechT); clearTimeout(maxT); };
        const finish = () => {
          if (done) return; done = true;
          clearTimers();
          io.inject = null; io.finishNow = null;
          try { r.stop(); } catch (e) { /* ignore */ }
          setState('idle'); caption('');
          if (io.dead) return reject(new Error('aborted'));
          const text = (finals.join(' ') + ' ' + interim).trim();
          const valid = confs.filter((c) => c > 0);
          if (!text) return resolve({ timeout: true });
          bubble('me', E.cleanTranscript(text));
          resolve({ text, confidence: valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : undefined });
        };
        io.finishNow = finish;
        io.inject = (text) => { if (done) return; finals.length = 0; confs.length = 0; interim = ''; finals.push(text); finish(); };
        const toTyped = (msg) => {
          if (done) return; done = true; clearTimers();
          try { r.abort(); } catch (e) { /* ignore */ }
          state.mode = 'typed'; $('typedBox').open = true;
          notice(msg);
          io.listen(opts).then(resolve, reject);
        };
        r.onresult = (e) => {
          clearTimeout(noSpeechT);
          interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const res = e.results[i];
            if (res.isFinal) { finals.push(res[0].transcript.trim()); confs.push(res[0].confidence); } else interim += res[0].transcript;
          }
          caption(E.cleanTranscript((finals.join(' ') + ' ' + interim).trim()));
          clearTimeout(silenceT);
          silenceT = setTimeout(finish, silenceMs);
        };
        r.onerror = (e) => {
          if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toTyped('The microphone is blocked, so you can type instead. Allow the microphone in your browser to use voice.');
          else if (e.error === 'network') toTyped('Voice recognition needs the internet in this browser. You can type instead.');
          else if (e.error === 'audio-capture') toTyped('No microphone was found, so you can type instead.');
          else if (e.error === 'no-speech' || e.error === 'aborted') finish();
        };
        r.onend = () => finish();
        noSpeechT = setTimeout(finish, noSpeechMs);
        maxT = setTimeout(finish, maxMs);
        try { r.start(); } catch (e) { finish(); }
      });
    };

    io.kill = () => {
      io.dead = true;
      try { synth && synth.cancel(); } catch (e) { /* ignore */ }
      try { io.rec && io.rec.abort(); } catch (e) { /* ignore */ }
      io.abortTyped && io.abortTyped();
    };
    return io;
  }

  // ---------- api with offline queue ----------
  const QKEY = 'skillecho.pending';
  const queue = () => store.get(QKEY, []);
  const setQueue = (q) => store.set(QKEY, q);
  async function jfetch(url, opts) {
    const r = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  const isClientError = (e) => /^HTTP 4/.test(e && e.message || '');
  const api = {
    async getGuides() {
      try { state.guides = await jfetch('/api/guides'); store.set('skillecho.guides', state.guides); } catch (e) { /* offline: use the saved copy */ }
      return state.guides.concat(queue());
    },
    async saveGuide(g) {
      try { const saved = await jfetch('/api/guides', { method: 'POST', body: JSON.stringify(g) }); await refresh(); return { ok: true, saved }; } catch (e) {
        if (isClientError(e)) return { ok: false, error: e.message }; // the server rejected it: retrying will not help
        const q = queue(); q.push(g); setQueue(q); $('offline').hidden = false; await refresh(); return { offline: true };
      }
    },
    async addWanted(question) { try { await jfetch('/api/wanted', { method: 'POST', body: JSON.stringify({ question }) }); } catch (e) { /* ignore */ } await refresh(); },
    async feedback(id, fixed) { try { await jfetch('/api/guides/' + encodeURIComponent(id) + '/feedback', { method: 'POST', body: JSON.stringify({ fixed }) }); } catch (e) { /* ignore */ } await refresh(); },
    async thanks(id) { try { await jfetch('/api/guides/' + encodeURIComponent(id) + '/thanks', { method: 'POST', body: '{}' }); return true; } catch (e) { return false; } },
  };
  async function flushQueue() {
    const q = queue(); if (!q.length) return;
    const left = [];
    for (const g of q) {
      try { await jfetch('/api/guides', { method: 'POST', body: JSON.stringify(g) }); } catch (e) { if (!isClientError(e)) left.push(g); }
    }
    setQueue(left); $('offline').hidden = left.length === 0; await refresh();
  }
  window.addEventListener('online', flushQueue);
  window.addEventListener('offline', () => { $('offline').hidden = false; });

  // ---------- guide card ----------
  const enLine = (t) => (t ? '<span class="en">' + E.highlightHTML(t) + '</span>' : '');
  function showGuide(g, opts) {
    opts = opts || {};
    currentGuide = g;
    const v = $('guideView'); v.hidden = false; v.innerHTML = '';
    const add = (html) => { const d = document.createElement('div'); d.innerHTML = html; v.appendChild(d); return d; };
    let badges = '';
    if (g.sample) badges += '<span class="badge">Demo sample</span>';
    if (opts.draft) badges += '<span class="badge draft">Draft: please check</span>';
    if (g.needsReview) badges += '<span class="badge review">Needs a second check</span>';
    const who = [g.guru.trade, g.guru.city].filter(Boolean).map((x) => E.highlightHTML(x)).join(', ');
    add('<h2>' + E.highlightHTML(g.title) + '</h2>' + enLine(g.title_en));
    add('<div class="sub">' + badges + 'Recorded by <b>' + E.highlightHTML(g.guru.name) + '</b>' + (who ? ' (' + who + ')' : '') + '</div>');
    if (g.signs) add('<h3>Signs of the problem</h3><div>' + E.highlightHTML(g.signs) + enLine(g.signs_en) + '</div>');
    if (g.cause) add('<h3>Why it happens</h3><div>' + E.highlightHTML(g.cause) + enLine(g.cause_en) + '</div>');
    if (g.tools && g.tools.length) add('<h3>Tools</h3><div class="tools">' + g.tools.map((t) => '<span>' + E.highlightHTML(t) + '</span>').join('') + '</div>');
    const h = add('<h3>Steps</h3>');
    const ol = document.createElement('ol'); ol.className = 'steps'; ol.id = 'stepList';
    g.steps.forEach((s, i) => {
      const li = document.createElement('li'); if (s.risky) li.className = 'risky';
      li.innerHTML = (s.risky ? '<span class="risk-tag">⚠ Safety step</span><br>' : '') + E.highlightHTML(s.text) + enLine(s.en) +
        '<br><button class="play" data-i="' + i + '" aria-label="Listen to step ' + (i + 1) + '">▶ Listen</button>';
      ol.appendChild(li);
    });
    h.appendChild(ol);
    if (g.warnings && g.warnings.length) add('<h3>Be careful</h3><ul class="warn-list">' + g.warnings.map((w) => '<li>⚠ ' + E.highlightHTML(w.text) + enLine(w.en) + '</li>').join('') + '</ul>');
    ol.addEventListener('click', (e) => {
      const b = e.target.closest('button.play'); if (!b) return;
      const s = g.steps[+b.dataset.i];
      stopAll(); const io = makeIO(); active = io;
      io.say(s.text, { lang: g.lang }).catch(() => {}).then(() => { if (active === io) active = null; });
    });
    if (!opts.draft && g.id && !g.sample) {
      const note = opts.offline ? 'Saved on this phone. It will be sent when you are online.' : 'Saved to the shared library.';
      add('<div class="sub" style="margin-top:12px">' + note + '</div>');
    }
    if (!opts.draft && g.id && !g.sample && !opts.offline && !g.id.startsWith('queued')) {
      const a = add('<div class="guide-actions"><button class="btn ghost" id="thanksBtn">🙏 Thank the guru</button></div>');
      a.querySelector('#thanksBtn').onclick = async (ev) => {
        const ok = await api.thanks(g.id); ev.target.textContent = ok ? '🙏 Thank you sent' : 'Could not send. Try again.'; ev.target.disabled = ok;
      };
    }
    if (window.matchMedia && window.matchMedia('(max-width: 899px)').matches && v.scrollIntoView) v.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function highlight(i) {
    const items = document.querySelectorAll('#stepList li');
    items.forEach((li, k) => li.classList.toggle('now', k === i));
    const el = items[i]; if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------- library, wanted list, stats ----------
  function renderLibrary() {
    const list = $('library'); list.innerHTML = '';
    const f = state.filter.trim().toLowerCase();
    const items = state.guides.concat(queue()).filter((g) => !f || [g.title, g.title_en, g.guru.name, g.guru.city, g.guru.trade, (g.tags || []).join(' ')].join(' ').toLowerCase().includes(f));
    if (!items.length) { list.innerHTML = '<li class="plain">' + (f ? 'No guide matches your search.' : 'No guides yet. Press Teach to add the first one.') + '</li>'; return; }
    items.forEach((g) => {
      const li = document.createElement('li'); const b = document.createElement('button');
      b.innerHTML = '<b>' + E.highlightHTML(g.title_en || g.title) + '</b><br><small>' + E.highlightHTML(g.guru.name) + (g.guru.city ? ', ' + E.highlightHTML(g.guru.city) : '') + '</small>';
      b.onclick = () => { stopAll(); showGuide(g, {}); };
      li.appendChild(b); list.appendChild(li);
    });
  }
  function renderWanted() {
    const ul = $('wanted'); ul.innerHTML = '';
    if (!state.wanted.length) { ul.innerHTML = '<li class="plain">No open questions right now.</li>'; return; }
    state.wanted.forEach((w) => {
      const li = document.createElement('li'); li.className = 'plain';
      li.innerHTML = E.highlightHTML(w.question) + (w.count > 1 ? ' <small>(asked ' + w.count + ' times)</small>' : '');
      ul.appendChild(li);
    });
  }
  async function refresh() {
    const get = async (u) => { try { return await jfetch(u); } catch (e) { return null; } };
    const [guides, wanted, stats] = await Promise.all([get('/api/guides'), get('/api/wanted'), get('/api/stats')]);
    if (guides) { state.guides = guides; store.set('skillecho.guides', guides); }
    if (wanted) state.wanted = wanted;
    renderLibrary(); renderWanted();
    if (stats) $('stats').innerHTML = '<div><b>' + stats.guides + '</b><small>guides saved</small></div><div><b>' + (stats.solvedRate == null ? '-' : stats.solvedRate + '%') + '</b><small>said it solved their problem</small></div>';
  }

  // ---------- running a session ----------
  function stopAll() { if (active) { active.kill(); active = null; } setState('idle'); caption(''); $('quick').hidden = true; }
  async function start(role) {
    stopAll();
    resetLog(); resetGuide(); notice('');
    state.role = role || null;
    setRoleButtons(role);
    const io = makeIO(); active = io;
    $('quick').hidden = false;
    const p = state.profile || {};
    const ctx = {
      io, api, lang: state.lang, role: state.role, langChosen: state.langChosen || !!role,
      guruName: p.name || 'Guru', guruCity: p.city || '', guruTrade: p.trade || '',
      ui: { showGuide, highlight, showUser: () => {}, showWanted: renderWanted, setLang: (code) => { state.lang = code; markLang(); } },
    };
    try {
      const result = await F.session(ctx);
      if (!result && active === io) notice('I did not hear anything. Tap Teach or Learn to try again, or type below.');
    } catch (e) {
      if (e.message !== 'aborted') { console.error(e); notice('Something went wrong. Tap Teach or Learn to try again.'); }
    } finally {
      if (active === io) { active = null; setState('idle'); $('quick').hidden = true; }
      await refresh();
    }
  }
  function markLang() {
    document.querySelectorAll('#langRow .chip').forEach((c) => { const on = c.dataset.lang === state.lang; c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); });
  }

  // Send a word (yes, next...) from a button or the typed box as if the user had said it.
  function sendCommand(text) {
    if (!active) { notice('Press Teach or Learn first.'); return; }
    if (active.inject) { active.inject(text); return; }
    active.pending = text; // the app is talking: stop it, and use this as the next answer
    active.interrupted = true;
    try { synth && synth.cancel(); } catch (e) { /* ignore */ }
  }

  // ---------- profile and dialogs ----------
  function askProfile() {
    return new Promise((resolve) => {
      const dlg = $('profileDlg'), p = state.profile || {};
      $('pName').value = p.name || ''; $('pTrade').value = p.trade || ''; $('pCity').value = p.city || ''; $('pAgree').checked = false;
      const done = (ok) => { dlg.close(); resolve(ok); };
      $('pCancel').onclick = () => done(false);
      $('profileForm').onsubmit = (e) => {
        e.preventDefault();
        const name = $('pName').value.trim(); if (!name || !$('pAgree').checked) return;
        state.profile = { name, trade: $('pTrade').value.trim(), city: $('pCity').value.trim() };
        store.set('skillecho.profile', state.profile); done(true);
      };
      if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
      $('pName').focus();
    });
  }

  // ---------- wiring ----------
  $('langRow').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    state.lang = b.dataset.lang; state.langChosen = true; markLang();
    if (active) { notice('Language changed. Tap Teach or Learn again to start in this language.'); }
  });
  $('teachBtn').onclick = async () => { if (!state.profile && !(await askProfile())) return; start('teach'); };
  $('learnBtn').onclick = () => start('learn');
  $('restart').onclick = () => { stopAll(); resetLog(); setRoleButtons(null); resetGuide(); notice(''); };
  $('mic').onclick = () => {
    const s = body.dataset.state;
    if (!active) { start(null); return; }
    if (s === 'speaking') { active.interrupted = true; try { synth.cancel(); } catch (e) { /* ignore */ } return; }
    if (s === 'listening' && active.finishNow) active.finishNow();
  };
  $('quick').addEventListener('click', (e) => { const b = e.target.closest('button[data-say]'); if (b) sendCommand(b.dataset.say); });
  $('typedForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('typedInput').value.trim(); if (!val) return;
    $('typedInput').value = '';
    sendCommand(val);
  });
  $('search').addEventListener('input', (e) => { state.filter = e.target.value; renderLibrary(); });
  $('aboutBtn').onclick = () => { const d = $('aboutDlg'); if (d.showModal) d.showModal(); else d.setAttribute('open', ''); };
  $('aboutClose').onclick = () => $('aboutDlg').close();

  // text size
  let size = store.get('skillecho.size', 18);
  const applySize = () => { document.documentElement.style.fontSize = size + 'px'; store.set('skillecho.size', size); };
  $('sizeUp').onclick = () => { size = Math.min(26, size + 2); applySize(); };
  $('sizeDown').onclick = () => { size = Math.max(14, size - 2); applySize(); };
  applySize();

  if (!SR) {
    state.mode = 'typed';
    notice('This browser cannot listen to voice. Use Chrome or Edge for voice, or type below.');
    $('typedBox').open = true;
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* offline shell is optional */ });
  }
  markLang(); setState('idle');
  if (!navigator.onLine) $('offline').hidden = false;
  renderLibrary();
  refresh().then(flushQueue);
})();
