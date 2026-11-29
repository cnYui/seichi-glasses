export function createNetwork(options) {
  options = options || {};
  const fetcher = options.fetch || (typeof fetch === 'function' ? fetch : null);
  const schedule = options.schedule || setTimeout, cancel = options.cancel || clearTimeout;
  const Controller = options.Controller === undefined ? (typeof AbortController === 'function' ? AbortController : null) : options.Controller;
  const pending = new Set();
  return {
    cancelAll() { for (const end of pending) end(); },
    request(url, init, mode, timeout) {
      if (!fetcher) return Promise.reject(new Error('当前环境没有网络请求能力'));
      return new Promise((resolve, reject) => {
        let done = false;
        const controller = Controller ? new Controller() : null;
        if (!controller) console.log('网络路径：缺少 AbortController，超时后忽略迟到结果');
        let timer;
        const finish = (error, result) => {
          if (done) return;
          done = true; if (Number.isInteger(timer) && timer >= 0) cancel(timer); pending.delete(abort);
          if (error) { if (controller) controller.abort(); reject(error); } else resolve(result);
        };
        const abort = () => finish(new Error('请求已取消'));
        pending.add(abort);
        timer = schedule(() => finish(new Error('请求超时，请稍后刷新或使用内置点位')), timeout || 10000);
        const args = Object.assign({}, init || {});
        if (controller) args.signal = controller.signal;
        Promise.resolve().then(() => done ? null : fetcher(url, args)).then(response => {
          if (done) return null;
          if (!response.ok) throw new Error(response.status === 403 ? '服务拒绝访问（403），请使用缓存或内置点位' : '请求失败（' + response.status + '）');
          return mode === 'blob' ? response.blob() : response.json();
        }).then(value => finish(null, value), error => {
          console.log('网络请求失败：' + String(error));
          const message = error && error.message;
          finish(new Error(message && /[\u3400-\u9fff]/.test(message) ? message : '网络不可用，请检查连接或使用缓存与内置点位'));
        });
      });
    }
  };
}
