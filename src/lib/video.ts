// Quay video báo cáo ngay trong app (đóng dấu giờ chạy trên từng khung hình) và nhận video quay bằng máy ảnh điện thoại.
import { drawStamp, posterOf, scaled, type Shot, type StampInfo } from './image';
import { MAX_VIDEO_SEC, videoMime } from './media';

/** Cạnh dài video quay trong app: 1280 điểm ảnh, ~2,5 Mbps → 60 giây khoảng 19 MB */
const REC_EDGE = 1280;
const REC_BPS = 2_500_000;
const REC_FPS = 30;

/** Loại video trình duyệt quay được, ưu tiên MP4 (iPhone, Android đều phát được) */
export function recorderMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const list = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return (
    list.find((t) => {
      try {
        return MediaRecorder.isTypeSupported(t);
      } catch {
        return false;
      }
    }) || ''
  );
}

export const canRecordVideo = () => !!recorderMime();

export interface Recording {
  startedAt: number;
  /** Dừng quay, trả về video hoàn chỉnh */
  stop(): Promise<Shot>;
  /** Bỏ đoạn đang quay */
  cancel(): void;
}

/**
 * Quay video từ camera đang mở. Khung hình được vẽ lại lên một tấm nền cùng dấu giờ (cập nhật từng giây),
 * nên video có dấu giờ ngay trên hình giống ảnh chụp. Máy không hỗ trợ thì quay thẳng từ camera.
 */
export function startRecording(video: HTMLVideoElement, stampAt: (ms: number) => StampInfo, startedAt: number, clock: () => number): Recording {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) throw new Error('Camera chưa sẵn sàng');
  const mime = recorderMime();
  if (!mime) throw new Error('Máy này chưa quay video trong app được. Dùng nút Camera điện thoại.');
  const sz = scaled(vw, vh, REC_EDGE);
  const W = sz.w & ~1; // bộ mã hoá cần cạnh chẵn
  const H = sz.h & ~1;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const layer = document.createElement('canvas');
  layer.width = W;
  layer.height = H;
  const lctx = layer.getContext('2d')!;
  let sec = -1;
  let raf = 0;
  let lastDraw = 0;
  let running = true;
  const draw = (t: number) => {
    if (!running) return;
    if (t - lastDraw >= 1000 / REC_FPS - 4) {
      lastDraw = t;
      const at = clock();
      const s = Math.floor(at / 1000);
      if (s !== sec) {
        sec = s;
        lctx.clearRect(0, 0, W, H);
        drawStamp(lctx, W, H, stampAt(at));
      }
      ctx.drawImage(video, 0, 0, W, H);
      ctx.drawImage(layer, 0, 0);
    }
    raf = requestAnimationFrame(draw);
  };
  draw(performance.now());

  let canvasStream: MediaStream | null = null;
  const halt = () => {
    running = false;
    cancelAnimationFrame(raf);
    canvasStream?.getTracks().forEach((t) => t.stop());
  };
  const chunks: Blob[] = [];
  const begin = (stream: MediaStream) => {
    const r = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: REC_BPS });
    r.ondataavailable = (e) => {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    r.start(1000);
    return r;
  };
  let rec: MediaRecorder;
  try {
    canvasStream = canvas.captureStream?.(REC_FPS) || null;
    if (!canvasStream) throw new Error('no captureStream');
    rec = begin(canvasStream);
  } catch {
    // Không quay được từ tấm nền có dấu giờ: quay thẳng từ camera
    halt();
    canvasStream = null;
    try {
      rec = begin(video.srcObject as MediaStream);
    } catch {
      throw new Error('Máy này chưa quay video trong app được. Dùng nút Camera điện thoại.');
    }
  }
  const t0 = performance.now();

  // Ảnh bìa: khung hình lúc bắt đầu quay, đóng dấu giờ
  const poster = posterOf(video, vw, vh, stampAt(startedAt));
  poster.catch(() => {});

  return {
    startedAt,
    stop: () =>
      new Promise<Shot>((resolve, reject) => {
        const dur = Math.min(MAX_VIDEO_SEC, (performance.now() - t0) / 1000);
        const finish = async () => {
          halt();
          try {
            const type = videoMime(rec.mimeType || mime);
            const blob = new Blob(chunks, { type });
            if (!blob.size) throw new Error('Video trống, hãy quay lại.');
            const p = await poster;
            resolve({ kind: 'video', blob, thumb: p.blob, previewUrl: URL.createObjectURL(p.blob), capturedAt: startedAt, hash: p.hash, w: W, h: H, mime: type, dur });
          } catch (e) {
            reject(e);
          }
        };
        rec.onstop = finish;
        rec.onerror = () => {
          halt();
          reject(new Error('Quay video bị lỗi, hãy quay lại.'));
        };
        if (rec.state === 'inactive') void finish();
        else rec.stop();
      }),
    cancel: () => {
      rec.ondataavailable = null;
      rec.onstop = null;
      try {
        if (rec.state !== 'inactive') rec.stop();
      } catch {
        /* bỏ qua */
      }
      halt();
    },
  };
}

function waitFor(el: HTMLMediaElement, ev: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const t = window.setTimeout(() => done(false), ms);
    const ok = () => done(true);
    const bad = () => done(false);
    function done(v: boolean) {
      window.clearTimeout(t);
      el.removeEventListener(ev, ok);
      el.removeEventListener('error', bad);
      resolve(v);
    }
    el.addEventListener(ev, ok, { once: true });
    el.addEventListener('error', bad, { once: true });
  });
}

/** Video quay bằng máy ảnh điện thoại: đo thời lượng, lấy khung hình làm ảnh bìa (đóng dấu giờ). Không nén lại video. */
export async function shotFromVideoFile(file: File, stampInfo: StampInfo, capturedAt: number): Promise<Shot> {
  const mime = videoMime(file.type, file.name);
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  try {
    if (!(await waitFor(v, 'loadedmetadata', 10000))) throw new Error('Máy không đọc được video này. Hãy quay lại hoặc dùng chế độ Video trong app.');
    if (!Number.isFinite(v.duration)) {
      // Một số video (WebM) không ghi thời lượng ở đầu tệp: tua tới cuối để máy tính ra
      v.currentTime = 1e7;
      await waitFor(v, 'seeked', 4000);
      v.currentTime = 0;
      await waitFor(v, 'seeked', 2000);
    }
    const dur = Number.isFinite(v.duration) ? v.duration : 0;
    if (dur > MAX_VIDEO_SEC + 1) throw new Error(`Video dài ${Math.round(dur)} giây. Báo cáo nhận video tối đa ${MAX_VIDEO_SEC} giây, hãy quay ngắn hơn.`);
    // Lấy khung hình gần đầu video làm ảnh bìa
    if (v.readyState < 2) await waitFor(v, 'loadeddata', 4000);
    const at = Math.min(0.3, dur / 3 || 0);
    if (at > 0) {
      v.currentTime = at;
      await waitFor(v, 'seeked', 4000);
    }
    if (v.readyState < 2) {
      // Safari đôi khi chỉ giải mã khung hình khi đã phát
      await v.play().catch(() => {});
      v.pause();
    }
    const ok = v.readyState >= 2 && v.videoWidth > 0;
    const p = await posterOf(ok ? v : null, v.videoWidth, v.videoHeight, stampInfo);
    return {
      kind: 'video',
      blob: file,
      thumb: p.blob,
      previewUrl: URL.createObjectURL(p.blob),
      capturedAt,
      hash: p.hash,
      w: v.videoWidth || 0,
      h: v.videoHeight || 0,
      mime,
      dur,
      device: true,
    };
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}
