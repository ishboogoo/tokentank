'use strict';
// For services with no usage API (for example Gemini, Muse, ChatGPT plans):
// you type the number yourself in Settings.
const { aggregate } = require('../core/aggregate');

async function fetchUsage({ options = {} }) {
  const spent = Number(options.manualSpent) || 0;
  return aggregate(spent ? [{ label: 'Entered by you', usd: spent }] : [], {
    note: 'Numbers entered by hand in Settings.',
  });
}

module.exports = { fetchUsage };
