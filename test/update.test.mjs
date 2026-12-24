// 检查更新（core/update.mjs）：下载是假的，签名和文件是真的。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createUpdater, readManifest, RETRY_MS, WAIT_MS } from '../core/update.mjs';
import { signManifest } from '../scripts/release.mjs';
import { STRINGS } from '../core/i18n.mjs';
import { forAll, inTemp, source, T0, until } from './helpers.mjs';

const pair = () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return { privateKey, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
};
const KEY = pair();
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const release = (version, body = Buffer.from(`安装包 ${version}`), at = T0, key = KEY) => ({ body, m: signManifest({ version, file: `Agent-Island-${version}.exe`, size: body.length, sha256: sha256(body), at }, key.privateKey) });

/** 一个灵动岛（装着 1.0.0）配一个发布页。site 随时能换；offline 时什么都连不上。 */
function world(dir, more = {}) {
  const w = { now: T0, site: release('1.0.0'), offline: false, calm: true, asked: [], launched: [], got: [], logs: [], tried: null, ...more };
  w.u = createUpdater({
    version: '1.0.0', publicKey: KEY.publicKey, base: 'x:', dir: path.join(dir, 'update'), now: () => w.now, log: (s) => w.logs.push(s), onChange() {},
    async get(url) {
      w.got.push(url);
      if (w.offline) throw new Error('断网');
      if (url === 'x:/latest/download/latest.json') return new Response(JSON.stringify(w.site.m));
      if (url === `x:/download/v${w.site.m.version}/${w.site.m.file}`) return new Response(w.served ?? w.site.body);
      return new Response('', { status: 404 });
    },
    calm: (asked) => (w.asked.push(asked), typeof w.calm === 'function' ? w.calm(asked) : w.calm),
    tried: w.tried,
    setTried: (x) => (w.tried = x),
    async launch(file) {
      if (w.blocked) throw new Error('拦了');
      w.launched.push(fs.readFileSync(file, 'utf8'));
    },
  });
  // 做的事都等它做完：三个动作都把正在做的那件事交出来。
  const doing = [];
  w.do = (what) => void doing.push(w.u[what]());
  w.settle = async () => { while (doing.length) await doing.shift(); };
  w.step = () => w.u.step();
  return w;
}

