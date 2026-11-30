// Run with: node test/test.js   (no dependencies)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const E = require('../public/engine.js');
const I18N = require('../public/i18n.js');
const Flows = require('../public/flows.js');
const seed = JSON.parse(fs.readFileSync(path.join(__dirname, '../seed/guides.json'), 'utf8'));

let passed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { passed++; console.log('  ok  ' + name); },
    (e) => { console.error('FAIL  ' + name + '\n      ' + (e && e.stack || e)); process.exitCode = 1; }
  );
}

// A scripted voice: replies are consumed in order. Entries can be a string, or {timeout:true}, or {text, confidence}.
function scriptedIO(replies) {
  const said = [];
  return {
    said,
    async say(text, opts) { said.push(text); },
    async listen() {
      const r = replies.shift();
      if (r === undefined) return { timeout: true };
      if (typeof r === 'string') return { text: r };
      return r;
    },
  };
}
function memoryApi(initial) {
  const db = { guides: initial.slice(), wanted: [], feedback: [] };
  return {
    db,
    async getGuides() { return db.guides; },
    async saveGuide(g) { db.guides.push(g); return { ok: true }; },
    async addWanted(q) { db.wanted.push(q); },
    async feedback(id, fixed) { db.feedback.push([id, fixed]); },
  };
}

