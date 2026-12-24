// 胶囊各层、面板各页、右键菜单里的内容：状态（主进程推来的 view、settings，页面自己的 ui）→ HTML。纯函数，不碰页面。
// 模板里不写 style（页面的安全策略会拦掉）和颜色；一直在的东西带 data-k，就地更新时按它认（patch.js）。

let strings = {};
export const setStrings = (dict) => (strings = dict);
/** 界面文字：主进程按当前语言发来的那一份（core/i18n.mjs）；带 n 的，n 为 1 且有 `键_one` 时用它。 */
export function T(key, params = {}) {
  const str = (params.n === 1 && strings[`${key}_one`]) || strings[key] || key;
  return str.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''));
}
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const E = (key, params) => esc(T(key, params));
const attrs = (o) => Object.entries(o).map(([k, v]) => (v == null || v === false ? '' : ` ${k}="${esc(v)}"`)).join('');

const svg = (body, { size = 16, w = 1.8, cls = '' } = {}) => `<svg${attrs({ class: cls || null })} width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${body.startsWith('<') ? body : `<path d="${body}"/>`}</svg>`;
const ICON = {
  right: svg('M9 6l6 6-6 6', { size: 18, w: 2.2 }),
  down: svg('M6 9l6 6 6-6', { size: 12, w: 2.4 }),
  back: svg('M15 6l-6 6 6 6', { w: 2 }),
  check: svg('M5 12.5l4.5 4.5L19 7.5', { w: 2.4 }),
  plus: svg('M12 5v14M5 12h14', { w: 2 }),
  done: svg('<circle class="ic-ok" cx="12" cy="12" r="10"/><path class="ic-on-ok" d="M7.5 12.5l3 3 6-6.5"/>', { size: 18, w: 2.4, cls: 'lead' }),
  stop: svg('<circle class="ic-bad" cx="12" cy="12" r="10"/><path class="ic-on-bad" d="M12 7v6M12 16.5v.5"/>', { size: 18, w: 2.6, cls: 'lead' }),
  spin: svg('<circle cx="12" cy="12" r="9" stroke-dasharray="38 60"/>', { size: 12, w: 3, cls: 'spin' }),
  ring: '<svg class="ring spin" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="44 40" stroke-linecap="round"/></svg>',
  gear: svg('<path d="M21.37 10.44L21.37 13.56L18.99 13.74L18.17 15.71L19.73 17.52L17.52 19.73L15.71 18.17L13.74 18.99L13.56 21.37L10.44 21.37L10.26 18.99L8.29 18.17L6.48 19.73L4.27 17.52L5.83 15.71L5.01 13.74L2.63 13.56L2.63 10.44L5.01 10.26L5.83 8.29L4.27 6.48L6.48 4.27L8.29 5.83L10.26 5.01L10.44 2.63L13.56 2.63L13.74 5.01L15.71 5.83L17.52 4.27L19.73 6.48L18.17 8.29L18.99 10.26Z"/><circle cx="12" cy="12" r="3"/>', { w: 1.7 }),
  pin: svg('M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3z'),
  clear: svg('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'),
  sound: svg('M11 5 6 9H3v6h3l5 4zM16 9.5a4 4 0 0 1 0 5'),
  dock: svg('<path d="M3 4h18M12 14v6M9 17l3 3 3-3"/><rect x="8" y="8" width="8" height="3" rx="1.5"/>'),
  target: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>'),
  grid: svg([[3, 3], [14, 3], [3, 14], [14, 14]].map(([x, y]) => `<rect x="${x}" y="${y}" width="7" height="7" rx="2"/>`).join('')),
  power: svg('M12 3v8M6.3 7.5a8 8 0 1 0 11.4 0'),
};

// 各家 logo（ui/logos/，来源见那里的 README），放在深灰圆底上。name 给读屏念：胶囊闲着时旁边没有文字，只能靠它知道是哪几家。
// mono 是白色的单色图形，浅色外观里反成黑色（ui/island.css 的 img.mono）；light 是浅色外观用的另一份（半边单色、不能整个反色的）。
const LOGOS = {
  claude: { file: 'claude.svg', name: 'Claude' },
  codex: { file: 'codex.png', name: 'Codex', mono: true },
  gemini: { file: 'gemini.svg', name: 'Gemini' },
  grok: { file: 'grok.svg', name: 'Grok', mono: true },
  qoder: { file: 'qoder.svg', name: 'Qoder', light: 'qoder-light.svg' },
  codebuddy: { file: 'codebuddy.svg', name: 'CodeBuddy' },
  kimi: { file: 'kimi.svg', name: 'Kimi', light: 'kimi-light.svg' },
  qwen: { file: 'qwen.svg', name: 'Qwen' },
  minimax: { file: 'minimax.svg', name: 'MiniMax' },
};
export const vendorName = (vendor) => LOGOS[vendor]?.name ?? vendor;
function logoImg(vendor, cls) {
  const { file, name, mono, light } = LOGOS[vendor];
  const img = `<img class="${cls}${mono ? ' mono' : ''}" src="logos/${file}" alt="${name}">`;
  return light ? `<picture><source media="(prefers-color-scheme: light)" srcset="logos/${light}">${img}</picture>` : img;
}

