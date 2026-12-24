// 页面能用的只有这两张单子上的：收主进程推来的，和请主进程做一件事（参数由主进程自己核对）。
const { contextBridge, ipcRenderer } = require('electron');

const RECEIVE = ['view', 'layout', 'settings', 'cursor', 'hotkey', 'keyboard-off', 'open-settings'];
const SEND = ['ready', 'jump', 'dismiss', 'answer-elsewhere', 'interactive', 'drag-start', 'drag-end', 'peek', 'keyboard', 'settings-open', 'setting', 'set-lang', 'set-theme', 'agent', 'reset-position', 'check-update', 'quit'];

contextBridge.exposeInMainWorld('island', {
  on: (channel, fn) => RECEIVE.includes(channel) && void ipcRenderer.on(channel, (_e, ...args) => fn(...args)),
  send: (channel, ...args) => SEND.includes(channel) && ipcRenderer.send(channel, ...args),
  // 选择题传每题选了第几个（{ picks: [[0], [1, 2]] }），批准类传 { allow: true / false }；主进程照原题拼回复，返回送到了没有。
  answer: (id, choice) => ipcRenderer.invoke('answer', id, choice),
});
