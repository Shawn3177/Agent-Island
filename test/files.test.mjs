// 读本机文件（core/sources.mjs）：会话记录、派活记录、Codex 的运行记录；跟着 Codex 的记录走（core/codex.mjs 的 codexReader）。
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { codexReader } from '../core/codex.mjs';
import { appendJsonl, firstLine, isAlive, jsonlTail, lastText, readJson, readJsonLines, readSessionFiles, rolloutsOfDay, rolloutsSince, sessionReader } from '../core/sources.mjs';
import { CODEX_ID, forAll, inTemp, MIN, random, until } from './helpers.mjs';

test('接着读只追加的文件：不管每次写到哪个字节（汉字写了一半也行），每一行正好收到一次、一字不差', () =>
  inTemp(async (dir) => {
    await forAll(120, (r, n) => {
      const file = path.join(dir, `${n}.jsonl`);
      const rows = r.list(1, 12, (i) => ({ i, s: r.text(0, 20) }));
      const bytes = Buffer.from(rows.map((x) => (r.bool(0.1) ? '\n坏的一行{\n' : '') + JSON.stringify(x) + r.pick(['\n', '\r\n'])).join(''));
      const read = jsonlTail(file);
      const got = [];
      for (let at = 0; at < bytes.length; ) {
        const len = r.int(1, 40);
        fs.appendFileSync(file, bytes.subarray(at, at + len));
        at += len;
        if (r.bool(0.7)) got.push(...read());
      }
      assert.deepEqual([...got, ...read()], rows);
      assert.deepEqual(read(), []);
    });
  }));

test('从大文件中间开始读：给出起点以后完整的那些行；文件被重写变短了从头读；还没有这个文件就等着', () =>
  inTemp((dir) => {
    const file = path.join(dir, 'a.jsonl');
    const rows = [{ s: '一' }, { s: '二二' }, { s: '😀' }, { s: 'four' }];
    const lines = rows.map((x) => `${JSON.stringify(x)}\n`);
    const all = Buffer.from(lines.join(''));
    const starts = lines.map((_, i) => Buffer.byteLength(lines.slice(0, i).join('')));
    for (let from = 0; from <= all.length; from++) {
      fs.writeFileSync(file, all);
      const read = jsonlTail(file, from);
      assert.deepEqual(read(), rows.filter((_, i) => starts[i] >= from), `从第 ${from} 个字节`);
      fs.writeFileSync(file, lines[0]);
      assert.deepEqual(read(), [rows[0]], `从第 ${from} 个字节开始读过以后，文件重写了`);
    }
    // 还没读到完整的一行（最后一行正写着）时文件重写了：那半行的事也一起忘掉，不能把新文件的第一行丢了。
    for (let from = starts[3] + 1; from < all.length - 1; from++) {
      fs.writeFileSync(file, all.subarray(0, -1));
      const read = jsonlTail(file, from);
      assert.deepEqual(read(), []);
      fs.writeFileSync(file, lines[0]);
      assert.deepEqual(read(), [rows[0]]);
    }
    const later = jsonlTail(path.join(dir, 'later.jsonl'));
    assert.deepEqual(later(), []);
    appendJsonl(path.join(dir, 'later.jsonl'), rows[2]);
    assert.deepEqual(later(), [rows[2]]);
  }));

test('只取第一行、只取末尾一段：第一行多长都行，没写完的不给', () =>
  inTemp((dir) => {
    const file = path.join(dir, 'a.jsonl');
    for (const n of [0, 1, 64 * 1024 - 1, 64 * 1024, 700 * 1024]) {
      const line = '长'.repeat(n / 3) + 'x'.repeat(n % 3);
      fs.writeFileSync(file, line);
      assert.equal(firstLine(file), null, '还没写完');
      fs.appendFileSync(file, '\n第二行\n');
      assert.equal(firstLine(file), line);
      assert.equal(lastText(file, 10), '第二行\n');
    }
    assert.equal(lastText(file, 1e9), fs.readFileSync(file, 'utf8'));
    assert.equal(firstLine(path.join(dir, 'none')), null);
    assert.equal(readJson(path.join(dir, 'none')), null);
    assert.deepEqual(readJsonLines('{"a":1}\r\n\n坏的\n[2]'), [{ a: 1 }, [2]]);
  }));

const session = (sessionId, more) => JSON.stringify({ sessionId, pid: process.pid, cwd: 'D:\\x', entrypoint: 'claude-desktop', hostSessionId: 'local_1', status: 'busy', statusUpdatedAt: 5, secret: 'x', ...more });

