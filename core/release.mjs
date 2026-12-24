// 装好的灵动岛从哪拿更新、认哪把钥匙。发版脚本（scripts/release.mjs）也用这一份。
// 地址写进了发出去的每一份程序：换地方，装着旧版的就收不到更新了。
export const REPO = 'Shawn3177/Agent-Island';
export const RELEASES = `https://github.com/${REPO}/releases`;
// 公钥（ed25519，spki 的 base64）。私钥只在发版的那台电脑上，不进仓库；空着时不查更新，也发不了版。
export const PUBLIC_KEY = 'MCowBQYDK2VwAyEAPUbsmFEknP9FwQf2a+L59mPqUDqQRyhuIWjLo3wvGz4=';
