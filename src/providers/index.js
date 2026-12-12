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
    // Credit balance and purchases (Claude Help Center, "API credits").
    billingUrl: 'https://platform.claude.com/settings/billing',
    billingLabel: 'Open Claude billing',
    // Usage allowance in the Claude apps (claude.ai Settings > Usage). Not part of
    // the API numbers above; here so you can check it next to your API credits.
    usageUrl: 'https://claude.ai/settings/usage',
    usageLabel: 'Open Claude Duet usage',
    impl: anthropic,
  },
  openai: {
    label: 'OpenAI API',
    name: 'OpenAI',
    kind: 'spend',
    keyLabel: 'Admin key',
    keyHint: 'starts with sk-admin-',
    keyUrl: 'https://platform.openai.com/settings/organization/admin-keys',
    // Credit balance and grants (OpenAI API docs, "Spend limits").
    billingUrl: 'https://platform.openai.com/settings/organization/billing',
    billingLabel: 'Open OpenAI billing',
    impl: openai,
  },
  xai: {
    label: 'Grok (xAI API)',
    name: 'Grok',
    kind: 'spend',
    keyLabel: 'Management key',
    keyHint: '',
    // xAI's docs say Settings > Management Keys, but in December 2026 many accounts
    // don't show that page, so setup offers typing the numbers in first.
    // xAI's guide: management keys are made in the Grok Console under
    // Settings > Management Keys. (The guide also shows the API's base address,
    // management-api.x.ai, which isn't a web page and answers 404 in a browser.)
    keyUrl: 'https://console.x.ai',
    keyLinkLabel: 'Open the xAI console',
    guideUrl: 'https://docs.grok.com/developers/management-api-guide',
    guideLabel: 'Read xAI’s guide',
    // Credit balance and usage (xAI docs, "Billing").
    billingUrl: 'https://console.x.ai/team/default/billing',
    billingLabel: 'Open xAI Usage & Billing',
    manualFirst: true,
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
    keyUrl: 'https://platform.deepseek.com/api_keys',
    impl: deepseek,
  },
  kimi: {
    label: 'Kimi (Moonshot AI API)',
    name: 'Kimi',
    kind: 'balance',
    keyLabel: 'API key',
    keyHint: 'from platform.kimi.ai',
    keyUrl: 'https://platform.kimi.ai/console/api-keys',
    impl: kimi,
  },
  elevenlabs: {
    label: 'ElevenLabs',
    name: 'ElevenLabs',
    kind: 'quota',
    keyLabel: 'API key',
    keyHint: '',
    keyUrl: 'https://elevenlabs.io/app/developers/api-keys',
    impl: elevenlabs,
  },
  together: {
    label: 'Together AI',
    name: 'Together AI',
    kind: 'spend',
    keyLabel: 'Organization API key',
    keyHint: '',
    keyUrl: 'https://api.together.ai/settings/organization/~current/api-keys',
    // Credits and balance (Together AI docs, "Billing credits").
    billingUrl: 'https://api.together.ai/settings/organization/~current/billing',
    billingLabel: 'Open Together AI billing',
    impl: together,
  },
  fireworks: {
    label: 'Fireworks AI',
    name: 'Fireworks',
    kind: 'spend',
    keyLabel: 'API key',
    keyHint: '',
    keyUrl: 'https://app.fireworks.ai/settings/users/api-keys',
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
    'No Admin keys page? Admin keys need an organization and the admin role. Set one up under Settings > Organization (platform.claude.com/settings/organization).',
  ],
  openai: [
    'Sign in to the OpenAI platform. The Admin keys page opens.',
    'Click "Create new admin key". Only organization owners can do this.',
    'Copy the key (it starts with sk-admin-). It is shown only once. This is not a normal API key.',
  ],
  xai: [
    'In the xAI console, open Settings > Management Keys and click "Create management key". This is not a normal API key.',
    'That page may only appear for some accounts or roles. If you don\'t see it, go back and type your numbers in instead.',
    'Copy the key and paste it below. Tokentank finds your Team ID from the key.',
  ],
  openrouter: [
    'Sign in to OpenRouter. The Management keys page opens.',
    'Click "Create New Key", give it a name, and choose "Read only" if offered.',
    'Copy the key. A normal API key won\'t work: the balance needs a management key.',
  ],
  deepseek: [
    'Sign in to the DeepSeek platform. The API keys page opens.',
    'Click "Create new API key" and give it a name.',
    'Copy the key (it starts with sk-). It is shown only once.',
  ],
  kimi: [
    'Sign in to the Kimi platform. The API keys page opens.',
    'Create a new key and give it a name.',
    'Copy the key. Keys from the China site (platform.kimi.com) won\'t work here.',
  ],
  elevenlabs: [
    'Sign in to ElevenLabs. The API Keys page opens (MCP and API > API Keys).',
    'Create a key. If you limit its scope, allow reading your user and subscription.',
    'Copy the key. Personal keys need a full seat; on a team, a workspace admin can make a service account key.',
  ],
  together: [
    'Sign in to Together AI. The Organization API Keys page opens.',
    'Click "Create key". Only organization admins can, and not on the Limited tier.',
    'Copy the key (it starts with tgo_v1_). A project key (tgp_v1_) won\'t work.',
  ],
  fireworks: [
    'Sign in to Fireworks AI. The API keys page opens.',
    'Create a key and give it a name.',
    'Copy the key, and your account ID from your account settings.',
  ],
};

module.exports = { TYPES, GUIDES, demo };
