/* SkillEcho engine: transcript cleaning, follow-up questions, guide building, search.
   Pure functions, no browser or network needed, so it runs in Node tests and in the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- helpers ----------
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokensOf = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const hasNonLatin = (s) => /[^\u0000-ɏ -⁯\s\d]/u.test(s);

  // ---------- 1. transcript cleaning (filler removal, like Wispr Flow) ----------
  const FILLERS = [
    'umm', 'um', 'uhh', 'uh', 'hmm', 'hmmm', 'erm', 'er', 'matlab', 'mtlb', 'aise hi',
    'you know', 'basically', 'actually', 'arre', 'अरे', 'मतलब', 'ऐसे ही', 'यानी',
  ].sort((a, b) => b.length - a.length);

  function cleanTranscript(text) {
    let s = ' ' + String(text || '').replace(/\s+/g, ' ').trim() + ' ';
    for (let pass = 0; pass < 2; pass++) {
      for (const f of FILLERS) {
        s = s.replace(new RegExp('(^|[\\s,.;])' + esc(f) + '(?=$|[\\s,.;?!।])', 'gi'), '$1');
      }
    }
    s = s.replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/\s+/g, ' ').trim().replace(/^[,.;\s]+/, '');
    if (!s) return '';
    s = s[0].toUpperCase() + s.slice(1);
    if (!/[.!?।]$/.test(s)) s += /[ऀ-ॿ]/.test(s) ? '।' : '.';
    return s;
  }

  // ---------- 2. language / role / command understanding ----------
  const LANG_WORDS = {
    'hi-IN': ['hindi', 'हिंदी', 'हिन्दी'],
    'ta-IN': ['tamil', 'தமிழ்'],
    'bn-IN': ['bengali', 'bangla', 'বাংলা'],
    'mr-IN': ['marathi', 'मराठी'],
    'te-IN': ['telugu', 'తెలుగు'],
    'en-IN': ['english', 'angrezi', 'अंग्रेजी', 'अंग्रेज़ी', 'इंग्लिश'],
  };
  function parseLanguageChoice(text) {
    const raw = String(text || '').toLowerCase();
    for (const [code, words] of Object.entries(LANG_WORDS)) {
      if (words.some((w) => raw.includes(w))) return code;
    }
    return null;
  }

  const ROLE_TEACH = ['teach', 'sikhana', 'sikhaana', 'sikhao', 'सिखाना', 'सिखाओ', 'सिखाऊंगा', 'கற்றுக்கொடு', 'கற்றுக் கொடு', 'শেখাতে', 'शिकवायचे', 'शिकवा', 'నేర్పా'];
  const ROLE_LEARN = ['learn', 'seekhna', 'seekhne', 'sikhna', 'sikhne', 'सीखना', 'सीखना', 'सीखूंगा', 'கற்க', 'கற்றுக்கொள்', 'শিখতে', 'शिकायचे', 'शिकायला', 'నేర్చుకో'];
  function parseRole(text) {
    const raw = String(text || '').toLowerCase();
    const toks = tokensOf(raw);
    const hit = (list) => list.some((w) => (/^[a-z]+$/.test(w) ? toks.includes(w) : raw.includes(w)));
    const t = hit(ROLE_TEACH), l = hit(ROLE_LEARN);
    if (t && !l) return 'teach';
    if (l && !t) return 'learn';
    return null;
  }

  const NUM_WORDS = {
    ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4,
    paanch: 5, panch: 5, five: 5, chhe: 6, che: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8,
    'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छे': 6,
  };
  function parseStepNumber(text) {
    for (const tok of tokensOf(text)) {
      if (/^\d+$/.test(tok)) return parseInt(tok, 10);
      if (NUM_WORDS[tok]) return NUM_WORDS[tok];
    }
    return null;
  }

  const VOCAB = {
    why: ['why', 'kyun', 'kyon', 'kyu', 'क्यों', 'क्यूँ', 'क्यूं', 'ஏன்', 'কেন', 'ఎందుకు'],
    slow: ['slow', 'slowly', 'dheere', 'dhire', 'धीरे', 'மெதுவாக', 'ধীরে', 'हळू', 'నెమ్మదిగా'],
    repeat: ['repeat', 'again', 'dobara', 'dubara', 'दोबारा', 'फिर से', 'phir se', 'மீண்டும்', 'আবার', 'पुन्हा', 'మళ్ళీ', 'మళ్లీ'],
    next: ['next', 'aage', 'agla', 'agli', 'अगला', 'अगली', 'आगे', 'அடுத்து', 'அடுத்தது', 'পরের', 'পরবর্তী', 'पुढे', 'తర్వాత'],
    no: ['nahi', 'nahin', 'no', 'nope', 'galat', 'नहीं', 'गलत', 'ग़लत', 'இல்லை', 'தவறு', 'না', 'ভুল', 'नाही', 'चूक', 'కాదు', 'తప్పు'],
    yes: ['haan', 'haa', 'ha', 'han', 'yes', 'yeah', 'yep', 'sahi', 'theek', 'thik', 'ok', 'okay', 'हाँ', 'हां', 'सही', 'ठीक', 'ஆம்', 'சரி', 'হ্যাঁ', 'ঠিক', 'हो', 'बरोबर', 'అవును', 'సరే', 'అవును'],
  };
  function intent(text) {
    const raw = String(text || '').toLowerCase();
    const toks = tokensOf(raw);
    const has = (list) => list.some((w) => (w.includes(' ') ? raw.includes(w) : toks.includes(w)));
    const n = parseStepNumber(raw);
    const wrong = has(VOCAB.no);
    if (n && (wrong || /step|स्टेप|படி|ধাপ|స్టెప్/.test(raw))) return { type: 'stepWrong', n };
    for (const k of ['why', 'slow', 'repeat', 'next', 'no', 'yes']) if (has(VOCAB[k])) return { type: k };
    return { type: null };
  }

  // ---------- 3. English-term highlighting (mixed language display) ----------
  const GLOSSARY = ['clutch plate', 'spark plug', 'mcb', 'carburetor', 'carburettor', 'multimeter', 'tester', 'spanner', 'battery', 'choke', 'engine', 'urea', 'wire', 'main switch', 'plug'];
  const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function highlightHTML(text) {
    const line = String(text || '');
    if (hasNonLatin(line)) {
      return line.split(/(\s+)/).map((tok) => {
        const core = tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        if (/^[A-Za-z][A-Za-z0-9.'-]{1,}$/.test(core)) return escHtml(tok).replace(escHtml(core), '<mark class="term">' + escHtml(core) + '</mark>');
        return escHtml(tok);
      }).join('');
    }
    let out = escHtml(line);
    for (const g of GLOSSARY.slice().sort((a, b) => b.length - a.length)) {
      out = out.replace(new RegExp('(^|[^>\\w])(' + esc(g) + ')(?![\\w<])', 'gi'), '$1<mark class="term">$2</mark>');
    }
    return out;
  }

  // ---------- 4. teach session: follow-up questions ----------
  const ORDER = ['signs', 'steps', 'tools', 'cause', 'warnings'];
  const PAT = {
    signs: /\b(sound|smell|noise|awaaz|aawaz|smoke|dhuan|dhuaan|knock|burning|symptom|sign|vibration|heat|garam|hot|cold|thanda|dikhta|dikhai|leak)\b|आवाज|गंध|धुआं|दिखता|दिखाई|கேட்கும்|சத்தம்|వాసన|శబ్దం/i,
    cause: /\b(because|reason|cause|kyunki|isliye|wajah|due to|karan)\b|क्योंकि|कारण|वजह|ஏனென்றால்|காரணம்|కారణం/i,
    tools: /\b(spanner|wrench|tester|screwdriver|plier|pliers|multimeter|meter|tool|tools|aujar|aujaar|hammer|hathoda|pana|saw|chisel|drill|gauge|brush)\b|पाना|औज़ार|औजार|टेस्टर|पेचकस|प्लास|கருவி|పనిముట్ల/i,
    steps: /\b(first|then|phir|fir|pehle|pahle|uske baad|step|next|finally|aakhir)\b|पहले|फिर|उसके बाद|முதலில்|பிறகு|ముందు|తర్వాత/gi,
    warnings: /\b(careful|dhyan|dhyaan|danger|khatra|shock|never|mat|dont|don't|avoid|sambhal|warning|mistake|safety|galti)\b|सावधान|ध्यान|ख़तरा|खतरा|मत |झटका|ஆபத்து|ప్రమాదం/i,
  };
  function newSession() {
    return { topic: '', free: [], answers: { signs: [], cause: [], tools: [], steps: [], warnings: [] }, asked: [] };
  }
  function covered(session, slot) {
    const free = session.free.join(' ');
    if (slot === 'steps') {
      if (session.answers.steps.length) return true;
      const m = free.match(PAT.steps);
      return !!m && m.length >= 2;
    }
    if (session.answers[slot].length) return true;
    return PAT[slot].test(free);
  }
  function nextSlot(session, max) {
    max = max || 6;
    if (session.asked.length >= max) return null;
    for (const slot of ORDER) {
      if (!session.asked.includes(slot) && !covered(session, slot)) return slot;
    }
    return null;
  }
  function addAnswer(session, slot, text) {
    session.asked.push(slot);
    if (text) session.answers[slot].push(text);
  }
  function replaceEverywhere(session, from, to) {
    const swap = (s) => s.split(from).join(to);
    session.topic = swap(session.topic);
    session.free = session.free.map(swap);
    for (const k of Object.keys(session.answers)) session.answers[k] = session.answers[k].map(swap);
  }

  // ---------- 5. confirming numbers and safety ----------
  const UNIT = '(?:mm|millimetre|millimeter|cm|inch|volt|volts|amp|amps|kg|litre|liter|ml|psi|bar|rpm|watt|watts|ohm|minute|minutes|second|seconds|number)';
  function findCriticalItems(text) {
    const out = [];
    const re = new RegExp('\\b(\\d+(?:\\.\\d+)?)\\s*' + UNIT + '\\b(?:\\s+(?:ka|ki|ke|of)?\\s*[A-Za-z]+)?', 'gi');
    let m;
    while ((m = re.exec(String(text || '')))) out.push(m[0].trim());
    return [...new Set(out)];
  }
  const SAFETY_LATIN = /\b(shock|current|live wire|live|electrocut\w*|pesticide|poison|zehar|acid|fire|burn|danger|khatra|bijli|high voltage|main switch|mains|spray|jal sakta|jal jata)\b/i;
  const SAFETY_NATIVE = /झटका|बिजली|ज़हर|ख़तरा|खतरा|कीटनाशक|आग|கரண்ட்|மின்|ஆபத்து|பூச்சிக்கொல்லி|విద్యుత్|ప్రమాదం|పురుగుమందు|বিদ্যুৎ|বিপদ|কীটনাশক|वीज|धोका|कीटकनाशक|जल सकता|மெயின்/;
  const isRisky = (s) => SAFETY_LATIN.test(s) || SAFETY_NATIVE.test(s);

  // ---------- 6. building the guide ----------
  function capital(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
  function splitSentences(text) {
    return String(text || '').split(/(?<=[.!?।])\s+|[\n;]+/).map((x) => x.trim()).filter((x) => x.length > 2);
  }
  function splitSteps(text) {
    let s = String(text || '');
    s = s.replace(/\b(phir|fir|then|uske baad|and then|aur phir|next)\b/gi, '. ').replace(/(फिर|उसके बाद|और फिर|பிறகு)/g, '. ');
    return s.split(/[.!?।;\n]+/)
      .map((x) => x.trim().replace(/^(first|pehle|pahle|पहले|and|aur|और|முதலில்|ముందు)\s+/i, '').replace(/^[,\s]+/, '').replace(/[,\s]+$/, ''))
      .filter((x) => x.length > 2)
      .map(capital);
  }
  function splitList(text) {
    return String(text || '').split(/,|\band\b|\baur\b|\bya\b|\bor\b|और|या|;|\n/i).map((x) => x.trim().replace(/[.।]$/, '')).filter((x) => x.length > 1).map(capital);
  }
  function titleFrom(topic) {
    const t = String(topic || '').replace(/[.।?!]+$/, '').trim();
    return capital(t.length > 70 ? t.slice(0, 67) + '...' : t) || 'Untitled skill';
  }
  function buildGuide(session, meta) {
    meta = meta || {};
    const stepsSrc = session.answers.steps.join('. ') || session.free.slice(1).join('. ') || session.free.join('. ');
    let steps = splitSteps(stepsSrc);
    if (!steps.length) steps = [titleFrom(session.topic)];
    const warnings = splitSentences(session.answers.warnings.join('. '));
    const allText = [session.topic, ...session.free, ...Object.values(session.answers).flat()].join(' ');
    const tags = [...new Set(tokensOf(allText).filter((t) => t.length > 2))].slice(0, 40);
    return {
      id: 'g_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title: titleFrom(session.topic),
      lang: meta.lang || 'hi-IN',
      guru: { name: meta.name || 'Guru', city: meta.city || '', trade: meta.trade || '' },
      signs: session.answers.signs.join(' '),
      cause: session.answers.cause.join(' '),
      tools: splitList(session.answers.tools.join(', ')),
      steps: steps.map((text) => ({ text, risky: isRisky(text) })),
      warnings: warnings.map((text) => ({ text, risky: true })),
      tags,
      createdAt: new Date().toISOString(),
      fixed: 0, notFixed: 0, thanks: 0,
      sample: false,
      needsReview: !!meta.needsReview,
    };
  }
  function summaryOf(guide) {
    const first = guide.steps[0] ? guide.steps[0].text : '';
    return first.replace(/[.।]$/, '') + '.';
  }

  // ---------- 7. search by meaning (synonyms + TF-IDF), works across Hinglish / English / native words ----------
  const STOP = new Set(('the a an is are to of in on at for and or ho hai hain raha rahi rahe ka ki ke ko se me mein par bhi bahut kya kaise how what when my i it does do marne maarne maar karo kar karna kare bhi tha thi').split(' '));
  const SYN = {
    nahi: 'not', nahin: 'not', nhi: 'not', नहीं: 'not', not: 'not',
    chalu: 'start', chalti: 'start', start: 'start', starts: 'start', starting: 'start', started: 'start', staart: 'start', स्टार्ट: 'start',
    bike: 'bike', motorcycle: 'bike', scooter: 'bike', बाइक: 'bike',
    petrol: 'fuel', fuel: 'fuel', पेट्रोल: 'fuel',
    plug: 'plug', प्लग: 'plug', spark: 'spark', चिंगारी: 'spark', kick: 'kick', किक: 'kick',
    trip: 'trip', tripping: 'trip', trips: 'trip', tripped: 'trip', girta: 'trip', ट्रिप: 'trip', ட்ரிப்: 'trip',
    mcb: 'mcb', fuse: 'mcb', एमसीबी: 'mcb', எம்சிபி: 'mcb',
    bijli: 'electric', current: 'electric', electric: 'electric', electrical: 'electric', बिजली: 'electric',
    wire: 'wire', wiring: 'wire', taar: 'wire', तार: 'wire',
    baar: 'repeat', baaar: 'repeat', repeatedly: 'repeat', again: 'repeat',
    patte: 'leaf', patta: 'leaf', leaf: 'leaf', leaves: 'leaf', पत्ते: 'leaf', இலை: 'leaf', ఆకులు: 'leaf', aaku: 'leaf', aakulu: 'leaf',
    peele: 'yellow', peela: 'yellow', pila: 'yellow', pili: 'yellow', yellow: 'yellow', yellowing: 'yellow', पीले: 'yellow', పసుపు: 'yellow', pasupu: 'yellow',
    dhan: 'paddy', dhaan: 'paddy', paddy: 'paddy', rice: 'paddy', धान: 'paddy', వరి: 'paddy', vari: 'paddy',
    fasal: 'crop', crop: 'crop', kheti: 'crop', फसल: 'crop',
    engine: 'engine', इंजन: 'engine', knock: 'knock', knocking: 'knock',
  };
  function normTokens(text) {
    const out = [];
    for (let t of tokensOf(text)) {
      if (STOP.has(t)) continue;
      if (SYN[t]) { out.push(SYN[t]); continue; }
      if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
      if (t.length > 5 && t.endsWith('ing')) t = t.slice(0, -3);
      out.push(SYN[t] || t);
    }
    return out;
  }
  function guideText(g) {
    return [g.title, g.title_en, (g.tags || []).join(' '), g.signs, g.signs_en, g.cause, g.cause_en,
      ...(g.steps || []).map((s) => s.text + ' ' + (s.en || ''))].filter(Boolean).join(' ');
  }
  function searchGuides(query, guides, threshold) {
    threshold = threshold == null ? 0.12 : threshold;
    const q = normTokens(query);
    if (!q.length || !guides.length) return null;
    const docs = guides.map((g) => normTokens(guideText(g)));
    const df = {};
    docs.forEach((d) => new Set(d).forEach((t) => { df[t] = (df[t] || 0) + 1; }));
    const N = docs.length;
    const idf = (t) => Math.log((N + 1) / ((df[t] || 0) + 1)) + 1;
    const vec = (toks) => { const v = {}; toks.forEach((t) => { v[t] = (v[t] || 0) + 1; }); for (const t in v) v[t] *= idf(t); return v; };
    const qv = vec(q);
    const qn = Math.sqrt(Object.values(qv).reduce((a, b) => a + b * b, 0));
    let best = null;
    docs.forEach((d, i) => {
      const dv = vec(d);
      const dn = Math.sqrt(Object.values(dv).reduce((a, b) => a + b * b, 0)) || 1;
      let dot = 0;
      for (const t in qv) if (dv[t]) dot += qv[t] * dv[t];
      let score = dot / (qn * dn);
      const titleToks = new Set(normTokens(guides[i].title + ' ' + (guides[i].title_en || '')));
      const overlap = [...new Set(q)].filter((t) => titleToks.has(t)).length;
      score += 0.08 * overlap;
      if (!best || score > best.score) best = { guide: guides[i], score };
    });
    return best && best.score >= threshold ? best : null;
  }

  return {
    cleanTranscript, parseLanguageChoice, parseRole, parseStepNumber, intent, highlightHTML,
    newSession, nextSlot, addAnswer, replaceEverywhere, covered,
    findCriticalItems, isRisky, buildGuide, summaryOf, searchGuides, splitSteps, splitList, normTokens,
  };
});
