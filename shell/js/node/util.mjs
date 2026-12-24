// Node 的 util 里灵动岛用到的两样。

/** 两份 JSON 一样的数据一不一样（键的顺序不管）。 */
export function isDeepStrictEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [Object.keys(a), Object.keys(b)];
  return x.length === y.length && x.every((k) => Object.hasOwn(b, k) && isDeepStrictEqual(a[k], b[k]));
}

/** 只认带值的选项：--名字 值、--名字=值、-短名 值。 */
export function parseArgs({ args, options }) {
  const bad = (message, code) => Object.assign(new TypeError(message), { code: `ERR_PARSE_ARGS_${code}` });
  const values = Object.create(null);
  for (let i = 0; i < args.length; i++) {
    const [, long, inline] = /^--([^=]+)(?:=([\s\S]*))?$/.exec(args[i]) ?? [];
    const short = /^-([^-])$/.exec(args[i])?.[1];
    const name = long ?? Object.keys(options).find((k) => short && options[k].short === short);
    if (!long && !short) throw bad(`Unexpected argument '${args[i]}'`, 'UNEXPECTED_POSITIONAL');
    if (!name || !Object.hasOwn(options, name)) throw bad(`Unknown option '${args[i]}'`, 'UNKNOWN_OPTION');
    const value = inline ?? args[++i];
    if (value === undefined || (inline === undefined && value.startsWith('-') && value.length > 1)) throw bad(`Option '--${name} <value>' argument missing`, 'INVALID_OPTION_VALUE');
    values[name] = value;
  }
  return { values, positionals: [] };
}
