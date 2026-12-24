// 检查更新（只管用安装包装的那种；从源码跑的改了代码会自己重开）。做法和 Uploader 一样：
// 定时看有没有新版，先在后台下好；发布满 2 小时、手上没有活时才自己装，用户点了就不等这 2 小时。
// 安装包用私钥签名，程序里只有公钥（core/release.mjs）：签名或内容对不上的一律不装。
// 联网、开安装包这些由调用方给（main.mjs），测试换成假的。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isNewer } from './providers.mjs';
import { HOUR, MIN } from './text.mjs';

export const CHECK_MS = 30 * MIN;
export const WAIT_MS = 2 * HOUR; // 刚发的版本先放一放：发现有问题还来得及撤回
export const RETRY_MS = 24 * HOUR; // 装过一次没装上的，自己不再接着试，免得反复重开
const STALL_MS = MIN; // 这么久一个字节都没来就算断了

/** 签名盖住的内容：哪一版、哪个文件、多大、内容的指纹、什么时候发的。顺序和写法两边（发版、核对）必须一样。 */
const signedText = ({ version, file, size, sha256, at }) => Buffer.from(JSON.stringify([version, file, size, sha256, at]));

export const signManifest = (m, privateKey) => ({ ...m, signature: crypto.sign(null, signedText(m), privateKey).toString('base64') });

/** 更新信息读回来：写法不对、签名对不上都是 null。 */
export function readManifest(text, publicKey) {
  try {
    const { signature, ...m } = JSON.parse(text);
    if (!/^\d+\.\d+\.\d+$/.test(m.version) || !/^[\w.-]+\.exe$/.test(m.file) || !(m.size > 0) || !/^[0-9a-f]{64}$/.test(m.sha256) || !Number.isFinite(m.at)) return null;
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify(null, signedText(m), key, Buffer.from(signature, 'base64')) ? m : null;
  } catch {
    return null;
  }
}

/** 这个文件就是更新信息里说的那个：大小、指纹都对。 */
export async function sameFile(file, m) {
  if (fs.statSync(file, { throwIfNoEntry: false })?.size !== m.size) return false;
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex') === m.sha256;
}

class Failed extends Error {} // message 是界面上那句话的键

/**
 * io：
 *   version, publicKey, base（发布页地址）, dir（安装包下到哪）
 *   get(url, signal) 拿一个网络回应；calm(asked) 现在装不装得了：asked 是用户点的，不是就要真的闲着
 *   tried 上次装的是哪一版、什么时候 { version, at } 或 null；setTried(x) 记下来（null：装上了，不用记了）；launch(file) 开安装包，灵动岛随后退出
 *   now, log, onChange（状态变了）
 */
