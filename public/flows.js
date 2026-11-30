/* SkillEcho conversation flows. They talk to the outside world only through ctx.io (say/listen),
   ctx.api (save/search) and ctx.ui (optional display hooks), so they are fully testable in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'), require('./i18n.js'));
  else root.Flows = factory(root.Engine, root.I18N);
})(typeof self !== 'undefined' ? self : this, function (E, I18N) {
  'use strict';

  const ui = (ctx) => ctx.ui || {};
  const setT = (ctx) => { ctx.t = I18N.makeT(ctx.lang); };

  // Listen with retries: silence -> "I am listening", low confidence (noise) -> "come closer".
  async function hear(ctx, opts) {
    let silent = 0, noisy = 0;
    for (let i = 0; i < 8; i++) {
      const r = await ctx.io.listen(opts || {});
      if (r.timeout) {
        silent++;
        if (silent >= 3) return null;
        await ctx.io.say(ctx.t('listening'));
        continue;
      }
      if (r.confidence && r.confidence > 0 && r.confidence < 0.6) {
        noisy++;
        if (noisy < 2) { await ctx.io.say(ctx.t('noisy')); continue; }
        ctx.needsReview = true; // second noisy attempt: keep it, but flag for a second check
        ui(ctx).flag && ui(ctx).flag('needsReview');
      }
      return r;
    }
    return null;
  }

  async function chooseLanguage(ctx) {
    await ctx.io.say('Namaste. Which language do you speak?', { lang: 'en-IN' });
    await ctx.io.say('नमस्ते। आप कौन सी भाषा बोलते हैं?', { lang: 'hi-IN' });
    for (let i = 0; i < 2; i++) {
      const r = await hear(ctx, { silenceMs: 1500, langOverride: 'en-IN' });
      if (!r) break;
      const code = E.parseLanguageChoice(r.text);
      if (code) { ctx.lang = code; setT(ctx); ui(ctx).setLang && ui(ctx).setLang(code); return code; }
    }
    setT(ctx); // keep the default / button-selected language
    return ctx.lang;
  }

  async function chooseRole(ctx) {
    for (let i = 0; i < 2; i++) {
      await ctx.io.say(ctx.t('askRole'));
      const r = await hear(ctx, { silenceMs: 1500 });
      if (!r) return null;
      const role = E.parseRole(r.text);
      if (role) return role;
    }
    return null;
  }

  // Replace a possibly misheard number/part with the user's correction.
  async function confirmCritical(ctx, session) {
    const all = [session.topic, ...session.free, ...Object.values(session.answers).flat()].join(' ');
    for (const item of E.findCriticalItems(all)) {
      await ctx.io.say(ctx.t('confirmHeard', { x: item }));
      const r = await hear(ctx, { silenceMs: 1500 });
      if (!r) continue;
      if (E.intent(r.text).type === 'no') {
        await ctx.io.say(ctx.t('repeatThat'));
        const fix = await hear(ctx, { silenceMs: 2000 });
        if (fix) {
          const items = E.findCriticalItems(fix.text);
          E.replaceEverywhere(session, item, items[0] || E.cleanTranscript(fix.text).replace(/[.।]$/, ''));
        }
      }
    }
  }

  async function readStep(ctx, guide, i, opts) {
    ui(ctx).highlight && ui(ctx).highlight(i);
    await ctx.io.say(ctx.t('step') + ' ' + (i + 1) + '. ' + guide.steps[i].text, Object.assign({ lang: guide.lang }, opts));
  }

  async function teach(ctx) {
    const { io, t } = ctx;
    const session = E.newSession();

    await io.say(t('askTopic'));
    let r = await hear(ctx, { silenceMs: 2000 });
    if (!r) return null;
    session.topic = E.cleanTranscript(r.text);
    session.free.push(session.topic);
    ui(ctx).showUser && ui(ctx).showUser(session.topic);

    await io.say(t('explain'));
    r = await hear(ctx, { silenceMs: 2000, maxMs: 180000 });
    if (r) session.free.push(E.cleanTranscript(r.text));

    // One follow-up at a time, until the five things are covered (max 6 questions).
    let slot;
    while ((slot = E.nextSlot(session, 6))) {
      await io.say(t('q_' + slot));
      const a = await hear(ctx, { silenceMs: 2000 });
      E.addAnswer(session, slot, a ? E.cleanTranscript(a.text) : '');
    }

    await confirmCritical(ctx, session);

    const guide = E.buildGuide(session, { lang: ctx.lang, name: ctx.guruName, city: ctx.guruCity, trade: ctx.guruTrade, needsReview: ctx.needsReview });
    ui(ctx).showGuide && ui(ctx).showGuide(guide, { draft: true });

    // Read back, then confirm. Wrong steps are re-recorded one at a time.
    await io.say(t('readback'));
    for (let i = 0; i < guide.steps.length; i++) await readStep(ctx, guide, i);
    for (const w of guide.warnings.filter((x) => E.isRisky(x.text))) {
      await io.say(t('confirmHeard', { x: w.text.replace(/[.।!?\s]+$/, '') }));
      const ok = await hear(ctx, { silenceMs: 1500 });
      if (ok && E.intent(ok.text).type === 'no') {
        await io.say(t('repeatThat'));
        const fix = await hear(ctx, { silenceMs: 2000 });
        if (fix) w.text = E.cleanTranscript(fix.text);
      }
    }

    for (let round = 0; round < 4; round++) {
      await io.say(t('isCorrect'));
      const a = await hear(ctx, { silenceMs: 1500 });
      if (!a) break;
      const it = E.intent(a.text);
      if (it.type === 'yes' || it.type === 'next') break;
      let n = null;
      if (it.type === 'stepWrong') n = it.n;
      else if (it.type === 'no') {
        await io.say(t('whichStep'));
        const w = await hear(ctx, { silenceMs: 1500 });
        n = w ? E.parseStepNumber(w.text) : null;
      }
      if (n && n >= 1 && n <= guide.steps.length) {
        await io.say(t('sayStepAgain', { n }));
        const fix = await hear(ctx, { silenceMs: 2000 });
        if (fix) {
          guide.steps[n - 1].text = E.cleanTranscript(fix.text);
          guide.steps[n - 1].risky = E.isRisky(guide.steps[n - 1].text);
          ui(ctx).showGuide && ui(ctx).showGuide(guide, { draft: true });
          await readStep(ctx, guide, n - 1);
        }
      }
    }

    guide.needsReview = !!ctx.needsReview;
    const saved = await ctx.api.saveGuide(guide);
    ui(ctx).showGuide && ui(ctx).showGuide(guide, { draft: false, offline: saved && saved.offline });
    await io.say(t('saved'));
    return guide;
  }

  async function learn(ctx) {
    const { io, t } = ctx;
    await io.say(t('learnAsk'));
    const r = await hear(ctx, { silenceMs: 2000 });
    if (!r) return null;
    const question = E.cleanTranscript(r.text);
    ui(ctx).showUser && ui(ctx).showUser(question);

    const guides = await ctx.api.getGuides();
    const best = E.searchGuides(question, guides);
    if (!best) {
      await ctx.api.addWanted(question);
      ui(ctx).showWanted && ui(ctx).showWanted();
      await io.say(t('noGuide'));
      return { matched: false };
    }
    const g = best.guide;
    ui(ctx).showGuide && ui(ctx).showGuide(g, { match: best.score });
    await io.say(t('foundGuide', { name: g.guru.name, summary: E.summaryOf(g) }), { lang: g.lang });
    const yn = await hear(ctx, { silenceMs: 1500 });
    if (!yn || ['no', 'stepWrong'].includes(E.intent(yn.text).type)) return { matched: true, guide: g, played: false };

    let i = 0, hints = 0;
    await readStep(ctx, g, 0);
    while (i < g.steps.length) {
      const c = await hear(ctx, { silenceMs: 1500 });
      if (!c) { if (++hints > 2) break; await io.say(t('navHint')); continue; }
      const it = E.intent(c.text).type;
      if (it === 'next' || it === 'yes') { i++; if (i < g.steps.length) await readStep(ctx, g, i); }
      else if (it === 'repeat') await readStep(ctx, g, i);
      else if (it === 'slow') await readStep(ctx, g, i, { rate: 0.6 });
      else if (it === 'why') await io.say(g.cause || t('noReason'), { lang: g.lang });
      else if (it === 'no') break;
      else await io.say(t('navHint'));
    }
    if (i >= g.steps.length) await io.say(t('doneLearn'));
    await io.say(t('didFix'));
    const fix = await hear(ctx, { silenceMs: 1500 });
    if (fix) {
      const it = E.intent(fix.text).type;
      if (it === 'yes' || it === 'no') await ctx.api.feedback(g.id, it === 'yes');
    }
    return { matched: true, guide: g, played: true };
  }

  // Whole session: language -> role -> flow (either can be pre-selected with the buttons).
  async function session(ctx) {
    setT(ctx);
    if (!ctx.langChosen) await chooseLanguage(ctx);
    setT(ctx);
    const role = ctx.role || (await chooseRole(ctx));
    if (role === 'teach') return teach(ctx);
    if (role === 'learn') return learn(ctx);
    return null;
  }

  return { hear, chooseLanguage, chooseRole, teach, learn, session };
});
