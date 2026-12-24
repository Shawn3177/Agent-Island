// 只能看写法来守的几条：在这里拦住，比等它在用户屏幕上出事便宜。能跑起来验的都在别的测试里。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { code, CORE, source, UI } from './helpers.mjs';

const uses = (text, re) => [...text.matchAll(re)].map((m) => m[1].trim());

test('改界面内容只走 fill（就地更新）：直接写 innerHTML 会把元素换掉，转圈从头开始、过渡断成一跳', () => {
  for (const f of UI) assert.deepEqual(uses(code(f), /(\w+)\.(?:innerHTML|outerHTML)\s*=/g), f === 'ui/island.js' ? ['tpl'] : [], `${f}：改内容请用 fill()`);
  for (const f of UI) assert.doesNotMatch(code(f), /insertAdjacentHTML|document\.write/);
});

test('界面里不直接写中文：文字都在 core/i18n.mjs，用 T(键)', () => {
  for (const f of ['ui/island.js', 'ui/pages.js', 'ui/motion.js', 'ui/patch.js', 'preload.cjs', 'main.mjs']) {
    // 主进程的日志不翻；报错的话也只进日志。
    const text = code(f).replace(/log\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '').replace(/new Error\([^)]*\)/g, '');
    assert.deepEqual(text.match(/[\u4e00-\u9fff]+/g) ?? [], [], `${f} 里直接写了中文`);
  }
});

test('跑别家的命令只有 core/run.mjs 一处（找到文件再跑，npm 装的 .cmd 才跑得起来）；主进程自己只跑 core 里装卸钩子的脚本', () => {
  const calls = (f) => uses(code(f), /(?<![\w.$])(?:execFile|execFileSync|exec|execSync|spawn|spawnSync)\(\s*([^,)]+)/g);
  for (const f of [...CORE, 'main.mjs']) assert.deepEqual(calls(f).map((x) => x.split(' ')[0]), { 'core/run.mjs': ['...(exe', "'cmd.exe'", 'file'], 'main.mjs': ['process.execPath'] }[f] ?? [], `${f}：用 findCommand 找、runCli 跑`);
});

test('点击穿不穿透只在 passThrough 里切（它记着现在的状态）；退出、重开只走 exitWhenSettled', () => {
  const main = code('main.mjs');
  const body = (name) => main.slice(main.indexOf(`function ${name}(`), main.indexOf('\n}\n', main.indexOf(`function ${name}(`)));
  const outside = (name, re) => (main.replace(body(name), '').match(re) ?? []).length;
  assert.equal(outside('passThrough', /setIgnoreMouseEvents\(/g), 0);
  assert.equal(outside('exitWhenSettled', /app\.(?:relaunch|quit)\(/g), 0);
  assert.deepEqual(uses(main.replace(body('exitWhenSettled'), ''), /app\.exit\((\d*)\)/g), ['0', '1'], '只有启动时：已经有一个在跑、端口起不来');
});

test('core/ 零依赖：只用 Node 自带的和自己的文件，CI 不装 Electron 也能测', () => {
  for (const f of [...CORE, ...UI]) for (const from of uses(code(f), /(?:^(?:import|export)\b(?:[^'"\n]*\bfrom)?\s*|\b(?:import|require)\()['"]([^'"]+)['"]/gm)) assert.match(from, /^(?:node:|\.\.?\/)/, `${f} 引了 ${from}`);
});

test('图标：托盘要的 16 像素到快捷方式要的 256 像素都在，每个尺寸都是完整的 PNG；圆球在 256 画布里居中、直径 240（和另外两个软件一样大）', () => {
  const ico = fs.readFileSync(new URL('../assets/icon.ico', import.meta.url));
  assert.equal(ico.readUInt16LE(2), 1);
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const [len, at] = [ico.readUInt32LE(6 + i * 16 + 8), ico.readUInt32LE(6 + i * 16 + 12)];
    const png = ico.subarray(at, at + len);
    assert.equal(png.length, len);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(png.includes('IEND'));
    assert.equal(png.readUInt32BE(16), ico[6 + i * 16] || 256, '目录里写的尺寸就是图的尺寸');
    return png.readUInt32BE(16);
  });
  assert.ok(sizes.includes(16) && sizes.includes(256), `${sizes}`);
  const svg = source('assets/icon.svg');
  assert.match(svg, /viewBox="0 0 256 256"/);
  assert.match(svg, /<circle cx="128" cy="128" r="120"/, '改大小要三个软件一起改，并重新导出 icon.ico、icon.png');
});

test('用自己的 Agent Island.exe 跑：启动命令、安装步骤、说明都不用 electron.exe', () => {
  const { scripts } = JSON.parse(source('package.json'));
  assert.equal(scripts.start, '"node_modules/electron/dist/Agent Island.exe" .');
  assert.match(scripts.setup, /electron\/install\.js && node scripts\/app-exe\.mjs$/);
  assert.doesNotMatch(source('README.md'), /electron\.exe \./, '说明里打开灵动岛请写 npm.cmd start');
});

test('主进程里定的东西和真的文件对得上：preload、页面、装卸钩子的脚本、图标都在', () => {
  for (const f of ['preload.cjs', 'ui/index.html', 'core/hooks.mjs', 'core/codexHooks.mjs', 'assets/icon.ico']) assert.ok(fs.existsSync(new URL(`../${f}`, import.meta.url)) && code('main.mjs').includes(`'${f.split('/').pop()}'`), f);
  const html = code('ui/index.html');
  for (const [, id] of code('ui/island.js').matchAll(/getElementById\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id);
  for (const id of /Object\.fromEntries\(\[([^\]]+)\]/.exec(code('ui/island.js'))[1].match(/\w+/g)) assert.ok(html.includes(`id="${id}"`), id);
});
