/**
 * 同一件事一次只做一个，做的时候又要的只记最后一次，做完接着做（连点"移出、加回"不会停在移出，名单和钩子不会对不上）。
 * run(want) 做一次，返回 Promise，失败就 reject。busy、failed 给界面看，全做完了叫 onChange。
 */
export function latestOnly(run, onChange) {
  const q = { busy: false, failed: false };
  let queued = null;
  q.want = async (want) => {
    queued = want;
    if (q.busy) return;
    q.busy = true;
    for (let done = null; queued !== null && queued !== done; ) {
      done = queued;
      q.failed = await run(done).then(() => false, () => true);
    }
    queued = null;
    q.busy = false;
    onChange();
  };
  return q;
}
