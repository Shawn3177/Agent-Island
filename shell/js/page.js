// 页面一打开就先跑这一段（外壳塞进来的，早于页面自己的代码）：起主程序的 Worker，给页面一个 window.island。
// 页面能用的只有这两张单子上的：收主程序推来的，和请主程序做一件事（参数由主程序自己核对）。
(() => {
  const RECEIVE = ['view', 'layout', 'settings', 'cursor', 'hotkey', 'keyboard-off', 'open-settings'];
  const SEND = ['ready', 'jump', 'dismiss', 'answer-elsewhere', 'interactive', 'drag-start', 'drag-end', 'peek', 'keyboard', 'settings-open', 'setting', 'set-lang', 'set-theme', 'agent', 'reset-position', 'check-update', 'quit'];

  const main = new Worker('/shell/js/boot.mjs', { type: 'module' });
  const on = {};
  const asked = new Map();
  let seq = 0;
  main.onmessage = ({ data }) => {
    if (data.reply) {
      asked.get(data.reply)?.(data.value);
      asked.delete(data.reply);
    } else for (const fn of on[data.channel] ?? []) fn(...data.args);
  };
  // 外壳报来的事转给主程序。
  chrome.webview.addEventListener('message', (e) => main.postMessage({ host: e.data }));
  addEventListener('load', () => main.postMessage({ loaded: true }));

  Object.defineProperty(window, 'island', {
    value: Object.freeze({
      on: (channel, fn) => RECEIVE.includes(channel) && void (on[channel] ??= []).push(fn),
      send: (channel, ...args) => SEND.includes(channel) && main.postMessage({ channel, args }),
      // 选择题传每题选了第几个（{ picks: [[0], [1, 2]] }），批准类传 { allow: true / false }；主程序照原题拼回复，返回送到了没有。
      answer: (id, choice) =>
        new Promise((resolve) => {
          asked.set(++seq, resolve);
          main.postMessage({ ask: seq, channel: 'answer', args: [id, choice] });
        }),
    }),
  });
})();
