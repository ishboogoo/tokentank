'use strict';
// Every platform the widget knows. To add one, see CONTRIBUTING.md.
//
// kind:  'spend'   the API reports money spent over time (bar fills up, or drains credits you add)
//        'balance' the API reports the money left on the account (bar drains)
//        'quota'   the API reports usage against a plan allowance with a reset date
const anthropic = require('./anthropic');
const openai = require('./openai');
const xai = require('./xai');
const manual = require('./manual');
const demo = require('./demo');
const { openrouter, deepseek, kimi, elevenlabs } = require('./balances');
const { together, fireworks } = require('./spendapis');

const TYPES = {
  anthropic: {
    label: 'Claude (Anthropic API)',
    name: 'Claude',
    kind: 'spend',
    keyLabel: 'Admin API key',
    keyHint: 'starts with sk-ant-admin',
    keyUrl: 'https://platform.claude.com/keys/admin-keys',
    impl: anthropic,
  },
  openai: {
    label: 'OpenAI API',
    name: 'OpenAI',
    kind: 'spend',
    keyLabel: 'Admin key',
    keyHint: 'starts with sk-admin-',
    keyUrl: 'https://platform.openai.com/settings/organization/admin-keys',
    impl: openai,
  },
  xai: {
    label: 'Grok (xAI API)',
    name: 'Grok',
    kind: 'spend',
    keyLabel: 'Management key',
    keyHint: '',
    keyUrl: 'https://console.x.ai',
    teamUrl: 'https://console.x.ai/team/default/settings/team',
    hasBalanceApi: true,
    impl: xai,
  },
  openrouter: {
    label: 'OpenRouter',
    name: 'OpenRouter',
    kind: 'balance',
    keyLabel: 'Management key',
    keyHint: '',
    keyUrl: 'https://openrouter.ai/settings/management-keys',
    impl: openrouter,
  },
  deepseek: {
    label: 'DeepSeek API',
    name: 'DeepSeek',
    kind: 'balance',
    keyLabel: 'API key',
    keyHint: 'starts with sk-',
    keyUrl: 'https://platform.deepseek.com',
    impl: deepseek,
  },
  kimi: {
    label: 'Kimi (Moonshot AI API)',
    name: 'Kimi',
    kind: 'balance',
    keyLabel: 'API key',
    keyHint: 'from platform.kimi.ai',
    keyUrl: 'https://platform.kimi.ai',
    impl: kimi,
  },
  elevenlabs: {
    label: 'ElevenLabs',
    name: 'ElevenLabs',
    kind: 'quota',
    keyLabel: 'API key',
    keyHint: '',
    keyUrl: 'https://elevenlabs.io/app',
    impl: elevenlabs,
  },
  together: {
    label: 'Together AI',
    name: 'Together AI',
    kind: 'spend',
    keyLabel: 'Organization API key',
    keyHint: '',
    keyUrl: 'https://api.together.ai',
    impl: together,
  },
  fireworks: {
    label: 'Fireworks AI',
    name: 'Fireworks',
    kind: 'spend',
    keyLabel: 'API key',
    keyHint: '',
    keyUrl: 'https://app.fireworks.ai',
    extraField: { key: 'accountId', label: 'Account ID', placeholder: 'your Fireworks account ID' },
    impl: fireworks,
  },
  manual: {
    label: 'Other (enter numbers yourself)',
    name: 'Other',
    kind: 'spend',
    keyLabel: null,
    impl: manual,
  },
};

// Where to click once the "Get key" page opens. Taken from each vendor's own
// docs and help center (checked December 2026). Steps marked in README as
// unconfirmed describe the section rather than an exact button name.
const GUIDES = {
  anthropic: [
    'Sign in to the Claude Console. The Admin keys page opens.',
    'Click "Create admin key", give it a name and an expiry, then click Add.',
    'Copy the key (it starts with sk-ant-admin). It is shown only once.',
    'No Admin keys page? Admin keys need an organization and the admin role. Set one up under Settings > Organization.',
  ],
  openai: [
    'Sign in to the OpenAI platform. The Admin keys page opens.',
    'Click "Create new admin key". Only organization owners can do this.',
    'Copy the key (it starts with sk-admin-). It is shown only once. This is not a normal API key.',
  ],
  xai: [
    'Sign in to the xAI console.',
    'Open Settings > Management Keys and click "Create management key". This is not a normal API key.',
    'Copy the key and paste it below. The widget finds your Team ID from the key.',
  ],
  openrouter: [
    'Sign in to OpenRouter. The Management keys page opens.',
    'Click "Create New Key", give it a name, and choose "Read only" if offered.',
    'Copy the key. A normal API key won\'t work: the balance needs a management key.',
  ],
  deepseek: [
    'Sign in to the DeepSeek platform.',
    'Open the API keys section and create a new key.',
    'Copy the key (it starts with sk-). It is shown only once.',
  ],
  kimi: [
    'Sign in to the Kimi platform (platform.kimi.ai).',
    'Open the API keys section and create a new key.',
    'Copy the key. Keys from the China site (platform.kimi.com) won\'t work here.',
  ],
  elevenlabs: [
    'Sign in to ElevenLabs.',
    'Open your profile or Settings, then API keys, and create a key.',
    'If it asks for permissions, allow reading your user and subscription info.',
  ],
  together: [
    'Sign in to Together AI.',
    'Open Settings > API keys and create an organization key, not a project key.',
    'Copy the key and paste it below.',
  ],
  fireworks: [
    'Sign in to Fireworks AI.',
    'Open Settings > API keys and create a key.',
    'Copy the key, and your account ID from your account settings.',
  ],
};

module.exports = { TYPES, GUIDES, demo };