test('会话记录：只要活着的进程的，别的文件、写了一半的、没有会话编号的不要；只留用得着的几项', () =>
  inTemp((dir) => {
    fs.writeFileSync(path.join(dir, `${process.pid}.json`), session('s1'));
    fs.writeFileSync(path.join(dir, '99999999.json'), session('dead', { pid: 99_999_999 }));
    fs.writeFileSync(path.join(dir, '5.json'), '{"sessionId":"half"');
    fs.writeFileSync(path.join(dir, '6.json'), 'null');
    fs.writeFileSync(path.join(dir, 'note.txt'), session('x'));
    assert.deepEqual(readSessionFiles(dir), [{ sessionId: 's1', pid: process.pid, cwd: 'D:\\x', name: undefined, nameSource: undefined, status: 'busy', statusUpdatedAt: 5, entrypoint: 'claude-desktop', host: 'local_1', kind: undefined }]);
    assert.deepEqual([isAlive(process.pid), isAlive(99_999_999)], [true, false]);
    assert.deepEqual(readSessionFiles(path.join(dir, 'none')), []);
  }));

test('会话记录没动静就不重读文件；一改马上知道；进程没了马上不算；怕系统漏报，隔半分钟重读一遍', () =>
  inTemp(async (dir) => {
    const root = path.join(dir, 'sessions');
    const alive = new Set([1, 2]);
    let changes = 0;
    const read = sessionReader(root, () => (changes += 1), (pid) => alive.has(pid));
    try {
      const ids = (now) => read(now).map((f) => f.sessionId);
      assert.deepEqual(ids(0), [], '还没有这个目录');
      fs.mkdirSync(root);
      fs.writeFileSync(path.join(root, '1.json'), session('a', { pid: 1 }));
      assert.deepEqual(ids(1), ['a'], '目录后来才有：开始看之前写好的也算上');
      changes = 0;
      fs.writeFileSync(path.join(root, '2.json'), session('b', { pid: 2 }));
      await until(() => changes > 0 && ids(2).length === 2);
      alive.delete(1);
      assert.deepEqual(ids(3), ['b']);
      await until(() => ids(4).length === 1);
      const real = fs.readFileSync;
      let reads = 0;
      fs.readFileSync = (...a) => (reads++, real(...a));
      try {
        for (let i = 0; i < 50; i++) ids(5 + i);
        assert.equal(reads, 0, '没动静的时候一个文件都不读');
        ids(40_000);
        assert.ok(reads > 0, '半分钟了：重读一遍');
      } finally {
        fs.readFileSync = real;
      }
    } finally {
      read.close();
    }
  }));

// ---------- 跟着 Codex 的记录走 ----------

const dayDir = (root, t) => {
  const d = new Date(t);
  return path.join(root, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
};
const meta = (id, originator = 'Codex Desktop') => ({ timestamp: new Date().toISOString(), type: 'session_meta', payload: { id, originator, cwd: 'D:\\repo\\shop' } });
const event = (t, type, more) => ({ timestamp: new Date(t).toISOString(), type: type === 'custom_tool_call_output' ? 'response_item' : 'event_msg', payload: { type, ...more } });

test('Codex 的记录按本地日期分目录；老目录里今天又接着聊的也找得到', () =>
  inTemp((root) => {
    const sessions = path.join(root, 'sessions');
    const now = Date.now();
    const [today, old] = [now, now - 21 * 24 * 60 * MIN].map((t) => {
      fs.mkdirSync(dayDir(root, t), { recursive: true });
      const file = path.join(dayDir(root, t), `rollout-${t}.jsonl`);
      fs.writeFileSync(file, '');
      fs.writeFileSync(path.join(dayDir(root, t), 'other.txt'), '');
      return file;
    });
    assert.deepEqual(rolloutsOfDay(sessions, now), [today]);
    assert.deepEqual(rolloutsSince(sessions, now - MIN).sort(), [old, today].sort());
    assert.deepEqual([rolloutsSince(sessions, now + MIN), rolloutsSince(path.join(root, 'none'), 0)], [[], []]);
  }));

test('跟着 Codex 桌面版的会话：派活用的 codex exec 不算；名字跟着改；开灵动岛之前做完的不补提醒；只读新写的', () =>
  inTemp(async (root) => {
    const now = Date.now();
    const dir = dayDir(root, now);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'rollout-a.jsonl');
    const threads = new Map();
    let changes = 0;
    const logs = [];
    const codex = codexReader(root, threads, { onChange: () => (changes += 1), log: (m) => logs.push(m) });
    try {
      codex.restart(now);
      fs.writeFileSync(file, JSON.stringify(meta(CODEX_ID)).slice(0, 40));
      codex.read(now, true);
      assert.equal(threads.size, 0, '第一行还没写完');
      fs.writeFileSync(file, `${JSON.stringify(meta(CODEX_ID))}\n`);
      appendJsonl(file, event(now - 5 * MIN, 'task_started'));
      appendJsonl(file, event(now - 4 * MIN, 'task_complete', { last_agent_message: '早就做完的' }));
      appendJsonl(path.join(dir, 'rollout-b.jsonl'), meta('11111111-0000-0000-0000-000000000000', 'codex_exec'));
      appendJsonl(path.join(root, 'session_index.jsonl'), { id: CODEX_ID, thread_name: '修购物车' });
      codex.read(now, true);
      assert.deepEqual([...threads.values()].map((t) => [t.id, t.title, t.phase, t.done]), [[CODEX_ID, '修购物车', 'idle', null]]);
      await until(() => changes > 0);
      changes = 0;
      appendJsonl(file, event(now + 1000, 'task_started'));
      await until(() => changes > 0);
      codex.read(now + 1000);
      assert.equal(threads.get(CODEX_ID).phase, 'working', '一写就知道，不用等下一轮全找');
      appendJsonl(file, event(now + 2000, 'task_complete', { last_agent_message: '改好了' }));
      await until(() => (codex.read(now + 2000), threads.get(CODEX_ID).done));
      assert.equal(threads.get(CODEX_ID).done.text, '改好了');
      codex.restart(now + 3000);
      assert.equal(threads.size, 0);
      codex.read(now + 3000);
      assert.equal(threads.get(CODEX_ID).done, null, '关了再开：关着的时候做完的不补');
      assert.deepEqual(logs, []);
      assert.equal(codex.seen(), true);
    } finally {
      codex.close();
    }
  }));

