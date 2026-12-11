// Camera quét liên tục cho Kiểm hàng: QR và mã vạch (EAN-13/8, Code 128/39, UPC, ITF), cùng các định dạng như bản Tools.
// Mỗi mã đọc được đi đúng đường xử lý như súng quét (submitScan). Sau mỗi mã nghỉ 1,2 giây (như Tools) để không cộng đôi khi
// camera còn chĩa vào tem cũ. Đang báo mã lạ thì không nhận mã nào cho tới khi người kiểm xác nhận.
// Hai bộ giải mã chạy song song như Tools: ZXing (mọi máy, kể cả iPhone) và BarcodeDetector gốc ở độ phân giải đầy đủ (Android).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../ui/Icon';
import { camErrorText } from '../scan/Scanner';

const PAUSE_MS = 1200;

type Detector = { detect(src: CanvasImageSource): Promise<Array<{ rawValue: string }>> };
type DetectorCtor = { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> };

export function KiemHangCamera({
  onCode,
  blocked,
  onClose,
  children,
}: {
  /** Xử lý một mã. Trả về true nếu nhận (rung một lần), false nếu sai (rung hai lần). */
  onCode: (code: string) => boolean;
  /** Đang báo mã lạ: bỏ qua mọi mã */
  blocked: () => boolean;
  onClose: () => void;
  /** Thẻ kết quả, số lượng, hoàn tác… hiện dưới khung camera */
  children?: ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const pausedUntil = useRef(0);
  const handlers = useRef({ onCode, blocked });
  handlers.current = { onCode, blocked };
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);
  const [torch, setTorch] = useState<{ has: boolean; on: boolean }>({ has: false, on: false });
  const torchFn = useRef<((on: boolean) => Promise<void>) | null>(null);
  const [count, setCount] = useState(0);

  const handle = useCallback((raw: string) => {
    const text = String(raw ?? '').trim();
    if (!text || Date.now() < pausedUntil.current) return;
    if (handlers.current.blocked()) return;
    pausedUntil.current = Date.now() + PAUSE_MS;
    const ok = handlers.current.onCode(text);
    navigator.vibrate?.(ok ? 120 : [100, 50, 100]);
    setCount((n) => n + 1);
  }, []);

  // ZXing: đường chính, chạy trên mọi máy
  useEffect(() => {
    let cancelled = false;
    let stop: (() => void) | undefined;
    (async () => {
      const { BrowserMultiFormatReader } = await import('@zxing/browser');
      const { BarcodeFormat, DecodeHintType } = await import('@zxing/library');
      const hints = new Map<import('@zxing/library').DecodeHintType, unknown>();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.QR_CODE,
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.ITF,
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);
      const reader = new BrowserMultiFormatReader(hints);
      if (!video.current || cancelled) return;
      const constraints = {
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, focusMode: 'continuous' } as MediaTrackConstraints,
        audio: false,
      };
      const controls = await reader.decodeFromConstraints(constraints, video.current, (result) => {
        if (result && !cancelled) handle(result.getText());
      });
      stop = () => controls.stop();
      if (cancelled) return stop();
      setReady(true);
      // Đèn pin: Chrome Android có, iPhone thì không
      if (controls.switchTorch) {
        torchFn.current = controls.switchTorch;
        setTorch({ has: true, on: false });
      }
    })().catch((e) => {
      if (!cancelled) setErr(camErrorText(e));
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [handle]);

  // BarcodeDetector gốc: đọc thẳng khung hình ở độ phân giải đầy đủ, nhanh hơn nhiều với mã vạch nhỏ (máy không có thì bỏ qua)
  useEffect(() => {
    const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (!Ctor) return;
    const WANT = ['qr_code', 'ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'itf'];
    let stopped = false;
    let timer: number | undefined;
    (async () => {
      let detector: Detector;
      try {
        const supported = await Ctor.getSupportedFormats();
        const formats = WANT.filter((f) => supported.includes(f));
        if (!formats.length) return;
        detector = new Ctor({ formats });
      } catch {
        return;
      }
      const tick = async () => {
        if (stopped) return;
        const v = video.current;
        if (v && v.readyState >= 2 && v.videoWidth > 0 && Date.now() >= pausedUntil.current) {
          try {
            const codes = await detector.detect(v);
            if (codes[0]?.rawValue) handle(codes[0].rawValue);
          } catch {
            /* khung hình lỗi: thử lại nhịp sau */
          }
        }
        if (!stopped) timer = window.setTimeout(tick, 100);
      };
      tick();
    })();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [handle]);

  const toggleTorch = async () => {
    if (!torchFn.current) return;
    try {
      await torchFn.current(!torch.on);
      setTorch((t) => ({ ...t, on: !t.on }));
    } catch {
      setTorch({ has: false, on: false });
    }
  };

  return (
    <div className="kh-cam" role="dialog" aria-modal="true" aria-label="Quét bằng camera">
      <div className="kh-cam-top">
        <button className="glass-btn icon" onClick={onClose} aria-label="Đóng camera">
          <Icon name="xmark" size={20} stroke={2.3} />
        </button>
        <div className="kh-cam-title">Quét bằng camera</div>
        <button className={`glass-btn icon${torch.on ? ' prominent' : ''}`} onClick={toggleTorch} disabled={!torch.has} aria-label={torch.has ? (torch.on ? 'Tắt đèn pin' : 'Bật đèn pin') : 'Máy không có đèn pin'}>
          <Icon name="bolt" size={19} stroke={2.2} />
        </button>
      </div>
      {err ? (
        <div className="scan-error kh-cam-err">{err}</div>
      ) : (
        <div className="kh-cam-stage">
          <video ref={video} className="scan-video" playsInline muted autoPlay />
          <div className="kh-cam-frame" aria-hidden="true">
            <span className="kh-cam-laser" />
          </div>
          {!ready && <div className="kh-cam-hint">Đang mở camera…</div>}
          {ready && count > 0 && <div className="kh-cam-count">Đã quét {count}</div>}
        </div>
      )}
      <div className="kh-cam-panel">{children}</div>
    </div>
  );
}
