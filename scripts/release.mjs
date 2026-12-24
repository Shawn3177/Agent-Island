// 发一版灵动岛给别人装。版本号只写在 package.json，这一版改了什么写在 CHANGELOG.md（给用的人看的话）。
//   node scripts/release.mjs keygen     只在第一次：做一把签名用的私钥，存在这台电脑上，打印要填进 core/release.mjs 的公钥
//   node scripts/release.mjs build      改动都提交了、测试都过了，才做安装包（dist/）
//   node scripts/release.mjs publish    签名、传到发布页，再照灵动岛的做法读回来核对。装着的 2 小时后开始自己更新
//   node scripts/release.mjs withdraw   发错了：2 小时内撤回这一版，发布页换回上一版
// 要：本机装的 NSIS（makensis）、登录过的 gh、npm install 和 npm run setup 过。
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isNewer } from '../core/providers.mjs';
import { PUBLIC_KEY, RELEASES, REPO } from '../core/release.mjs';
import { readManifest, sameFile, signManifest } from '../core/update.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = path.join(ROOT, 'dist');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist');
const KEY_FILE = path.join(os.homedir(), '.agent-island', 'release-key.pem');
const { version: VERSION } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
// 装到别人电脑上的只有这些：测试、说明、打包脚本都不带。
const APP_FILES = ['main.mjs', 'preload.cjs', 'core', 'ui', 'bin', 'skills', 'assets/icon.ico'];
const LOCALES = ['en-US.pak', 'zh-CN.pak', 'zh-TW.pak'];

// stdio 'inherit' 时 execFileSync 不收 stdout、返回 null（跑测试那次就是），兜住再 trim。
const run = (file, args, options = {}) => String(execFileSync(file, args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024, ...options }) ?? '').trim();
const stopIf = (bad, why) => {
  if (bad) throw new Error(why);
};
const installerName = (version) => `Agent-Island-${version}.exe`;
export const publicKeyOf = (privateKey) => crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');

/** 装好以后那个文件夹的样子：Electron 的运行库、灵动岛自己的程序、resources/app 里的源码。 */
export async function stage(dir, { name = 'Agent Island', version = VERSION } = {}) {
  const { islandExe } = await import('./app-exe.mjs');
  fs.rmSync(dir, { recursive: true, force: true });
  const skip = new Set(['electron.exe', 'Agent Island.exe', 'default_app.asar']);
  fs.cpSync(ELECTRON, dir, { recursive: true, filter: (from) => !skip.has(path.basename(from)) && (path.basename(path.dirname(from)) !== 'locales' || LOCALES.includes(path.basename(from))) });
  fs.writeFileSync(path.join(dir, `${name}.exe`), islandExe({ name, version }));
  const app = path.join(dir, 'resources', 'app');
  for (const f of APP_FILES) fs.cpSync(path.join(ROOT, f), path.join(app, f), { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), `${JSON.stringify({ name: name.toLowerCase().replaceAll(' ', '-'), version, type: 'module', main: 'main.mjs' }, null, 2)}\n`);
}

/** 把那个文件夹做成安装包。 */
export function pack(dir, out, { name = 'Agent Island', version = VERSION } = {}) {
  const makensis = ['C:\\Program Files (x86)\\NSIS\\makensis.exe', 'C:\\Program Files\\NSIS\\makensis.exe'].find((f) => fs.existsSync(f));
  stopIf(!makensis, '没找到 NSIS：装好 https://nsis.sourceforge.io 再来');
  const list = `${dir}.nsh`;
  fs.writeFileSync(list, fs.readdirSync(dir, { withFileTypes: true }).map((e) => `${e.isDirectory() ? 'RMDir /r' : 'Delete'} "$INSTDIR\\${e.name}"\r\n`).join(''));
  const size = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).reduce((n, e) => n + fs.statSync(path.join(e.parentPath, e.name)).size, 0);
  const defs = { NAME: name, FOLDER: name.replaceAll(' ', ''), VERSION: version, STAGE: dir, OUT: out, REMOVE_LIST: list, SIZE_KB: Math.round(size / 1024) };
  run(makensis, ['/V2', '/INPUTCHARSET', 'UTF8', ...Object.entries(defs).map(([k, v]) => `/D${k}=${v}`), path.join(ROOT, 'scripts', 'installer.nsi')]);
}