test('Codex 一直开着记录文件往后写，这种写法系统常常不报：认得的会话每次都去看，不等通知；没新写的不重读', () =>
  inTemp((root) => {
    const now = Date.now();
    const file = path.join(dayDir(root, now), 'rollout-a.jsonl');
    const threads = new Map();
    const { watch } = fs;
    fs.watch = () => Object.assign(new EventEmitter(), { close() {} }); // 看着目录，但什么都不报
    const codex = codexReader(root, threads);
    let fd;
    try {
      codex.restart(now);
      appendJsonl(file, meta(CODEX_ID));
      codex.read(now);
      fd = fs.openSync(file, 'a');
      for (let i = 1; i <= 20; i++) {
        fs.writeSync(fd, `${JSON.stringify(event(now + i * 1000, i % 2 ? 'task_started' : 'turn_aborted'))}\n`);
        assert.equal(codex.read(now + i * 1000), true);
        assert.equal(threads.get(CODEX_ID).phase, i % 2 ? 'working' : 'idle', `第 ${i} 次写入`);
      }
      const { openSync } = fs;
      fs.openSync = () => assert.fail('没新写的，不用打开文件');
      try {
        for (let i = 21; i < 60; i++) assert.equal(codex.read(now + i * 1000), false);
      } finally {
        fs.openSync = openSync;
      }
    } finally {
      fs.watch = watch;
      if (fd) fs.closeSync(fd);
      codex.close();
    }
  }));

test('Codex 的批准请求先到、会话记录后到：等着，读到那条会话就补上；已经批过的不补；一直等不到就算了', () =>
  inTemp((root) => {
    const now = Date.now();
    const file = path.join(dayDir(root, now), 'rollout-a.jsonl');
    const ask = { session_id: CODEX_ID, tool_name: 'Bash', tool_input: { command: 'ls' } };
    for (const [answered, waitFor, want] of [[false, 0, true], [true, 0, false], [false, 3 * MIN, false]]) {
      fs.rmSync(path.join(root, 'sessions'), { recursive: true, force: true });
      const threads = new Map();
      const codex = codexReader(root, threads);
      try {
        codex.restart(now);
        assert.equal(codex.permission(ask, now), false);
        appendJsonl(file, meta(CODEX_ID));
        appendJsonl(file, event(now - 1000, 'task_started'));
        if (answered) appendJsonl(file, event(now + 500, 'custom_tool_call_output'));
        codex.read(now + 1000 + waitFor, true);
        assert.equal(Boolean(threads.get(CODEX_ID).wait), want);
        if (want) assert.equal(threads.get(CODEX_ID).wait.since, now);
        // 认得的会话：这一轮的开始还没读到也先读进来，不会晚一步把提醒收掉。
        appendJsonl(file, event(now + 2000, 'task_started'));
        assert.equal(codex.permission(ask, now + 2500), true);
        codex.read(now + 3000, true);
        assert.ok(threads.get(CODEX_ID).wait);
      } finally {
        codex.close();
      }
    }
  }));

test('随机写一串 Codex 记录：分几次读、和一次读完，结果一样', () =>
  inTemp(async (root) => {
    const now = Date.now();
    const dir = dayDir(root, now);
    await forAll(25, (r, n) => {
      const file = path.join(dir, 'rollout-x.jsonl');
      fs.rmSync(file, { force: true });
      const rows = [meta(CODEX_ID), ...r.list(1, 20, (i) => event(now + i * 1000, r.pick(['task_started', 'task_complete', 'turn_aborted', 'custom_tool_call_output']), { last_agent_message: `第 ${i} 轮` }))];
      const read = (steps) => {
        fs.rmSync(file, { force: true });
        const threads = new Map();
        const codex = codexReader(root, threads);
        try {
          codex.restart(now);
          for (const row of rows) {
            appendJsonl(file, row);
            if (steps(n)) codex.read(now, true);
          }
          codex.read(now, true);
          return threads.get(CODEX_ID);
        } finally {
          codex.close();
        }
      };
      const some = random(n);
      assert.deepEqual(read(() => some.bool()), read(() => false));
    });
  }));
