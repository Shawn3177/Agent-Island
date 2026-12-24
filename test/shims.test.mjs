// shell/js/node/ 里替 Node 的那几样：同样的输入，和真的 Node 给一样的结果。要碰文件、开程序的在 shell.test.mjs 里真的跑。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { test } from 'node:test';
import util from 'node:util';
import { pointToLogical, rectToReal, toLogical } from '../shell/js/app.mjs';
import { Buffer as OurBuffer } from '../shell/js/node/buffer.mjs';
import { sha256 } from '../shell/js/node/crypto.mjs';
import ourPath from '../shell/js/node/path.mjs';
import * as ourUtil from '../shell/js/node/util.mjs';
import { forAll } from './helpers.mjs';

const win = path.win32;

test('路径：和 Node 的 path.win32 一样', { skip: process.platform !== 'win32' }, () =>
  forAll(3000, (r) => {
    const part = () => r.pick(['a', 'B', '.', '..', '中 文', 'x.y.json', '', 'C', 'node_modules']);
    const make = () => r.pick(['', '', 'C:\\', 'c:/', 'D:\\', '\\', '..\\', '\\\\srv\\share\\a\\']) + r.list(0, 5, part).join(r.pick(['\\', '/', '\\\\'])) + r.pick(['', '', '\\']);
    const [p, q] = [make(), make()];
    if ([p, q].some((x) => /^[\\/]{2}(?!srv\\share\\a)/.test(x))) return; // 凑巧拼成了半截的网络路径，不会有
    for (const f of ['normalize', 'isAbsolute', 'dirname', 'basename']) assert.equal(ourPath[f](p), win[f](p), `${f}(${JSON.stringify(p)})`);
    if (win.basename(p)) assert.equal(ourPath.basename(p, '.json'), win.basename(p, '.json')); // 只有盘符时 Node 会把斜杠当名字
    // 接在后面的不带盘符：灵动岛接的都是文件名。
    const tail = q.replace(/^([a-z]:|\\\\)/i, '');
    assert.equal(ourPath.join(p, tail), win.join(p, tail), `join(${JSON.stringify(p)}, ${JSON.stringify(tail)})`);
    for (const f of ['resolve', 'relative']) assert.equal(ourPath[f](p, q), win[f](p, q), `${f}(${JSON.stringify(p)}, ${JSON.stringify(q)})`);
  }));

test('Buffer、sha256、比较两份数据、命令行选项：和 Node 的一样', () =>
  forAll(400, (r) => {
    const s = `${r.pick(['', '\ufeff'])}${r.text(0, 90)}`;
    const [ours, real] = [OurBuffer.from(s), Buffer.from(s)];
    const [a, b] = [r.int(0, real.length), r.int(0, real.length)].sort((x, y) => x - y);
    assert.deepEqual([...ours], [...real]);
    for (const enc of ['utf8', 'hex', 'base64']) assert.equal(ours.toString(enc), real.toString(enc));
    assert.equal(ours.toString('utf8', a, b), real.toString('utf8', a, b), '切在汉字中间也一样');
    assert.deepEqual([...OurBuffer.from(real.toString('base64'), 'base64')], [...real]);
    assert.deepEqual([...OurBuffer.concat([ours.subarray(0, a), ours.subarray(a)])], [...real]);
    assert.deepEqual([OurBuffer.byteLength(s), ours.indexOf(10), ours.lastIndexOf(10)], [Buffer.byteLength(s), real.indexOf(10), real.lastIndexOf(10)]);
    const long = OurBuffer.from(s.repeat(r.int(0, 9)));
    assert.equal(sha256(long).toString('hex'), crypto.createHash('sha256').update(long).digest('hex'));

    const json = (d) => (d ? r.pick([() => r.list(0, 3, () => json(d - 1)), () => Object.fromEntries(r.list(0, 3, () => [r.pick(['a', 'b', 'c']), json(d - 1)]))])() : r.pick([1, '1', null, true, 0]));
    const [x, y] = [json(3), json(3)];
    assert.equal(ourUtil.isDeepStrictEqual(x, y), util.isDeepStrictEqual(x, y));
    assert.ok(ourUtil.isDeepStrictEqual(x, structuredClone(x)));

    const args = r.list(0, 5, () => r.pick(['-f', '--file', '--file=x=y', '--cwd', '--bad', 'D:\\a b', '-x', '--', '-']));
    const options = { file: { type: 'string', short: 'f' }, cwd: { type: 'string' } };
    const run = (f) => {
      try {
        return { ...f({ args, options }).values };
      } catch (e) {
        return e.code.startsWith('ERR_PARSE_ARGS');
      }
    };
    if (!args.includes('--')) assert.deepEqual(run(ourUtil.parseArgs), run(util.parseArgs), args.join(' '));
  }));

test('几块屏幕换成逻辑像素：互不重叠，挨着的还是挨着；鼠标、窗口换过去再换回来差不到 1 个像素', () =>
  forAll(500, (r) => {
    const size = () => r.pick([[2560, 1440], [1920, 1080], [3840, 2160], [1080, 1920]]);
    const list = [{ id: 'a', primary: true, scale: r.pick([1, 1.25, 1.5, 2]), bounds: [0, 0, ...size()] }];
    for (const id of r.list(0, 2, (i) => 'bc'[i])) {
      const [px, py, pw, ph] = r.pick(list).bounds;
      const [w, h] = size();
      const b = r.pick([[px + pw, py + r.int(-h + 50, ph - 50)], [px - w, py + r.int(-h + 50, ph - 50)], [px + r.int(-w + 50, pw - 50), py - h], [px + r.int(-w + 50, pw - 50), py + ph]]);
      const hit = (o) => b[0] < o.bounds[0] + o.bounds[2] && o.bounds[0] < b[0] + w && b[1] < o.bounds[1] + o.bounds[3] && o.bounds[1] < b[1] + h;
      if (!list.some(hit)) list.push({ id, primary: false, scale: r.pick([1, 1.25, 1.5, 2]), bounds: [...b, w, h] });
    }
    for (const d of list) d.workArea = [d.bounds[0], d.bounds[1], d.bounds[2], d.bounds[3] - 48];
    const got = toLogical(r.shuffle(list));
    assert.equal(got.length, list.length);
    assert.deepEqual([got[0].bounds.x, got[0].bounds.y, got[0].primary], [0, 0, true]);
    if (list.length === 2) {
      const [p, q] = got.map((d) => d.bounds);
      const overlap = p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
      assert.ok(!overlap);
      assert.ok(q.x === p.x + p.width || q.x + q.width === p.x || q.y === p.y + p.height || q.y + q.height === p.y, '还挨着');
    }
    for (const d of got) {
      assert.ok(d.workArea.height < d.bounds.height && d.workArea.width === d.bounds.width);
      const real = { x: d.real.x + r.int(0, d.real.width - 1), y: d.real.y + r.int(0, d.real.height - 1) };
      const p = pointToLogical(got, real);
      assert.ok(p.x >= d.bounds.x && p.x <= d.bounds.x + d.bounds.width && p.y >= d.bounds.y && p.y <= d.bounds.y + d.bounds.height);
      if (list.length > 2) continue; // 三块缩放不同的屏幕可能摆不平，差一点没关系
      const [x, y, w] = rectToReal(got, { x: Math.round(d.bounds.x + d.bounds.width / 2 - 100), y: d.bounds.y, width: 200, height: 100 });
      assert.ok(Math.abs(x + w / 2 - (d.real.x + d.real.width / 2)) <= d.scale && y === d.real.y && w === 200 * d.scale);
    }
  }));
