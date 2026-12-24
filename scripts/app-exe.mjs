// 做出灵动岛自己的程序 node_modules/electron/dist/Agent Island.exe：把 Electron 官方的 electron.exe 复制一份，换上灵动岛的名字和图标。
//   npm run setup（下载 Electron 本体，再跑这个）
// 安全软件、任务管理器显示的是程序文件里写的名字：直接用 electron.exe 跑，它们显示 "Electron"，认不出是灵动岛。
// 放在 electron.exe 旁边：它要用同一个目录里的运行库。Electron 升级、改了 assets/icon.ico 都要重做一次。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

const NAME = 'Agent Island';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = path.join(ROOT, 'node_modules', 'electron', 'dist');
const OUT = path.join(DIST, `${NAME}.exe`);

/** electron.exe 换上灵动岛的名字和图标，返回做好的程序。version 不给就留着 Electron 的版本号。 */
export function islandExe({ name = NAME, version } = {}) {
  const exe = NtExecutable.from(fs.readFileSync(path.join(DIST, 'electron.exe')));
  const res = NtExecutableResource.from(exe);

  const [icon] = Resource.IconGroupEntry.fromEntries(res.entries);
  const ico = Data.IconFile.from(fs.readFileSync(path.join(ROOT, 'assets', 'icon.ico')));
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, icon.id, icon.lang, ico.icons.map((i) => i.data));

  // 版权留着 Electron 的；公司名换掉：改过的文件不再是 GitHub 发布的那一个。
  const [info] = Resource.VersionInfo.fromEntries(res.entries);
  for (const lang of info.getAllLanguagesForStringValues()) {
    info.setStringValues(lang, { FileDescription: name, ProductName: name, CompanyName: name, InternalName: name, OriginalFilename: `${name}.exe` });
    if (version) {
      info.setFileVersion(version, lang.lang);
      info.setProductVersion(version, lang.lang);
    }
  }
  info.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  return Buffer.from(exe.generate());
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // 先写到旁边再换过去：写到一半断了，原来的还能用。
  const tmp = `${OUT}.tmp`;
  fs.writeFileSync(tmp, islandExe());
  try {
    fs.renameSync(tmp, OUT);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    console.error(`换不上 ${OUT}（${e.code}）：灵动岛开着的话先退出，再跑一次`);
    process.exit(1);
  }
  console.log(`做好了：${OUT}`);
}