function avatar({ vendor, mark, running, count, doneDot }, decorative = false) {
  return `<span class="av ${esc(vendor)}${running ? ' run' : ''}" data-k="a-${esc(vendor)}"${decorative ? ' aria-hidden="true"' : ''}>${running ? ICON.ring : ''}<span class="face">${LOGOS[vendor] ? logoImg(vendor, 'glyph') : esc(mark)}</span>${count ? `<span class="badge">${count}</span>` : ''}${doneDot ? '<span class="gdot"></span>' : ''}</span>`;
}

// 常用的几样：点了做事的按钮、开关、一行小字状态。
const button = (cls, act, body, more = {}) => `<button class="${cls}"${attrs({ 'data-act': act, ...more })}>${body}</button>`;
const setAttrs = (key, on, role = 'switch') => ({ 'data-key': key, 'data-what': on ? 'on' : 'off', role, 'aria-checked': String(Boolean(on)) });
const knob = (on, cls = 'sw') => `<span class="${cls}${on ? ' on' : ''}"></span>`;
const pst = (cls, text, spin = false) => `<span class="pst ${cls}">${spin ? ICON.spin : '<i></i>'}${esc(text)}</span>`;
const backBtn = (act, title, more = {}) => button('back', act, `${ICON.back}<span class="tt"><b>${esc(title)}</b></span>`, { 'data-k': 'back', ...more });
const pdots = (list) => `<span class="pdots">${list.map((p) => `<i class="${esc(p.vendor)}"></i>`).join('')}</span>`;
const listed = (s) => (s.agents ?? []).map((v) => s.providers.find((p) => p.vendor === v)).filter(Boolean);
const tick = (x, what) => button('tick', 'dismiss', ICON.check, { 'data-key': x.key, 'data-what': what, 'aria-label': T('dismiss_aria') });

// ---------- 胶囊里的几层 ----------

/** 进度条上的色块：哪几家在干活，就有哪几种颜色沿着条追着跑；都闲着就没有。 */
export const chaseInner = (vendors) => vendors.map((v) => `<span class="seg ${esc(v)}" data-k="s-${esc(v)}" data-v="${esc(v)}"></span>`).join('');
export const avatarsInner = (list, idle) => `<span class="avs${idle ? ' idle' : ''}">${list.map((a) => avatar(a)).join('')}</span>`;

const banner = (lead, head, time, main, right = '') => `${lead}<div class="body"><div class="meta"><span class="t">${esc(head)}</span>${time ? `<span class="time">${esc(time)}</span>` : ''}</div><div class="main">${esc(main)}</div></div>${right}`;

/** 急事提醒。能在岛上答的：整个胶囊一点就打开答题卡，右边这块只是告诉你点开是什么。more 还有几件，moreStop 里面有没有停住的。 */
export function urgentInner(it, more, moreStop) {
  const wait = it.type === 'wait';
  const a = it.answer;
  const head = !wait ? T('stopped') : it.handedBack ? T('handed_back', { who: vendorName(it.vendor) }) : it.head;
  const right = a
    ? `<span class="more">${a.form ? E('open_answer', { n: a.form[0].options.length }) : E(a.plan != null ? 'open_plan' : 'open_approve')}${ICON.down}</span>`
    : more
      ? button('more', 'more', `${E('more_items', { n: more })}${ICON.down}${moreStop ? '<span class="reddot"></span>' : ''}`)
      : it.jumpable
        ? `<span class="go">${ICON.right}</span>`
        : '';
  return banner(wait ? '<span class="lead dot breathe"></span>' : ICON.stop, `${head} · ${it.title}`, it.time, it.text, right);
}

/** 刚在岛上答完：绿着显示交给了谁、答的是什么，一会儿缩回去。 */
export const flashInner = (f) => banner(ICON.done, `${T('answered_to', { who: f.who })} · ${f.title}`, '', f.label);
export const doneInner = (d) => banner(ICON.done, `${T('done_head')} · ${d.title}`, d.helped, d.text, tick(d, 'done'));

/**
 * 答题卡（画布上选的"乙补完"）：选择题的选项排成大按钮，多选点几个再点提交；批准把要批准的原文单独放一块，按钮在下面靠右。
 * 第一行右边：还有几件能在岛上答的（others）、进入 Claude / Codex。st 是答到哪了 { q 第几题, picks 每题选了第几个 }。
 */
