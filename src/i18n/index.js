'use strict';
// Tokentank's interface languages. English is written in the code itself; other
// languages translate those English strings (see ja.js). T('{n} days', { n: 3 })
// fills {n}. Shared by the app (required) and the window (loaded as a plain script).
//
// Adding a language: copy ja.js, translate every value, add it to CATALOGS below
// and to the window's index.html, and `npm test` checks nothing is missing.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ja'));
  else root.I18n = factory(root.TOKENTANK_JA);
})(typeof self !== 'undefined' ? self : this, function (ja) {
  const CATALOGS = { ja };
  const LANGUAGES = [['en', 'English'], ['ja', '日本語']];
  let lang = 'en';
  let system = '';

  // 'auto' (the default) follows the computer's language; anything we don't have is English.
  function resolve(pref, systemLocale) {
    if (pref && pref !== 'auto' && CATALOGS[pref]) return pref;
    if (pref === 'en') return 'en';
    return /^ja\b/i.test(String(systemLocale || '')) ? 'ja' : 'en';
  }
  function setLanguage(pref, systemLocale) {
    system = String(systemLocale || '');
    lang = resolve(pref, systemLocale);
    return lang;
  }
  function T(s, vars) {
    const cat = CATALOGS[lang];
    let out = cat && Object.prototype.hasOwnProperty.call(cat, s) ? cat[s] : s;
    if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
    return out;
  }
  // For dates and numbers: Japanese formats in Japanese; in English, the computer's
  // own English format (en-GB, en-AU...), or US English on a non-English computer.
  function locale() {
    if (lang === 'ja') return 'ja-JP';
    return /^en\b/i.test(system) ? system : 'en-US';
  }
  return { T, setLanguage, resolve, language: () => lang, locale, LANGUAGES, CATALOGS };
});