/** 更新信息：安装包是哪个、指纹多少、什么时候发的，签上名。 */
export async function manifestOf(file, version, privateKey, at = Date.now()) {
  const body = fs.readFileSync(file);
  return signManifest({ version, file: path.basename(file), size: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex'), at }, privateKey);
}

function keygen() {
  stopIf(fs.existsSync(KEY_FILE), `已经有一把了：${KEY_FILE}。换掉它，装着旧版的就再也收不到更新`);
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  console.log(`私钥存在 ${KEY_FILE}：备份一份，丢了就没法给装着的灵动岛发更新。\n公钥填进 core/release.mjs 的 PUBLIC_KEY：\n${publicKeyOf(privateKey)}`);
}

function ourKey() {
  stopIf(!fs.existsSync(KEY_FILE), `没有签名用的私钥 ${KEY_FILE}`);
  const key = crypto.createPrivateKey(fs.readFileSync(KEY_FILE));
  stopIf(publicKeyOf(key) !== PUBLIC_KEY, `${KEY_FILE} 和 core/release.mjs 里的公钥不是一对：发出去谁也装不上`);
  return key;
}

/** 发过的所有版本，撤回了的也算：同一个版本号不能发两次。 */
const released = () => JSON.parse(run('gh', ['release', 'list', '--repo', REPO, '--limit', '200', '--json', 'tagName,isDraft,isLatest']));

/** CHANGELOG.md 里这一版的那一段。 */
export function notesOf(text, version) {
  const at = text.split(/\r?\n/);
  const from = at.findIndex((l) => l.trim() === `## ${version}`);
  const rest = from < 0 ? [] : at.slice(from + 1);
  const to = rest.findIndex((l) => l.startsWith('## '));
  return rest.slice(0, to < 0 ? undefined : to).join('\n').trim();
}
const notes = () => {
  const text = notesOf(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'), VERSION);
  stopIf(!text, `CHANGELOG.md 里没有写 ${VERSION} 改了什么`);
  return text;
};

/** 交出去的必须是合进主分支的那一份。 */
function onMain() {
  stopIf(run('git', ['status', '--porcelain']), '还有没提交的改动');
  run('git', ['fetch', '-q', 'origin', 'main']);
  stopIf(run('git', ['rev-parse', 'HEAD']) !== run('git', ['rev-parse', 'origin/main']), '不是最新的主分支');
}

async function build() {
  onMain();
  ourKey();
  notes();
  run('npm.cmd', ['test'], { shell: true, stdio: 'inherit' });
  const dir = path.join(DIST, 'app');
  const out = path.join(DIST, installerName(VERSION));
  await stage(dir);
  pack(dir, out);
  fs.writeFileSync(`${out}.commit`, run('git', ['rev-parse', 'HEAD']));
  console.log(`做好了：${out}（${Math.round(fs.statSync(out).size / 1024 / 1024)} MB）`);
}

async function publish() {
  onMain();
  const key = ourKey();
  const file = path.join(DIST, installerName(VERSION));
  stopIf(!fs.existsSync(file) || fs.readFileSync(`${file}.commit`, 'utf8') !== run('git', ['rev-parse', 'HEAD']), '安装包不是用现在这份代码做的：先跑 build');
  for (const { tagName, isDraft } of released()) {
    stopIf(isDraft, `上次发 ${tagName} 没传完，留下了一份没公开的草稿：先 gh release delete ${tagName} --repo ${REPO} --yes，再发`);
    stopIf(!isNewer(VERSION, tagName.slice(1)), `${tagName} 已经发过，这一版（${VERSION}）要比它新`);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-release-'));
  try {
    const manifest = path.join(tmp, 'latest.json');
    fs.writeFileSync(manifest, JSON.stringify(await manifestOf(file, VERSION, key)));
    fs.writeFileSync(path.join(tmp, 'notes.md'), notes());
    // gh 先建草稿、文件都传完了才公开：不会有只传了一半的时候。
    run('gh', ['release', 'create', `v${VERSION}`, file, manifest, '--repo', REPO, '--title', `Agent Island ${VERSION}`, '--notes-file', path.join(tmp, 'notes.md'), '--latest']);
    const m = await onSite();
    stopIf(m?.version !== VERSION, '发布页上读回来的不是这一版，去看看出了什么事');
    const got = path.join(tmp, m.file);
    fs.writeFileSync(got, Buffer.from(await (await fetch(`${RELEASES}/download/v${VERSION}/${m.file}`)).arrayBuffer()));
    stopIf(!(await sameFile(got, m)), '发布页上的安装包和签名对不上：马上 withdraw');
    console.log(`发好了，也读回来核对过：${RELEASES}/tag/v${VERSION}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** 照灵动岛的做法读发布页：最新的是哪一版，签名对不对。 */
async function onSite() {
  const res = await fetch(`${RELEASES}/latest/download/latest.json`, { cache: 'no-store' });
  return res.ok ? readManifest(await res.text(), PUBLIC_KEY) : null;
}

async function withdraw() {
  const now = released().find((r) => r.isLatest);
  stopIf(!now, '发布页上没有正式的版本');
  run('gh', ['release', 'edit', now.tagName, '--repo', REPO, '--prerelease']);
  console.log(`撤回了 ${now.tagName}，现在最新的是 ${(await onSite())?.version ?? '没有'}。已经装上的退不回去，修好发更新的一版`);
}

const COMMANDS = { keygen, build, publish, withdraw };
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const command = COMMANDS[process.argv[2]];
  if (!command) {
    console.error('用法：node scripts/release.mjs keygen | build | publish | withdraw');
    process.exitCode = 2;
  } else await Promise.resolve().then(command).catch((e) => {
    console.error(`没成：${e.message}`);
    process.exitCode = 1;
  });
}