export function answerInner(w, st, others) {
  const a = w.answer;
  const ans = (cls, what, body, more = {}) => `<button class="${cls}"${attrs({ 'data-ans': what, ...more })}>${body}</button>`;
  const more = others ? ans('amore', 'next', `${E('more_items', { n: others })}${ICON.right}`, { 'data-k': 'amore' }) : '';
  const out = w.jumpable ? ans('aout', 'out', `${logoImg(w.vendor, 'glyph')}<span>${E('enter_vendor', { who: vendorName(w.vendor) })}</span>`, { 'data-k': 'aout' }) : '';
  const head = `<div class="ahead" data-k="ahead"><span class="dot"></span><span class="t">${esc(w.head)} · ${esc(w.title)}</span>${more}${out}</div>`;
  const acts = (body) => `<div class="aact" data-k="aact">${body}</div>`;
  if (!a.form) {
    // 批准：标题是 AI 自己写的这一步要干什么，没写的用"要运行 …"那一句；要批准的原文一定整段放在下面（标题可能和实际不一样）。
    const plan = a.plan != null;
    // 计划开头的标题就是上面那一行：不重复。
    const body = plan ? a.plan.replace(/^#+[ \t]*(.*)\n+/, (m, h) => (h.trim() === w.text ? '' : m)) : a.detail;
    const cls = plan ? 'aplan' : 'acode';
    return `${head}<div class="aq" data-k="aq"><span class="qt">${esc((!plan && a.why) || w.text)}</span></div><div class="${cls}" data-k="${cls}" tabindex="0">${esc(body)}</div>${acts(ans('abtn no', 'deny', E(plan ? 'plan_no' : 'deny')) + ans('abtn yes', 'allow', E(plan ? 'plan_ok' : 'allow')))}`;
  }
  const q = a.form[st.q];
  const picks = st.picks[st.q] ?? [];
  // 选项带说明的：一行一个，说明直接写在名字下面（不用挨个停上去看）；都没有说明的排成格子。
  const list = q.options.some((o) => o.desc);
  const cols = list ? 1 : q.options.length === 4 ? 2 : Math.min(q.options.length, 3);
  const opt = (o, i) => {
    const on = picks.includes(i);
    const num = i < 9 ? `<span class="anum" aria-hidden="true">${i + 1}</span>` : ''; // 只在用键盘答时显示（按几选第几个）
    const check = on ? ICON.check : '';
    const body = list ? `<span class="atx"><span class="al">${esc(o.label)}</span>${o.desc ? `<span class="ad">${esc(o.desc)}</span>` : ''}</span>${check}` : `${check}<span>${esc(o.label)}</span>`;
    return ans(`aopt${on ? ' on' : ''}`, 'pick', num + body, { 'data-k': `o${st.q}-${i}`, 'data-i': i, 'aria-pressed': q.multi ? String(on) : null });
  };
  // 第二题起左边有"上一题"：单选点错了（点一下就翻到下一题）能退回去改，已经选的都留着。
  const prev = st.q > 0 ? ans('aprev', 'prev', ICON.back, { 'data-k': 'aprev', 'aria-label': T('prev_q') }) : '';
  const page = a.form.length > 1 ? `<span class="apage">${st.q + 1}/${a.form.length}</span>` : '';
  const tag = q.multi ? `<span class="atag">${E('multi_tag')}</span>` : '';
  const submit = q.multi ? acts(ans('abtn yes', 'multi', E(st.q + 1 < a.form.length ? 'next_n' : 'submit_n', { n: picks.length }), { disabled: picks.length ? null : '' })) : '';
  return `${head}<div class="aq" data-k="aq${st.q}">${prev}<span class="qt">${esc(q.q)}${tag}</span>${page}</div><div class="agrid c${cols}${list ? ' listed' : ''}" data-k="agrid${st.q}">${q.options.map(opt).join('')}</div>${submit}`;
}

// ---------- 面板首页 ----------

const group = (kind, title, rows, extra = '') => `<section class="group ${kind}" data-k="g-${kind}"><div class="gh"><span>${esc(title)}</span>${extra}</div>${rows}</section>`;
// 只有桌面版的会话能跳；终端里的点了不做事，免得提醒被收掉却哪儿也没去。能点的行也能用 Tab 走到（键盘答题时）。
const jumpTo = (x) => (x.jumpable ? { 'data-act': 'jump', 'data-key': x.key, tabindex: 0 } : {});
/** 一行会话：标题（不是 Claude 的前面放个小 logo）、时间、下面的字。 */
const sessionRow = (kind, x, below, { act = jumpTo(x), lead = '', right = '' } = {}) => {
  const body = `<div class="r1">${lead}${x.vendor && x.vendor !== 'claude' && LOGOS[x.vendor] ? logoImg(x.vendor, 'vlogo') : ''}<span class="title">${esc(x.title)}</span><span class="time">${esc(x.time)}</span></div>${below}`;
  return `<div class="row ${kind}"${attrs({ 'data-k': `${kind}-${x.key}`, ...act })}>${right ? `<div class="grow">${body}</div>${right}` : body}</div>`;
};
const line2 = (text) => `<div class="r2 txt">${esc(text)}</div>`;
const chips = (list) => (list?.length ? `<div class="chips">${list.map((c) => `<span class="chip ${esc(c.vendor)} ${esc(c.state)}" data-k="c-${esc(c.id)}">${c.state === 'running' ? ICON.spin : '<i></i>'}${esc([c.label, c.time].filter(Boolean).join(' '))}</span>`).join('')}</div>` : '');

const GROUPS = [
  ['wait', 'waits', (w) => sessionRow('wait', w, `<div class="r2"><span class="tag">${esc(w.label)}</span><span class="txt">${esc(w.text)}</span></div>`, { act: w.answer ? { 'data-act': 'answer', 'data-key': w.id, tabindex: 0 } : undefined })],
  ['stop', 'stops', (x) => sessionRow('stop', x, line2(x.text), { right: tick(x, 'stop') })],
  ['run', 'working', (r) => sessionRow('run', r, chips(r.chips), { lead: `<span class="lead">${ICON.spin}</span>` })],
  ['done', 'done', (d) => sessionRow('done', d, line2(d.text) + chips(d.chips), { right: tick(d, 'done') })],
];

function panelInner(v, s) {
  const all = v.done.length > 1 ? button('link', 'dismissAll', E('dismiss_all')) : '';
  const html = GROUPS.map(([kind, list, row]) => (v[list].length ? group(kind, T(`group_${kind}`, { n: v[list].length }), v[list].map(row).join(''), kind === 'done' ? all : '') : '')).join('');
  // 新装好、还没接上 Claude Code 的：面板里只给一个大按钮，直接去"智能体"页。
  if (!html && s.hooks === false && s.agents?.includes('claude')) return button('bigbtn', 'page', E('connect_agents'), { 'data-k': 'connect', 'data-key': 'agents' });
  const tiles = v.today.map(todayTile.bind(null, v)).join('');
  return `${html || `<div class="empty" data-k="empty">${E('empty')}</div>`}<section class="today" data-k="today"><div class="gh"><span>${E('today_title')}</span></div><div class="tiles">${tiles}</div></section>`;
}

/** 额度环：按剩余画（弧长由页面按 data-arc 设），里面写百分比；label 平时不显示，鼠标停上去换成它。 */
const ring = (b, cls = '', label = '') => `<span class="q ${cls}${esc(b.level)}"${label ? ` role="img" aria-label="${esc(`${b.label} ${b.text}`)}"` : ' aria-hidden="true"'}><svg class="qr" viewBox="0 0 36 36" aria-hidden="true"><circle class="trk" cx="18" cy="18" r="16"/><circle class="arc" cx="18" cy="18" r="16" pathLength="100" data-arc="${Number(b.left) || 0}"/></svg>${label}<em>${esc(b.text).replace(/%$/, '<small>%</small>')}</em></span>`;

/** "今天各家"的一块。今天派过活的点进它今天的记录；没派过的（只用了桌面版）进它的详情页，看额度几点重置。半小时没查到新额度：环变淡。 */
function todayTile(v, x) {
  const act = v.agents[x.vendor] ? 'agent' : 'detail';
  return button(`tile ${esc(x.vendor)}${x.old ? ' old' : ''}`, act, `${avatar({ vendor: x.vendor, mark: x.mark, running: x.running })}<span class="tt"><b>${esc(x.name)}</b><small>${esc(x.count)}</small></span>${x.bars.map((b) => ring(b, '', `<i>${esc(b.label)}</i>`)).join('')}`, { 'data-k': `t-${x.vendor}`, 'data-vendor': x.vendor, 'data-from': act === 'detail' ? 'main' : null, 'aria-description': x.old || null });
}

/** 一家今天派过的活。 */
function agentInner(a, vendor) {
  const rows = a.rows.map((r) => `<div class="row${r.state === 'fail' ? ' fail' : ''}"${attrs({ 'data-k': `x-${r.id}`, ...jumpTo(r) })}><span class="lead">${r.state === 'running' ? ICON.spin : `<i class="sdot ${esc(r.state)}"></i>`}</span><div class="grow"><div class="r1"><span class="title">${esc(r.title)}</span></div>${line2(r.text)}</div></div>`);
  return button('back', 'back', `${ICON.back}${avatar({ vendor, mark: a.mark })}<span class="tt"><b>${E('agent_today', { name: a.name })}</b><small>${esc(a.summary)}</small></span>`, { 'data-k': 'back' }) + rows.join('');
}

// ---------- 设置、智能体、添加、详情 ----------

/** 设置页：一列大行，整行都能点，点了马上生效。 */
function settingsInner(s) {
  const toggle = (key) => button('srow', 'set', `<span class="lbl">${E(key)}</span>${knob(s[key])}`, { 'data-k': `s-${key}`, ...setAttrs(key, s[key]) });
  const count = (state) => listed(s).filter((p) => p.state === state);
  const signed = count('in');
  // 一家都没登录、但装了查不了登录的（只装了 CodeBuddy 这种）：说装了几家，不说"还没登录"。
  const summary = signed.length ? T('signed_n', { n: signed.length }) : count('installed').length ? T('installed_n', { n: count('installed').length }) : s.providersCheckedAt ? T('none_signed') : '';
  const agents = button('srow', 'page', `<span class="lbl">${E('agents')}</span>${pdots(signed)}<span class="sstate">${esc(summary)}</span>${ICON.right}`, { 'data-k': 's-agents', 'data-key': 'agents' });
  // 三选一的一行。按钮的名字带上这一行的名字（"外观 跟随系统"）：两行都有"跟随系统"，读屏、语音操作才分得清。
  const picks = (act, label, current, options) =>
    `<div class="srow" data-k="s-${act}"><span class="lbl" id="lbl-${act}">${E(label)}</span><span class="picks" role="group" aria-labelledby="lbl-${act}">${Object.entries(options).map(([v, text]) => button(current === v ? 'on' : '', act, esc(text), { id: `${act}-${v}`, 'aria-labelledby': `lbl-${act} ${act}-${v}`, 'data-k': `${act}-${v}`, 'data-key': v, 'aria-pressed': String(current === v) })).join('')}</span></div>`;
  // 语言的两个选项各用自己的文字写：切错了也找得回来。
  const lang = picks('lang', 'language', s.langSetting, { system: T('follow_system'), zh: T('lang_zh'), en: T('lang_en') });
  const theme = picks('theme', 'appearance', s.theme, { system: T('follow_system'), dark: T('theme_dark'), light: T('theme_light') });
  // 快捷键被别的软件占了就说一声（这时按了没反应）。
  const hotkey = `<div class="srow" data-k="s-hotkey"><span class="lbl">${E('hotkey')}</span>${s.hotkey.ok ? '' : `<span class="sstate no">${E('hotkey_taken')}</span>`}<kbd class="kbd${s.hotkey.ok ? '' : ' off'}">${esc(s.hotkey.keys)}</kbd></div>`;
  const foot = ['resetPosition', 'quit'].map((act) => button('fbtn', act, E(act === 'quit' ? 'quit' : 'reset_pos'), { 'data-k': `s-${act}` })).join('');
  return `${backBtn('back', T('settings'))}<div class="srows" data-k="srows">${agents}${lang}${theme}${toggle('dock')}${toggle('sound')}${toggle('autostart')}${hotkey}${versionRow(s)}</div><div class="foot" data-k="s-foot">${foot}</div>`;
}

/** 最后一行：现在是哪一版、更新到哪一步了，点一下就查；有下好的，点一下就装。从源码跑的没有更新（s.update 是空的），只写版本。 */
function versionRow({ version, update: u }) {
  if (!u) return `<div class="srow" data-k="s-version"><span class="lbl">${E('version')}</span><span class="sstate">${esc(version)}</span></div>`;
  const label = u.version ? T('update_to', { v: u.version }) : T('check_update'); // 有新版本了，从下载到装完都写着它
  const text = {
    idle: () => T('version_n', { v: version }),
    checking: () => T('checking'),
    latest: () => T('version_latest', { v: version }),
    loading: () => T('update_loading', { p: u.percent }),
    ready: () => T('update_when_idle'),
    waiting: () => T('update_waiting'),
    installing: () => T('update_installing'),
    failed: () => T(u.why),
  }[u.state]();
  return button('srow', 'checkUpdate', `<span class="lbl">${esc(label)}</span>${['checking', 'loading', 'installing'].includes(u.state) ? pst('busy', text, true) : `<span class="sstate${u.state === 'failed' ? ' no' : ''}">${esc(text)}</span>`}`, { 'data-k': 's-version' });
}

/** 右上角的刷新：写着上次什么时候查的，点了再查一遍（详情页里只查那一家）。 */
function refreshBtn(busy, at, now, vendor = null) {
  const text = !at ? T('check') : now - at < 60_000 ? T('checked_now') : T('checked_min', { n: Math.floor((now - at) / 60_000) });
  return button('pref', 'check', busy ? `${ICON.spin}<span>${E('checking')}</span>` : `<span>↻ ${esc(text)}</span>`, { 'data-k': 'pref', 'data-vendor': vendor });
}

/** 智能体页：只列用户加进来的几家，标题旁边的加号进添加页。每家一行：左边进详情，右边只有这一行能做的那一件事。 */
function agentsInner(s, now) {
  const add = button('padd', 'page', ICON.plus, { 'data-k': 'padd', 'data-key': 'addAgents', 'aria-label': T('add_agents') });
  // 一家都没加：整行就是"添加智能体"，不用去找右上角的加号。
  const rows = listed(s).map((p) => providerRow(p, s)).join('') || button('prow addrow', 'page', `${ICON.plus}<span class="nm"><b>${E('add_agents')}</b></span>`, { 'data-k': 'p-add', 'data-key': 'addAgents' });
  return `<div class="phead" data-k="phead">${backBtn('page', T('agents'), { 'data-key': 'settings' })}${add}${refreshBtn(s.providersChecking, s.providersCheckedAt, now)}</div><div class="srows" data-k="prows">${rows}</div>`;
}

/** 添加页：所有支持的智能体各一块，加进来了的打勾；点一下加进来，再点一下移出去（停在这一页，可以连着选几家）。 */
function addAgentsInner(s) {
  const STATE = { in: ['ok', 'signed_in'], out: ['warn', 'not_signed_in'], installed: ['off', 'installed'], missing: ['off', 'not_installed'], error: ['off', 'installed'], installing: ['busy', 'installing'] }; // 查登录出错：命令在，就是装了；出了什么错在列表那一行看
  const tiles = s.providers.map((p) => {
    const on = s.agents.includes(p.vendor);
    const [cls, key] = STATE[p.vendor === 'codex' && p.state === 'missing' && s.codexSeen ? 'installed' : p.state] ?? ['busy', 'checking'];
    return button(`ptile${on ? ' on' : ''}`, 'set', `${avatar(p, true)}<span class="nm"><b>${esc(p.name)}</b>${pst(cls, T(key))}</span>${on ? ICON.check : ''}`, { 'data-k': `t-${p.vendor}`, ...setAttrs(`agent.${p.vendor}`, on, 'checkbox') });
  });
  return `${backBtn('page', T('add_agents'), { 'data-key': 'agents' })}<div class="ptiles" data-k="ptiles">${tiles.join('')}</div>`;
}

/** 这一家现在什么情况：[颜色, 一句话, 要不要转圈]。who 是登录了的写在后面的那一段（列表里写哪样登着，详情页写账号）。 */
function status(p, s, who) {
  const more = who ? ` · ${who}` : '';
  switch (p.state) {
    case 'in':
      return ['ok', T('signed_in') + more];
    case 'out':
      return ['warn', T('not_signed_in')];
    case 'missing':
      if (p.failed === 'install_failed') return ['bad', T(p.failed)];
      return ['off', T(p.vendor === 'codex' && s.codexSeen ? 'no_cli' : p.canInstall ? 'not_installed' : 'need_node')];
    case 'installed': // 装了但查不了登录（CodeBuddy、Qwen Code 用密钥的…）：在它里面登录
      return ['off', T('installed_inside', { name: p.product })];
    case 'error':
      return ['bad', T('cant_check')];
    case 'installing':
      return ['busy', T('installing'), true];
    case 'login': // 跟着那个登录窗口（或开着的 App），用户关掉窗口就是取消
      return ['busy', p.kind === 'app' ? T('logging_in_app', { name: p.product }) : p.hint ? T('logging_in_cmd', { cmd: p.hint }) : T(p.loginCode ? 'logging_in_code' : 'logging_in'), true];
    default:
      return ['busy', T(p.state === 'opening' ? 'opening' : 'checking'), true];
  }
}

/**
 * 这一家的开关，没有的是 null：{ key, on, label, note: [颜色, 要你知道的事] }。
 *   Codex：接不接它桌面版的会话，同时管等你批准的提醒。登录了、或者这台电脑用过 Codex（只用桌面版、没装命令行也算）就给；信任没写成才提示去 Codex 里信任一次。
 *   Claude：看不看它的会话（钩子装没装），读不到设置时 on 是 null。Gemini、Grok：在不在灵动岛里显示（"今天"卡片和头像，Gemini 关着也不查额度）。
 */
function switchOf(p, s) {
  const note = (busy, failed) => (busy ? ['busy', T('changing')] : failed ? ['bad', T('change_failed')] : null);
  if (p.vendor === 'codex' && (p.state === 'in' || (['missing', 'installing'].includes(p.state) && s.codexSeen))) {
    const h = s.codexHook;
    const untrusted = s.codexSessions && h.installed && !h.trusted && !h.disabled;
    return { key: 'codexSessions', on: s.codexSessions, label: T('sessions_switch'), note: note(h.busy, h.failed) ?? (untrusted ? ['warn', T('approvals_trust')] : null) };
  }
  if (p.state !== 'in') return null;
  if (s.showSwitch.includes(p.vendor)) return { key: `show.${p.vendor}`, on: !s.hidden.includes(p.vendor), label: T('show_switch') };
  if (p.vendor !== 'claude') return null;
  return { key: 'hooks', on: s.hooks === null && !s.hooksBusy ? null : Boolean(s.hooks), label: T('sessions_switch'), note: note(s.hooksBusy, s.hooksFailed) };
}

/** 没有开关的，能做的那一件事：[动作, 文字, 要不要突出]。登录了、灵动岛里又没它的东西的是"打开"。 */
const ACTION = { out: ['login', 'login', true], installed: ['login', 'open'], error: ['check', 'retry'], in: ['open', 'open'] };
const actionOf = (p) => (p.state === 'missing' ? (p.canInstall ? ['install', 'install', true] : ['howto', 'how_install']) : ACTION[p.state]);
const pact = (text, main) => `<span class="pact${main ? ' main' : ''}">${esc(text)}</span>`;

function providerRow(p, s) {
  const which = p.product && p.product !== p.name ? p.product : ''; // 一家有几样东西的（Grok Bot / grok、qodercn / qoder），写上是哪样
  const sw = switchOf(p, s);
  let [cls, text, spin] = status(p, s, p.vendor === 'claude' ? '' : which);
  if (p.state === 'out' && which) text += ` · ${which}`;
  // 右边的控件读屏只念得到它，要带上是哪一家（"Kimi 登录"），不然几家都是"登录"。
  const ctl = (act, body, label, more = {}) => button('pctl', act, body, { 'data-k': `pc-${p.vendor}`, 'data-vendor': p.vendor, 'aria-label': `${p.name} ${label}`, ...more });
  let right = '';
  if (sw?.on === null) {
    [cls, text] = ['busy', `${text} · ${T('hooks_unreadable')}`];
    right = ctl('reloadSettings', pact(T('retry')), T('retry'));
  } else if (sw) {
    // 开着关着看开关就知道，小字只写登录和要你处理的事。
    if (sw.note) [cls, text] = [sw.note[0], `${text} · ${sw.note[1]}`];
    else if (cls === 'off') cls = 'ok';
    right = ctl('set', knob(sw.on), sw.label, setAttrs(sw.key, sw.on));
  } else if (actionOf(p)) {
    const [act, key, main] = actionOf(p);
    right = ctl(act, pact(T(key), main), T(key));
  }
  return `<div class="prow" data-k="p-${esc(p.vendor)}">${button('pmain', 'detail', `${avatar(p, true)}<span class="nm"><b>${esc(p.name)}</b>${pst(cls, text, spin)}</span>`, { 'data-k': `pm-${p.vendor}`, 'data-vendor': p.vendor })}${right}</div>`;
}

/** 界面上这一家显示的是哪个账号：邮箱，没有邮箱的（Codex）是登录方式。 */
export const accountOf = (p) => p?.email ?? p?.method ?? '';
/** 要点两下的：退出登录、从列表移出，还有会先清掉旧登录的"重新登录"（Codex）。确认绑着第一下时看到的账号：两下之间账号变了，第二下就算新的第一下。 */
export const twoStep = (act, p) => act === 'logout' || act === 'remove' || (act === 'relogin' && Boolean(p?.loginClears));
export const confirmKey = (act, p) => `${act}:${p?.vendor}:${accountOf(p)}`;

/** 一家智能体的详情：账号和套餐、重新登录 / 退出登录、版本和更新、它的开关、额度，最下面从列表移出。不放会话（用户定的）。 */
function detailInner(p, s, v, { confirm, detailFrom, now }) {
  const main = detailFrom === 'main';
  const sure = (act) => confirm === confirmKey(act, p);
  const head = `<div class="phead" data-k="phead">${main ? backBtn('back', T('today_title')) : backBtn('page', T('agents'), { 'data-key': 'agents' })}${refreshBtn(p.checking || p.state === 'unknown', p.checkedAt, now, p.vendor)}</div>`;
  const plan = p.plan ? `<span class="dplan">${esc(p.plan)}</span>` : '';
  const who = p.email || (p.method ? T(`acct_${p.method}`) : p.product !== p.name ? p.product : '');
  const top = `<div class="dtop" data-k="d-top">${avatar(p, true)}<span class="nm"><span class="dname"><b>${esc(p.name)}</b>${plan}</span>${pst(...status(p, s, who))}</span></div>`;
  const remove = button(`fbtn quiet${sure('remove') ? ' danger' : ''}`, 'remove', E(sure('remove') ? 'remove_confirm' : 'remove_agent'), { 'data-k': 'd-remove', 'data-vendor': p.vendor });
  return `${head}<div class="dhero" data-k="d-hero">${top}${detailButtons(p, sure)}${detailVersion(p)}${detailSwitch(p, s)}</div>${detailQuota(p, v, s)}${remove}`;
}

const UPDATE_FAILS = ['update_failed', 'npm_missing'];

/** 登录了的是重新登录、退出登录；别的状态各一个。正在做的时候按钮留在原处：点了的那个转圈，别的灰掉（整块拿掉的话下面的东西会往上窜，容易点错）。 */
function detailButtons(p, sure) {
  // st：'' 能点；'off' 灰掉；'spin' 正在做。
  const b = (act, label, kind = '', st = '') => button(`dbtn ${kind}${st ? ' off' : ''}`, st ? null : act, (st === 'spin' ? ICON.spin : '') + esc(label), { 'data-k': `db-${act}`, 'data-vendor': p.vendor, 'aria-disabled': st ? 'true' : null });
  const logging = p.state === 'login' || p.state === 'opening';
  const btns = [];
  if (p.state === 'in' || (logging && p.relogin)) {
    const st = (act, doing) => (doing ? 'spin' : p.busy ? 'off' : '');
    if (p.relogin) btns.push(b('relogin', T(sure('relogin') ? 'relogin_confirm' : 'relogin'), sure('relogin') ? 'danger on' : '', st('relogin', logging)));
    // 只知道登录方式、不知道是哪个账号的（Codex）：确认时说清退的是命令行当前登着的那个。
    if (p.logout) btns.push(b('logout', T(p.busy === 'loggingOut' ? 'logging_out' : !sure('logout') ? 'logout' : p.email ? 'logout_confirm' : 'logout_confirm_current'), sure('logout') ? 'danger on' : 'danger', st('logout', p.busy === 'loggingOut')));
    // 账号只能在它自己的 App 里管的（Grok Bot）：给一个打开它。
    if (!btns.length) btns.push(b('open', p.kind === 'app' ? T('open_app', { name: p.product }) : T('open')));
  } else if (logging) btns.push(b('login', T('login'), 'main', 'spin'));
  else if (p.state === 'installing') btns.push(b('install', T('install'), 'main', 'spin'));
  else if (actionOf(p)) {
    const [act, key, main] = actionOf(p);
    btns.push(b(act, T(key), main ? 'main' : '', p.busy ? 'off' : ''));
    if (act === 'install' && p.failed) btns.push(b('howto', T('how_install'))); // 没装成：还能照官网自己装
  }
  // 刚才没做成的（退出登录、重新登录）写在按钮下面；更新的写在版本那一行，安装的写在名字下面。
  const fail = p.failed && p.failed !== 'install_failed' && !UPDATE_FAILS.includes(p.failed) ? `<span class="pst bad" data-k="d-fail"><i></i>${E(p.failed)}</span>` : '';
  return (btns.length ? `<div class="dbtns${btns.length === 1 ? ' one' : ''}" data-k="d-btns">${btns.join('')}</div>` : '') + fail;
}

/** 版本一行：装着的版本，npm 上有新的就接着写新版本号；旁边一句状态，右边能做的事。 */
function detailVersion(p) {
  if (!p.version && !p.update) return '';
  const updating = p.busy === 'updating';
  const sub = updating ? `${ICON.spin}${E('updating')}` : UPDATE_FAILS.includes(p.failed) ? `<span class="bad">${E(p.failed)}</span>` : p.version && p.latest && !p.newer ? E('up_to_date') : '';
  // 有新版："更新"。没问到最新版本、能问 npm 的："检查更新"只再查一次，不装。问不了的（agy）："更新"跑它自己的更新命令。
  const act = p.newer && p.update ? 'update' : p.latest ? null : p.latestCheck ? 'check' : p.update ? 'update' : null;
  // 更新中按钮留着（灰掉）：下面的开关不往上窜。
  const btn = updating ? `<span class="pact off" data-k="d-up">${E('update')}</span>` : act ? button(`pact${p.newer ? ' main' : ''}`, act, E(act === 'check' ? 'check_update' : 'update'), { 'data-k': 'd-up', 'data-vendor': p.vendor }) : '';
  return `<div class="dsec dver" data-k="d-ver"><span class="mono">${p.version ? `v${esc(p.version)}` : '—'}${p.newer ? ` <span class="dnew">→ ${esc(p.latest)}</span>` : ''}</span><span class="dsub">${sub}</span>${btn}</div>`;
}

/** 详情页的开关：和智能体页那一行右边的是同一个。读不到 Claude 的会话设置：同样给"重试"，不能整行不见。 */
function detailSwitch(p, s) {
  const sw = switchOf(p, s);
  if (!sw) return '';
  const [cls, sub] = sw.on === null ? ['bad', T('hooks_unreadable_short')] : (sw.note ?? []);
  const body = `<span class="nm"><span class="lbl">${esc(sw.label)}</span>${sub ? `<span class="pst ${cls}">${esc(sub)}</span>` : ''}</span>`;
  if (sw.on === null) return `<div class="dsec dsw" data-k="d-sw">${body}${button('pact', 'reloadSettings', E('retry'), { 'data-k': 'd-sw-retry' })}</div>`;
  return button('dsec dsw', 'set', body + knob(sw.on), { 'data-k': 'd-sw', ...setAttrs(sw.key, sw.on) });
}

/**
 * 详情页的额度：5 小时、本周各一格（写着什么时候重置），Codex 有额外点数再加一格，Gemini 订阅里别的模型组另起一排。
 * 查得到额度的几家还没数时说一声；关了"在灵动岛显示"的不再查额度，旧数字不准了，整块不显示。
 */
function detailQuota(p, v, s) {
  if (!s.quotaVendors.includes(p.vendor) || s.hidden.includes(p.vendor) || !(p.state === 'in' || (p.vendor === 'codex' && s.codexSeen))) return '';
  const q = v.quota[p.vendor];
  if (!q) return `<div class="dnone" data-k="dq-none">${E('quota_none')}</div>`;
  const text = (label, sub) => `<span class="tx"><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>`;
  const tile = (k, b) => `<div class="dtile" data-k="dq-${k}" role="img" aria-label="${esc([b.label, b.text, b.resets].filter(Boolean).join(' '))}">${ring(b, 'dq ')}${text(b.label, b.resets)}</div>`;
  const credits = q.credits ? `<div class="dtile" data-k="dq-credits"><span class="q dq credit" aria-hidden="true"><svg class="qr" viewBox="0 0 36 36"><circle class="trk" cx="18" cy="18" r="16"/></svg><em>${ICON.check}</em></span>${text(T('credits'), T('credits_on'))}</div>` : '';
  const tiles = (k, bars, extra = '') => `<div class="dtiles ${esc(p.vendor)}${extra ? ' three' : ''}${q.old ? ' old' : ''}" data-k="dgt-${k}">${bars.map((b, i) => tile(`${k}-${i}`, b)).join('')}${extra}</div>`;
  const others = (q.others ?? []).map((g, j) => `<div class="gh" data-k="dg-${j}"><span>${esc(g.name)}</span></div>${tiles(j, g.bars)}`).join('');
  return tiles('own', q.bars, credits) + others + (q.old ? `<div class="dnone stale" data-k="dq-old">${esc(q.old)}</div>` : '');
}

// ---------- 面板里是哪一页、右键菜单 ----------

/** 面板现在是哪一页。那一家今天没记录了就是主面板，详情页的那家不在了就是智能体页。 */
export function pageKey(v, s, ui) {
  if (ui.page === 'detail') return s.providers.some((p) => p.vendor === ui.detail) ? 'detail' : 'agents';
  return ui.page ?? (ui.agent && v.agents[ui.agent] ? 'agent' : 'main');
}
/** 页面在第几层：往深一层是往里走（新页从右边进来），往浅走是返回（从左边进来）。加新页要在这里登记。 */
export const PAGE_DEPTH = { main: 0, agent: 1, settings: 1, agents: 2, addAgents: 3, detail: 3 };

export function pageInner(page, v, s, ui, now) {
  const p = s.providers.find((x) => x.vendor === ui.detail);
  return { main: () => panelInner(v, s), agent: () => agentInner(v.agents[ui.agent], ui.agent), settings: () => settingsInner(s), agents: () => agentsInner(s, now), addAgents: () => addAgentsInner(s), detail: () => detailInner(p, s, v, { ...ui, now }) }[page]();
}

/** 右键菜单：展开 / 收起面板、收起做完的（几条）、提示音和贴边隐入两个开关、回到顶部居中、智能体…（登录了的几家各一个色点）、设置…、退出。 */
export function menuInner(v, s, expanded) {
  const item = (k, icon, label, act, { extra = '', cls = '', ...more } = {}) => button(`mi${cls}`, act, `${ICON[icon]}<span class="ml">${E(label)}</span>${extra}`, { role: 'menuitem', 'data-k': `m-${k}`, ...more });
  const toggle = (k, label) => item(k, k, label, 'set', { ...setAttrs(k, s[k], 'menuitemcheckbox'), extra: knob(s[k], 'sw small') });
  const sep = (k) => `<div class="msep" role="separator" data-k="m-sep${k}"></div>`;
  const n = v.done.length;
  return [
    item('panel', 'pin', expanded ? 'menu_collapse' : 'menu_expand', expanded ? 'collapse' : 'more'),
    item('done', 'clear', 'menu_clear_done', n ? 'dismissAll' : null, n ? { extra: `<span class="mbadge">${n}</span>` } : { 'aria-disabled': 'true' }),
    sep(1),
    toggle('sound', 'sound'),
    toggle('dock', 'dock'),
    item('reset', 'target', 'reset_pos', 'resetPosition'),
    sep(2),
    item('agents', 'grid', 'agents_more', 'page', { 'data-key': 'agents', extra: pdots(listed(s).filter((p) => p.state === 'in')) }),
    item('settings', 'gear', 'tray_settings', 'page', { 'data-key': 'settings' }),
    sep(3),
    item('quit', 'power', 'quit', 'quit', { cls: ' danger' }),
  ].join('');
}
