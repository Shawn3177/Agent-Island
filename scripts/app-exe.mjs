// 编出灵动岛自己的程序（shell/ 里的 C#），放到 build/Agent Island.exe。
//   node scripts/app-exe.mjs     （npm run setup 也会跑它）
// 编译器是 Windows 自带的（.NET Framework 4 的 csc.exe），不用装东西；开着的灵动岛要先退出，不然换不了文件。
// 旁边两个 dll 是微软的 WebView2 开发包（shell/lib，来源写在那里的 README.md），程序靠它们用系统自带的 Edge 内核。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHELL = path.join(ROOT, 'shell');
const OUT = path.join(ROOT, 'build');

/** 编到 dir 里，返回程序的路径。 */
export function buildExe(dir, { name = 'Agent Island', version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version } = {}) {
  const csc = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if (!fs.existsSync(csc)) throw new Error(`没找到 Windows 自带的编译器 ${csc}`);
  fs.mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, `${name}.exe`);
  const info = path.join(dir, 'version.cs');
  fs.writeFileSync(info, `[assembly: System.Reflection.AssemblyVersion("${version}.0")]\n[assembly: System.Reflection.AssemblyFileVersion("${version}")]\n`);
  try {
    const sources = fs.readdirSync(SHELL).filter((f) => f.endsWith('.cs')).map((f) => path.join(SHELL, f));
    execFileSync(csc, ['-nologo', '-utf8output', '-target:winexe', '-platform:x64', '-optimize', '-warn:4', '-warnaserror', `-out:${exe}`, `-win32manifest:${path.join(SHELL, 'app.manifest')}`, `-win32icon:${path.join(ROOT, 'assets', 'icon.ico')}`, `-r:${path.join(SHELL, 'lib', 'Microsoft.Web.WebView2.Core.dll')}`, '-r:System.Web.Extensions.dll', ...sources, info], { encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    throw new Error(e.stdout?.trim() || e.message);
  } finally {
    fs.rmSync(info, { force: true });
  }
  for (const f of ['Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll']) fs.copyFileSync(path.join(SHELL, 'lib', f), path.join(dir, f));
  return exe;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(`做好了：${buildExe(OUT)}`);
  } catch (e) {
    console.error(`没编成（灵动岛开着的话先退出，再跑一次）：\n${e.message}`);
    process.exitCode = 1;
  }
}
