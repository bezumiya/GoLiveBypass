import assert from 'node:assert/strict';
import { announcement, SITE_DOWNLOADS_URL } from '../.agents/skills/golive-release/scripts/discord-announcement.mjs';

const stable = announcement(
  {
    tag_name: 'v2.0.25',
    draft: false,
    prerelease: false,
    html_url: 'https://github.com/bezumiya/GoLiveBypass/releases/tag/v2.0.25',
    assets: [{ name: 'GoLiveBypass-2.0.25.exe' }, { name: 'GoLiveBypass-2.0.25.AppImage' }],
  },
  'Melhorias de estabilidade.',
  'everyone',
);

assert.equal(SITE_DOWNLOADS_URL, 'https://golivebypass.dev/downloads');
assert.ok(stable.content.includes('Download: https://golivebypass.dev/downloads'));
assert.ok(!stable.content.includes('github.com/bezumiya/GoLiveBypass/releases/tag/v2.0.25'));
assert.deepEqual(stable.allowed_mentions, { parse: ['everyone'] });

const beta = announcement(
  {
    tag_name: 'v2.1.0-beta.1',
    draft: false,
    prerelease: true,
    html_url: 'https://github.com/bezumiya/GoLiveBypass/releases/tag/v2.1.0-beta.1',
    assets: [{ name: 'GoLiveBypass-2.1.0-beta.1.exe' }],
  },
  'Teste inicial.',
);

assert.ok(beta.content.includes('Download: https://golivebypass.dev/downloads'));
assert.deepEqual(beta.allowed_mentions, { parse: [] });

console.log('OK: discord-announcement.mjs aponta todos os avisos para https://golivebypass.dev/downloads');
