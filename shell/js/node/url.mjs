// 代码文件在这里的地址是 https://island.app/…，换成硬盘上的路径，和反过来。
const root = () => globalThis.process.boot.root;
export const fileURLToPath = (url) => `${root()}\\${decodeURIComponent(new URL(url).pathname).slice(1).replaceAll('/', '\\')}`;
export function pathToFileURL(p) {
  const dir = `${root()}\\`;
  const inside = String(p).toLowerCase().startsWith(dir.toLowerCase());
  const url = (x) => encodeURI(x.replaceAll('\\', '/'));
  return new URL(inside ? `${globalThis.location.origin}/${url(String(p).slice(dir.length))}` : `file:///${url(String(p))}`);
}
