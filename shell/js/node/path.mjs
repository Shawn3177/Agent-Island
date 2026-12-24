// Windows 的路径，和 Node 的 path.win32 一样（test/shims.test.mjs 拿随机的路径两边对）。只有灵动岛用到的几样。
export const sep = '\\';
export const delimiter = ';';

/** 拆成 [盘符或共享名, 是不是从根开始, 后面的]。 */
function split(p) {
  p = String(p).replaceAll('/', '\\');
  const unc = /^\\\\([^\\]+)\\+([^\\]+)/.exec(p);
  if (unc) return [`\\\\${unc[1]}\\${unc[2]}`, true, p.slice(unc[0].length)];
  if (/^[a-z]:/i.test(p)) return [p.slice(0, 2), p[2] === '\\', p.slice(2)];
  return ['', p[0] === '\\', p];
}
/** 去掉 . 和多余的分隔，.. 往上退一层；从根开始的退不出根。 */
function tidy(rest, rooted) {
  const out = [];
  for (const s of rest.split('\\')) {
    if (!s || s === '.') continue;
    if (s === '..' && out.length && out.at(-1) !== '..') out.pop();
    else if (s !== '..' || !rooted) out.push(s);
  }
  return out.join('\\');
}

export function normalize(p) {
  const [root, rooted, rest] = split(p);
  const body = tidy(rest, rooted);
  const tail = body && /[\\/]$/.test(p) ? '\\' : '';
  return `${root}${rooted ? '\\' : ''}${body}${tail}` || '.';
}
export const isAbsolute = (p) => {
  const [, rooted] = split(p);
  return rooted;
};
export function join(...parts) {
  const all = parts.filter(Boolean);
  return all.length ? normalize(all.join('\\')) : '.';
}
export function resolve(...parts) {
  let [root, rooted, rest] = ['', false, ''];
  for (const p of [...parts].reverse()) {
    if (!p) continue;
    const [r, abs, more] = split(p);
    if (r && root && r.toLowerCase() !== root.toLowerCase()) continue;
    if (r && !root) root = r;
    if (!rooted) [rest, rooted] = [`${more}\\${rest}`, abs];
    if (root && rooted) break;
  }
  if (!root || !rooted) {
    const [r, , more] = split(process.cwd());
    if (!root) root = r;
    if (!rooted) [rest, rooted] = [r.toLowerCase() === root.toLowerCase() ? `${more}\\${rest}` : rest, true];
  }
  return `${root}\\${tidy(rest, true)}`;
}
export function relative(from, to) {
  const [a, b] = [resolve(from), resolve(to)];
  if (a.toLowerCase() === b.toLowerCase()) return '';
  const parts = (p) => {
    const [root, , rest] = split(p);
    return [root, ...rest.split('\\').filter(Boolean)];
  };
  const [x, y] = [parts(a), parts(b)];
  if (x[0].toLowerCase() !== y[0].toLowerCase()) return b;
  let n = 0;
  while (n < x.length && n < y.length && x[n].toLowerCase() === y[n].toLowerCase()) n++;
  return [...x.slice(n).map(() => '..'), ...y.slice(n)].join('\\');
}
export function dirname(p) {
  const [root, rooted, rest] = split(p);
  const cut = rest.replace(/\\+$/, '').lastIndexOf('\\');
  const body = cut > 0 ? rest.slice(0, cut).replace(/\\+$/, '') : '';
  const lead = String(p).slice(0, root.length); // 原来怎么写的就怎么留
  return `${lead}${body || (rooted ? String(p).slice(root.length, root.length + 1) : '')}` || '.';
}
export function basename(p, ext = '') {
  const [, , rest] = split(p);
  const name = rest.replace(/\\+$/, '').split('\\').at(-1);
  return ext && name !== ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name;
}

const path = { sep, delimiter, normalize, isAbsolute, join, resolve, relative, dirname, basename };
path.win32 = path;
export const win32 = path;
export default path;
