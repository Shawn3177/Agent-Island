import { host } from '../host.mjs';
let info = null;
const boot = () => (info ??= globalThis.process.boot ?? host('boot'));
export const homedir = () => globalThis.process.env.USERPROFILE ?? boot().home;
export const tmpdir = () => boot().tmp;
export default { homedir, tmpdir };
