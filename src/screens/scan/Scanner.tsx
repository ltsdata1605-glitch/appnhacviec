// Quét QR / Barcode bằng camera (liên tục). Mỗi lần đọc được một mã thì gọi onCode; cùng một mã trong thời gian ngắn chỉ tính một lần.
import { useEffect, useRef, useState } from 'react';
import { SheetHead } from '../../ui/Overlay';
import { normalizeCode } from '../../lib/scanStore';
import { playQuizTap } from '../../lib/sound';

/** Cùng một mã đưa trước camera: chỉ tính lại sau khoảng này (tránh cộng dồn khi giữ mã yên) */
const SAME_CODE_MS = 2000;

export function camErrorText(e: unknown): string {
  const name = (e as { name?: string })?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Chưa cho phép dùng camera. Bật quyền camera cho trình duyệt rồi thử lại, hoặc nhập mã bằng tay.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Không tìm thấy camera trên máy. Nhập mã bằng tay.';
  return 'Không mở được camera. Trang cần mở bằng địa chỉ an toàn (https), hoặc nhập mã bằng tay.';
}

export function ScannerSheet({ close, onCode }: { close: () => void; onCode: (code: string) => string | Promise<string> }) {
  const video = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let stop: (() => void) | undefined;
    let last = { text: '', at: 0 };
    (async () => {
      const { BrowserMultiFormatReader } = await import('@zxing/browser');
      const { BarcodeFormat, DecodeHintType } = await import('@zxing/library');
      const hints = new Map<import('@zxing/library').DecodeHintType, unknown>();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.QR_CODE,
        BarcodeFormat.DATA_MATRIX,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.ITF,
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);
      const reader = new BrowserMultiFormatReader(hints);
      if (!video.current || cancelled) return;
      const controls = await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } }, audio: false }, video.current, (result) => {
        if (!result || cancelled) return;
        const text = normalizeCode(result.getText());
        const now = Date.now();
        if (!text || (text === last.text && now - last.at < SAME_CODE_MS)) return;
        last = { text, at: now };
        playQuizTap();
        navigator.vibrate?.(30);
        setCount((n) => n + 1);
        Promise.resolve(onCodeRef.current(text)).then((note) => {
          if (!cancelled) setMsg(note || `Đã quét: ${text}`);
        });
      });
      stop = () => controls.stop();
      if (cancelled) stop();
    })().catch((e) => {
      if (!cancelled) setErr(camErrorText(e));
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  return (
    <>
      <SheetHead title="Quét mã" onCancel={close} onDone={close} doneLabel="Xong" />
      <div className="sheet-body scan-body">
        {err ? (
          <div className="scan-error">{err}</div>
        ) : (
          <div className="scan-stage">
            <video ref={video} className="scan-video" playsInline muted autoPlay />
            <div className="scan-frame" aria-hidden="true" />
          </div>
        )}
        <div className="scan-status" aria-live="polite">
          <div className="t-headline ellipsis">{msg || 'Đưa mã vạch hoặc QR vào khung'}</div>
          <div className="t-foot c2">
            Đã quét {count} lần. Mã đã có trong danh sách sẽ tự cộng thêm 1.
          </div>
        </div>
      </div>
    </>
  );
}