export function createUpdater(io) {
  let view = { state: 'idle' };
  let ready = null; // 下好了、核对过的那一版
  let asked = false; // 用户点了：不等 2 小时
  let running = null; // 正在查、正在下
  let installing = false;
  let notBefore = 0;

  const show = (state, more = {}) => {
    const next = { state, ...more };
    if (JSON.stringify(next) === JSON.stringify(view)) return;
    view = next;
    io.onChange();
  };
  /** 没成：用户点的才说出来，自己定时查的（多半是没联网）只记日志，下次再试。 */
  const fail = (e) => {
    const why = e instanceof Failed ? e.message : 'update_offline';
    io.log(`更新没成（${why}）：${e.cause?.message ?? e.message}`);
    if (asked) show('failed', { why });
    else if (ready) show('ready', { version: ready.version });
    else show('idle');
    asked = false;
  };

  async function latest() {
    const res = await io.get(`${io.base}/latest/download/latest.json`, AbortSignal.timeout(20_000));
    if (!res.ok) throw new Error(`更新信息 ${res.status}`);
    const m = readManifest(await res.text(), io.publicKey);
    if (!m) throw new Failed('update_bad_file', { cause: new Error('更新信息的签名对不上') });
    return m;
  }

  /** 下到旁边的临时文件，核对过才换成正式的名字；下过、内容没变的直接用。 */
  async function download(m) {
    const file = path.join(io.dir, m.file);
    if (await sameFile(file, m)) return file;
    fs.rmSync(io.dir, { recursive: true, force: true });
    fs.mkdirSync(io.dir, { recursive: true });
    const stop = new AbortController();
    let timer = null;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(new Error(`${STALL_MS / 1000} 秒没有动静`)), STALL_MS);
    };
    const part = `${file}.part`;
    const out = await fs.promises.open(part, 'w');
    try {
      alive();
      const res = await io.get(`${io.base}/download/v${m.version}/${m.file}`, stop.signal);
      if (!res.ok) throw new Error(`安装包 ${res.status}`);
      let got = 0;
      for await (const chunk of res.body) {
        alive();
        got += chunk.length;
        if (got > m.size) throw new Failed('update_bad_file', { cause: new Error('安装包比说好的大') });
        await out.write(chunk);
        show('loading', { version: m.version, percent: Math.floor((got / m.size) * 100) });
      }
    } catch (e) {
      throw e instanceof Failed ? e : new Failed('update_broken', { cause: e });
    } finally {
      clearTimeout(timer);
      await out.close();
    }
    if (!(await sameFile(part, m))) throw new Failed('update_bad_file', { cause: new Error('安装包的内容对不上') });
    fs.renameSync(part, file);
    return file;
  }

  async function look() {
    try {
      if (!ready) show('checking');
      const m = await latest();
      if (!isNewer(m.version, io.version)) {
        ready = null;
        asked = false;
        return show('latest');
      }
      if (ready?.sha256 === m.sha256) return;
      ready = null; // 换成别的版本了（或者撤回了）：之前下好的不要了
      if (!asked && io.tried?.version === m.version && io.now() - io.tried.at < RETRY_MS) return show('failed', { why: 'update_last_failed' });
      show('loading', { version: m.version, percent: 0 });
      ready = { ...m, path: await download(m) };
      show('ready', { version: m.version });
    } catch (e) {
      fail(e);
    }
  }

  async function install() {
    installing = true;
    show('installing', { version: ready.version });
    try {
      // 装之前再问一遍：这会儿可能撤回了、又出了新的。
      const m = await latest();
      if (m.sha256 !== ready.sha256) {
        ready = null;
        installing = false;
        return check();
      }
      if (!(await sameFile(ready.path, m))) {
        ready = null;
        throw new Failed('update_bad_file', { cause: new Error('下好的安装包被改过') });
      }
      if (!io.calm(asked)) return void (installing = false); // 问的这一会儿来了活：下一秒接着等
      io.setTried({ version: m.version, at: io.now() });
      await io.launch(ready.path).catch((e) => {
        throw new Failed('update_blocked', { cause: e });
      });
    } catch (e) {
      installing = false;
      notBefore = io.now() + CHECK_MS;
      fail(e);
    }
  }

  /** 查一遍，有新版就下好。正在查就等那一遍。 */
  function check() {
    running ??= look().finally(() => (running = null));
    return running;
  }

  if (io.tried && isNewer(io.tried.version, io.version)) view = { state: 'failed', why: 'update_last_failed' };
  else if (io.tried) {
    io.log(`更新到 ${io.version} 了`);
    io.setTried(null);
    // 安装包打开灵动岛以后才退出，这会儿还删不掉它：隔一会儿再试，最多约 15 秒。
    fs.promises.rm(io.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 }).catch((e) => io.log(`用过的安装包没删掉：${e.message}`));
  }

  return {
    view: () => view,
    check: () => (installing ? undefined : check()),
    /** 用户点了：有下好的马上装，没有就查、下、接着装。 */
    ask() {
      if (installing) return;
      asked = true;
      notBefore = 0;
      if (!ready) return check();
    },
    /** 每秒看一次：下好了、到时候了、手上没有活就装。 */
    step() {
      if (!ready || installing || running) return;
      const now = io.now();
      if (now < notBefore || (!asked && now < ready.at + WAIT_MS)) return;
      if (io.calm(asked)) return install();
      show(asked ? 'waiting' : 'ready', { version: ready.version });
    },
  };
}