test('装好打开时安装包还没退出、删不掉：照样开得起来，等它退了再删', () =>
  inTemp(async (dir) => {
    const box = path.join(dir, 'update');
    fs.mkdirSync(box);
    fs.writeFileSync(path.join(box, 'Agent-Island-1.0.0.exe'), 'x');
    // Windows 上，有程序把这个文件夹当工作目录时它删不掉，和安装包还开着一样。
    const installer = spawn(process.execPath, ['-e', 'console.log(1); setTimeout(() => {}, 1200)'], { cwd: box, stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((r) => installer.stdout.once('data', r));
    const w = world(dir, { tried: { version: '1.0.0', at: T0 } });
    assert.deepEqual([w.tried, w.u.view()], [null, { state: 'idle' }]);
    await until(() => !fs.existsSync(box), 10_000);
  }));

test('签名：少一个字、换一个数、换一把钥匙签的都不认；原样的认', () =>
  forAll(200, async (r) => {
    const { m } = release(`${r.int(0, 9)}.${r.int(0, 20)}.${r.int(0, 99)}`);
    const { signature, ...plain } = m;
    assert.deepEqual(await readManifest(JSON.stringify(m), KEY.publicKey), plain);
    const k = r.pick(Object.keys(plain));
    const other = { ...m, [k]: typeof m[k] === 'number' ? m[k] + 1 : k === 'version' ? '99.0.0' : k === 'file' ? 'x.exe' : sha256(String(r.int(0, 1e9))) };
    assert.equal(await readManifest(JSON.stringify(other), KEY.publicKey), null, k);
    assert.equal(await readManifest(JSON.stringify(m), pair().publicKey), null);
    assert.equal(await readManifest(JSON.stringify(m).slice(0, r.int(0, 50)), KEY.publicKey), null);
    assert.equal(await readManifest(JSON.stringify(m), ''), null);
  }));

test('签过名的也只认老实的文件名和版本号：安装包写不到更新目录外面去', async () => {
  for (const bad of [{ file: '..\\x.exe' }, { file: '../x.exe' }, { file: 'x.bat' }, { version: '1.0' }, { version: '1.0.0/../..' }, { size: 0 }, { at: null }]) {
    assert.equal(await readManifest(JSON.stringify(signManifest({ ...release('1.0.1').m, ...bad }, KEY.privateKey)), KEY.publicKey), null, JSON.stringify(bad));
  }
});

test('自己更新：后台下好，发布满 2 小时、手上没有活才装；装的就是签过名的那一份', () =>
  inTemp(async (dir) => {
    const w = world(dir);
    await w.u.check();
    assert.deepEqual(w.u.view(), { state: 'latest' });
    w.site = release('1.0.1');
    await w.u.check();
    assert.deepEqual(w.u.view(), { state: 'ready', version: '1.0.1' });
    w.now = T0 + WAIT_MS - 1;
    await w.step();
    assert.deepEqual([w.launched, w.asked], [[], []], '没到时候不装');
    w.now = T0 + WAIT_MS;
    w.calm = false;
    await w.step();
    assert.deepEqual([w.launched, w.asked], [[], [false]], '手上有活不装');
    w.calm = true;
    await w.step();
    await w.step();
    assert.deepEqual(w.launched, ['安装包 1.0.1'], '只装一次');
    assert.deepEqual(w.tried, { version: '1.0.1', at: w.now });
    assert.deepEqual(w.u.view(), { state: 'installing', version: '1.0.1' });
  }));

test('用户点了：不等 2 小时，查、下、装一口气；手上有活就等到做完', () =>
  inTemp(async (dir) => {
    const w = world(dir, { calm: false });
    w.site = release('1.0.1');
    await w.u.ask();
    await w.step();
    assert.deepEqual([w.u.view(), w.launched], [{ state: 'waiting', version: '1.0.1' }, []]);
    w.calm = true;
    await w.step();
    assert.deepEqual([w.launched, w.asked.every(Boolean)], [['安装包 1.0.1'], true]);
  }));

test('两小时里撤回了、换了新的：之前下好的不装', () =>
  inTemp(async (dir) => {
    const w = world(dir);
    w.site = release('1.0.1');
    await w.u.check();
    w.site = release('1.0.0');
    w.now += WAIT_MS;
    await w.step();
    assert.deepEqual([w.launched, w.u.view()], [[], { state: 'latest' }], '撤回：换回上一版，不倒着装');
    w.site = release('1.0.2');
    await w.u.check();
    w.site = release('1.0.3', undefined, w.now);
    await w.step();
    assert.deepEqual([w.launched, w.u.view()], [[], { state: 'ready', version: '1.0.3' }], '出了更新的：换成它，重新等 2 小时');
    assert.deepEqual(fs.readdirSync(path.join(dir, 'update')), ['Agent-Island-1.0.3.exe'], '旧安装包不留');
  }));

test('不对的不装：别人签的、内容被换过的、下好以后又被改过的', () =>
  inTemp(async (dir) => {
    const w = world(dir);
    w.site = release('1.0.1', undefined, T0, pair());
    await w.u.ask();
    assert.deepEqual(w.u.view(), { state: 'failed', why: 'update_bad_file' });
    w.site = release('1.0.1');
    for (const served of ['安装包 1.0.X', '安装包 1.0.1 多一截', '安']) {
      w.served = served;
      await w.u.ask();
      assert.deepEqual(w.u.view(), { state: 'failed', why: 'update_bad_file' }, served);
      assert.ok(!fs.existsSync(path.join(dir, 'update', w.site.m.file)), '核对没过的不留正式名字');
    }
    w.served = null;
    await w.u.check();
    fs.writeFileSync(path.join(dir, 'update', w.site.m.file), '安装包 9.9.9');
    w.u.ask();
    await w.step();
    assert.deepEqual([w.launched, w.u.view()], [[], { state: 'failed', why: 'update_bad_file' }]);
    await w.u.ask();
    await w.step();
    assert.deepEqual(w.launched, ['安装包 1.0.1'], '再点一次重新下，装得上');
  }));

test('没成的：用户点的说出来，自己定时查的不打扰；装不上的那一版自己不接着试，隔一天或者用户点了再试', () =>
  inTemp(async (dir) => {
    const w = world(dir, { offline: true });
    await w.u.check();
    assert.deepEqual(w.u.view(), { state: 'idle' });
    await w.u.ask();
    assert.deepEqual(w.u.view(), { state: 'failed', why: 'update_offline' });
    Object.assign(w, { offline: false, blocked: true, site: release('1.0.1') });
    await w.u.ask();
    await w.step();
    assert.deepEqual(w.u.view(), { state: 'failed', why: 'update_blocked' });

    // 装了、重开了，还是旧版：换文件没成功。
    const again = world(dir, { site: w.site, tried: { version: '1.0.1', at: T0 }, now: T0 + WAIT_MS });
    assert.deepEqual(again.u.view(), { state: 'failed', why: 'update_last_failed' });
    await again.u.check();
    await again.step();
    assert.deepEqual(again.launched, [], '不接着试，不然会一直重开');
    await again.u.ask();
    await again.step();
    assert.deepEqual(again.launched, ['安装包 1.0.1']);
    const later = world(dir, { site: w.site, tried: { version: '1.0.1', at: T0 }, now: T0 + RETRY_MS });
    await later.u.check();
    await later.step();
    assert.deepEqual(later.launched, ['安装包 1.0.1']);
  }));

test('随便怎么来（点、定时查、断网、撤回、发新版、来活）：装的永远是当时发布页上那一版的原样，不倒着装，没到 2 小时又没人点过的不装', () =>
  forAll(60, (r) =>
    inTemp(async (dir) => {
      const w = world(dir, { calm: () => r.bool(0.7) });
      let clicked = false;
      let n = 0;
      for (let i = 0; i < 25 && !w.launched.length; i++) {
        const act = r.pick(['ask', 'check', 'step', 'step', 'wait', 'publish', 'withdraw', 'offline', 'tamper']);
        if (['ask', 'check', 'step'].includes(act)) w.do(act);
        if (act === 'ask') clicked = true;
        if (act === 'wait') w.now += r.pick([1000, WAIT_MS]);
        if (act === 'publish') w.site = release(`1.0.${++n}`, undefined, w.now);
        if (act === 'withdraw') w.site = release('1.0.0');
        if (act === 'offline') w.offline = r.bool(0.4);
        if (act === 'tamper') w.served = r.pick([null, null, '假的']);
        if (r.bool()) await w.settle();
      }
      await w.settle();
      assert.ok(w.launched.length <= 1);
      if (!w.launched.length) return;
      assert.match(w.launched[0], /^安装包 1\.0\.[1-9]\d*$/);
      assert.equal(w.tried.version, w.launched[0].slice(4));
      assert.ok(clicked || w.now >= release(w.tried.version).m.at + WAIT_MS);
    })));

test('界面上说得出每一种没成的原因', () => {
  for (const [, why] of source('core/update.mjs').matchAll(/'(update_\w+)'/g)) assert.ok(STRINGS.zh[why] && STRINGS.en[why], why);
});