(async () => {
  console.log('Engine');
  await test('cleans filler words and keeps English part names', () => {
    assert.strictEqual(E.cleanTranscript('umm clutch plate matlab bahut ghis gayi hai'), 'Clutch plate bahut ghis gayi hai.');
  });
  await test('understands language names', () => {
    assert.strictEqual(E.parseLanguageChoice('Hindi'), 'hi-IN');
    assert.strictEqual(E.parseLanguageChoice('मैं तमिल'), null);
    assert.strictEqual(E.parseLanguageChoice('தமிழ்'), 'ta-IN');
    assert.strictEqual(E.parseLanguageChoice('telugu please'), 'te-IN');
  });
  await test('understands yes/no/next/repeat/slow/why in several languages', () => {
    assert.strictEqual(E.intent('Haan, sahi hai').type, 'yes');
    assert.strictEqual(E.intent('nahi').type, 'no');
    assert.strictEqual(E.intent('अगला').type, 'next');
    assert.strictEqual(E.intent('dobara').type, 'repeat');
    assert.strictEqual(E.intent('thoda slowly').type, 'slow');
    assert.strictEqual(E.intent('Kyun?').type, 'why');
    assert.deepStrictEqual(E.intent('Step 2 galat hai'), { type: 'stepWrong', n: 2 });
    assert.deepStrictEqual(E.intent('step do galat hai'), { type: 'stepWrong', n: 2 });
  });
  await test('finds numbers and parts to read back', () => {
    const items = E.findCriticalItems('Use a 14 millimetre spanner and wait 5 minutes');
    assert.ok(items.some((i) => /14 millimetre spanner/i.test(i)), JSON.stringify(items));
    assert.ok(items.some((i) => /5 minutes/i.test(i)), JSON.stringify(items));
  });
  await test('only asks follow-ups for what was not covered', () => {
    const s = E.newSession();
    s.topic = 'Bike ka engine knock kar raha hai.';
    s.free.push(s.topic, 'Pehle plug dekhta hoon, phir oil check karta hoon.');
    const asked = [];
    let slot;
    while ((slot = E.nextSlot(s))) { asked.push(slot); E.addAnswer(s, slot, 'x'); }
    assert.ok(asked.length >= 3 && asked.length <= 6, asked.join());
    assert.ok(!asked.includes('steps'));
  });
  await test('search matches Hinglish, English and native-script questions', () => {
    const q = (text) => { const b = E.searchGuides(text, seed); return b ? b.guide.id : null; };
    assert.strictEqual(q('Bike start nahi ho rahi, kick marne par bhi'), 'sample_bike');
    assert.strictEqual(q('बाइक स्टार्ट नहीं हो रही'), 'sample_bike');
    assert.strictEqual(q('MCB baar baar trip ho raha hai'), 'sample_mcb');
    assert.strictEqual(q('why does my MCB keep tripping'), 'sample_mcb');
    assert.strictEqual(q('dhan ke patte peele ho rahe hain'), 'sample_paddy');
    assert.strictEqual(q('paddy leaves turning yellow'), 'sample_paddy');
    assert.strictEqual(q('how to bake a chocolate cake'), null);
  });
  await test('highlights English words inside non-Latin text and escapes HTML', () => {
    assert.ok(E.highlightHTML('प्लग को tester से जांचो').includes('<mark class="term">tester</mark>'));
    assert.ok(E.highlightHTML('Check the spark plug').includes('<mark class="term">spark plug</mark>'));
    assert.ok(!E.highlightHTML('<script>alert(1)</script>').includes('<script>'));
  });

  console.log('Flows');
  await test('teach flow: follow-ups, read-back, step fix, number confirmation, save', async () => {
    const api = memoryApi([]);
    const io = scriptedIO([
      'umm Bike ka engine knock kar raha hai, kaise pata karein',          // topic
      'Pehle plug dekhta hoon, phir oil check karta hoon',                  // free talk
      'Plug spanner aur 14 millimetre spanner',                               // tools
      'matlab oil kam hone se hota hai kyunki friction badhta hai',          // cause
      'Garam engine mat kholna, hath jal sakta hai',                          // warnings
      'haan',                                                                  // confirm "14 millimetre spanner"
      'haan',                                                                  // confirm risky warning
      'step 2 galat hai',                                                     // read-back: step 2 wrong
      'Phir oil level dipstick se check karta hoon',                          // re-record step 2
      'haan sahi hai',                                                         // confirm
    ]);
    const ctx = { io, api, lang: 'hi-IN', t: I18N.makeT('hi-IN'), role: 'teach', langChosen: true, guruName: 'Ramesh', guruCity: 'Pune' };
    const guide = await Flows.teach(ctx);
    assert.ok(guide, 'guide returned');
    assert.strictEqual(api.db.guides.length, 1);
    assert.ok(guide.steps.length >= 2);
    assert.ok(/oil level/i.test(guide.steps[1].text), guide.steps[1].text);
    assert.ok(guide.tools.length >= 2);
    assert.ok(guide.warnings.length >= 1);
    assert.ok(io.said.some((s) => s.includes('14 millimetre')), 'confirms number back');
    assert.strictEqual(guide.guru.name, 'Ramesh');
  });
  await test('teach flow: user corrects a misheard number', async () => {
    const api = memoryApi([]);
    const io = scriptedIO([
      'Spark plug badalna', 'Pehle 14 millimetre spanner lagao, phir plug kholo',
      'aawaz aati hai', 'plug kharab hone se', 'jaldi mat karo',
      'nahi', '12 millimetre spanner', 'haan',
    ]);
    const ctx = { io, api, lang: 'hi-IN', t: I18N.makeT('hi-IN'), role: 'teach', langChosen: true };
    const guide = await Flows.teach(ctx);
    assert.ok(guide.steps.some((s) => /12 millimetre/.test(s.text)), JSON.stringify(guide.steps));
    assert.ok(!guide.steps.some((s) => /14 millimetre/.test(s.text)));
  });
  await test('learn flow: finds guide, steps, next/repeat/slow/why, feedback', async () => {
    const api = memoryApi(seed);
    const io = scriptedIO([
      'Bike start nahi ho rahi, kick marne par bhi', 'haan',
      'next', 'repeat', 'slowly', 'kyun', 'next', 'next', 'next', 'next',
      'haan',
    ]);
    const ctx = { io, api, lang: 'hi-IN', t: I18N.makeT('hi-IN'), role: 'learn', langChosen: true };
    const res = await Flows.learn(ctx);
    assert.strictEqual(res.guide.id, 'sample_bike');
    assert.ok(io.said.some((s) => s.includes('चिंगारी')), 'spoke step text');
    assert.ok(io.said.includes(seed[0].cause), 'answered why with the guru reason');
    assert.deepStrictEqual(api.db.feedback, [['sample_bike', true]]);
  });
  await test('learn flow: unknown question goes to the Gurus wanted list', async () => {
    const api = memoryApi(seed);
    const io = scriptedIO(['how to bake a chocolate cake']);
    const ctx = { io, api, lang: 'en-IN', t: I18N.makeT('en-IN'), role: 'learn', langChosen: true };
    const res = await Flows.learn(ctx);
    assert.strictEqual(res.matched, false);
    assert.strictEqual(api.db.wanted.length, 1);
    assert.ok(io.said.some((s) => /No guru has taught this yet/.test(s)));
  });
  await test('noise: low confidence asks to come closer; silence says "I am listening"', async () => {
    const io = scriptedIO([{ text: 'mumble', confidence: 0.3 }, { text: 'bike ka engine', confidence: 0.9 }]);
    const ctx = { io, lang: 'en-IN', t: I18N.makeT('en-IN') };
    const r = await Flows.hear(ctx, {});
    assert.strictEqual(r.text, 'bike ka engine');
    assert.ok(io.said.includes('It is loud here. Please come closer to the phone.'));
    const io2 = scriptedIO([{ timeout: true }, 'hello']);
    const r2 = await Flows.hear({ io: io2, lang: 'en-IN', t: I18N.makeT('en-IN') }, {});
    assert.strictEqual(r2.text, 'hello');
    assert.ok(io2.said.includes('I am listening. Take your time.'));
  });
  await test('noise: second noisy attempt is kept but flagged for review', async () => {
    const io = scriptedIO([{ text: 'a', confidence: 0.2 }, { text: 'engine knock', confidence: 0.3 }]);
    const ctx = { io, lang: 'en-IN', t: I18N.makeT('en-IN') };
    const r = await Flows.hear(ctx, {});
    assert.strictEqual(r.text, 'engine knock');
    assert.strictEqual(ctx.needsReview, true);
  });
  await test('session: picks language and role by voice', async () => {
    const api = memoryApi(seed);
    const io = scriptedIO(['Tamil', 'I want to learn', 'MCB baar baar trip ho raha hai', 'no']);
    const ctx = { io, api, lang: 'hi-IN' };
    const res = await Flows.session(ctx);
    assert.strictEqual(ctx.lang, 'ta-IN');
    assert.strictEqual(res.guide.id, 'sample_mcb');
  });
  await test('all prompts exist in all 6 languages', () => {
    const keys = Object.keys(I18N.STR.en);
    for (const l of ['hi', 'ta', 'bn', 'mr', 'te']) {
      for (const k of keys) assert.ok(I18N.STR[l][k], l + ' missing ' + k);
    }
  });

  await test('regression: Hindi "ka" is not treated as the word "why"', () => {
    assert.strictEqual(E.intent('agla ka step').type, 'next');
    assert.strictEqual(E.intent('बाइक का इंजन').type, null);
  });
  await test('regression: guru trade is saved on the guide', () => {
    const g = E.buildGuide(Object.assign(E.newSession(), { topic: 'Fan not working', free: ['Fan not working'] }), { name: 'Sita', city: 'Pune', trade: 'Electrician' });
    assert.strictEqual(g.guru.trade, 'Electrician');
  });

  console.log('\n' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));
})();
