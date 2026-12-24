// 发版和安装包：真的打包要 Electron 和 NSIS，在发版的电脑上做；这里守的是带哪些文件、签名对得上、更新日志写了。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PUBLIC_KEY, RELEASES } from '../core/release.mjs';
import { readManifest, sameFile } from '../core/update.mjs';
import { manifestOf, notesOf, publicKeyOf } from '../scripts/release.mjs';
import { code, CORE, inTemp, source } from './helpers.mjs';

const { version } = JSON.parse(source('package.json'));

test('发版签的，灵动岛认；换个字节就不认', () =>
  inTemp(async (dir) => {
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    const file = path.join(dir, 'Agent-Island-1.2.3.exe');
    fs.writeFileSync(file, '安装包');
    const m = readManifest(JSON.stringify(await manifestOf(file, '1.2.3', privateKey, 5)), publicKeyOf(privateKey));
    assert.deepEqual([m.version, m.file, m.at, await sameFile(file, m)], ['1.2.3', 'Agent-Island-1.2.3.exe', 5, true]);
    fs.writeFileSync(file, '安装色');
    assert.equal(await sameFile(file, m), false);
  }));

test('程序用到的文件，安装包里都带着；测试和打包脚本不带', () => {
  const files = [.../const APP_FILES = \[([^\]]+)\]/.exec(code('scripts/release.mjs'))[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const packed = (f) => files.some((x) => f === x || f.startsWith(`${x}/`));
  for (const f of files) assert.ok(fs.existsSync(new URL(`../${f}`, import.meta.url)), f);
  const used = ['main.mjs', ...CORE, 'ui/index.html', 'bin/ask-gemini.cmd', 'skills/ask-gemini/SKILL.md'];
  for (const [, a] of code('main.mjs').matchAll(/from '\.\/([^']+)'/g)) used.push(a);
  for (const [, a] of code('main.mjs').matchAll(/path\.join\(HERE, ((?:'[\w.-]+'(?:, )?)+)\)/g)) used.push([...a.matchAll(/'([^']+)'/g)].map((m) => m[1]).join('/'));
  for (const f of used) if (!['package.json', 'node_modules/electron/dist/Agent Island.exe'].includes(f)) assert.ok(packed(f), `${f} 没写进 APP_FILES`);
  for (const f of ['test/main.test.mjs', 'scripts/release.mjs', 'AGENTS.md', 'MEMORY.md']) assert.ok(!packed(f), f);
});

test('这一版改了什么写在 CHANGELOG.md，只取这一版的那一段', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(notesOf(source('CHANGELOG.md'), version), `CHANGELOG.md 里没有 ## ${version}`);
  assert.equal(notesOf('# 日志\n## 1.0.1\n\n新\n\n## 1.0.0\n旧\n', '1.0.1'), '新');
  assert.equal(notesOf('## 1.0.1\n新\n## 1.0.0\n旧\n', '1.0.0'), '旧');
  assert.equal(notesOf('## 1.0.10\n新', '1.0.1'), '');
});

test('更新只从写死的 https 地址拿；说明里的地址和它是同一个；公钥要么没填、要么是一把真的', () => {
  assert.match(RELEASES, /^https:\/\/github\.com\/[\w-]+\/[\w-]+\/releases$/);
  for (const f of ['README.md', 'docs/release-readme.md']) assert.ok(source(f).includes(RELEASES.replace('/releases', '')), f);
  if (PUBLIC_KEY) assert.equal(crypto.createPublicKey({ key: Buffer.from(PUBLIC_KEY, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyType, 'ed25519');
});
