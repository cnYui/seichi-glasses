export const PHOTO_INDEX = 'seichi.photos';
function stopStream(stream) {
  if (stream && typeof stream.getTracks === 'function') for (const track of stream.getTracks()) {
    try { track.stop(); } catch (e) { console.log('释放相机轨道失败：' + e); }
  }
}
function photoError(error) {
  const text = String(error && error.message ? error.message : error);
  console.log('相机或存储错误：' + text);
  if (/[\u3400-\u9fff]/.test(text)) return new Error('拍照或保存失败：' + text);
  if (/NotAllowed|Security|permission|activation/i.test(text)) return new Error('相机权限被拒绝或用户交互已失效，请直接单击重试');
  return new Error('拍照或保存失败，请检查相机权限和本地存储后重试');
}
function filename(timestamp, spotId) {
  const d = new Date(timestamp), pad = x => String(x).padStart(2, '0');
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '-' + String(spotId).replace(/[^a-zA-Z0-9_-]/g, '_') + '.jpg';
}
export function createPhotos(options) {
  const now = options.now || Date.now, schedule = options.schedule || setTimeout, cancel = options.cancel || clearTimeout;
  let current = null, lastFileAt = 0;
  function endJob(job) { job.active = false; if (Number.isInteger(job.timer) && job.timer >= 0) cancel(job.timer); stopStream(job.stream); if (current === job) current = null; }
  return {
    get busy() { return current !== null; },
    count() { const index = options.store.get(PHOTO_INDEX, []); return Array.isArray(index) ? index.length : 0; },
    dispose() { if (current) current.abort('拍照已取消，未确认保存'); },
    // 不改成前置 await：wx.takePhoto / getUserMedia 必须在调用者的交互栈内执行。
    capture(spot, position, preview) {
      if (current) return Promise.reject(new Error('正在拍照，请稍候'));
      const job = { active: true, stream: null, timer: null, abort: null };
      current = job;
      return new Promise((resolve, reject) => {
        const check = () => { if (!job.active) throw new Error('拍照任务已结束'); };
        const fail = error => { if (!job.active) return; endJob(job); reject(error); };
        job.abort = message => fail(new Error(message));
        job.timer = schedule(() => job.abort('拍照或保存超时（20 秒），未确认保存，请重试'), 20000);
        let photo;
        try {
          const wxAPI = options.wx;
          let camera = null;
          try {
            if (wxAPI && wxAPI.media && typeof wxAPI.media.createCameraContext === 'function') camera = wxAPI.media.createCameraContext();
          } catch (e) { console.log('wx 相机不可用，尝试 Web 相机：' + e); }
          const settings = { quality: 'high', enableSystemPreview: !!preview };
          if (camera && typeof camera.takePhoto === 'function') {
            console.log('拍照路径：wx.media，系统预览=' + !!preview);
            photo = camera.takePhoto(settings);
          } else {
            const media = options.navigator && options.navigator.mediaDevices;
            const Capture = options.ImageCapture;
            if (!media || typeof media.getUserMedia !== 'function' || !Capture) throw new Error('当前环境没有可用的相机能力');
            console.log('拍照路径：getUserMedia + ImageCapture');
            photo = media.getUserMedia({ video: true }).then(async stream => {
              job.stream = stream;
              if (!job.active) { stopStream(stream); throw new Error('拍照已超时或取消'); }
              try { return await new Capture(stream.getVideoTracks()[0]).takePhoto(settings); }
              finally { stopStream(stream); job.stream = null; }
            });
          }
        } catch (e) { fail(photoError(e)); return; }
        Promise.resolve(photo).then(async payload => {
          check();
          const mime = payload.mimeType || payload.type || '';
          if (mime && mime !== 'image/jpeg' && mime !== 'image/jpg') throw new Error('相机未返回 JPEG 照片，未保存');
          const bytes = payload.data || (typeof payload.arrayBuffer === 'function' ? await payload.arrayBuffer() : null);
          check();
          if (!bytes || !bytes.byteLength) throw new Error('相机返回了空照片，未保存');
          const storage = options.navigator && options.navigator.storage;
          if (!storage || typeof storage.getDirectory !== 'function') throw new Error('OPFS 不可用，照片没存上');
          const root = await storage.getDirectory(); check();
          const directory = await root.getDirectoryHandle('photos', { create: true }); check();
          const at = now(); lastFileAt = Math.max(at, lastFileAt + 1000);
          const oldIndex = options.store.get(PHOTO_INDEX, []);
          let name = filename(lastFileAt, spot.id);
          while (Array.isArray(oldIndex) && oldIndex.some(record => record.file === 'photos/' + name)) {
            lastFileAt += 1000; name = filename(lastFileAt, spot.id);
          }
          const handle = await directory.getFileHandle(name, { create: true }); check();
          const writable = await handle.createWritable(); check();
          await writable.write(bytes); check();
          await writable.close(); check();
          const record = { file: 'photos/' + name, spotId: spot.id, work: spot.work, scene: spot.scene,
            lat: position ? position.lat : null, lng: position ? position.lng : null, accuracy: position ? position.accuracy : null,
            spotLat: spot.lat, spotLng: spot.lng, time: at, bytes: bytes.byteLength };
          let index = options.store.get(PHOTO_INDEX, []); if (!Array.isArray(index)) index = [];
          const indexed = options.store.set(PHOTO_INDEX, index.concat([record]));
          endJob(job); resolve({ record, indexed });
        }).catch(error => fail(photoError(error)));
      });
    }
  };
}
