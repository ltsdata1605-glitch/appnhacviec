// Quét QR / Barcode bằng camera (liên tục).
// - Camera mở ở độ phân giải cao (1920x1080) và lấy nét liên tục để đọc được tem nhỏ (IMEI, serial).
// - Hai bộ giải mã chạy song song: ZXing (mọi máy, kể cả iPhone) và BarcodeDetector gốc (Android, nhanh và chính xác hơn).
// - Chống đọc sai: mã vạch 1 chiều (EAN, Code 128, ITF…) phải đọc ra cùng một kết quả 2 lần liền mới nhận; QR / DataMatrix
//   có mã sửa lỗi nên nhận ngay.
// - Mỗi lần nhận mã: chớp màu cả khung (xanh = được, cam = cần chú ý, đỏ = lỗi), hiện mã to, kêu "bíp" khác nhau, rung (Android),
//   rồi nghỉ một nhịp để không đọc lặp lại tem cũ.
// - Quét lại cùng một mã: đưa ra khỏi khung rồi đưa vào lại, hoặc chạm vào khung camera để tính thêm lần nữa.
import { useCallback, useEffect, useRef, useState } from 'react';
import { SheetHead } from '../../ui/Overlay';
import { Icon } from '../../ui/Icon';
import { normalizeCode } from '../../lib/scanStore';
import { beep, unlockBeep } from '../../lib/kiemhang/beep';

/** Cùng một mã: không đọc thấy trong chừng này là coi như đã rời khung, đưa vào lại thì tính lần nữa
 *  (giữ tem yên trước camera thì không cộng dồn). Ngắn để quét lại cùng sản phẩm chỉ cần đưa ra rồi đưa vào. */
const SAME_CODE_MS = 800;
/** Sau mỗi lần nhận mã thì nghỉ chừng này rồi mới đọc tiếp */
const PAUSE_MS = 800;
/** Hai lần đọc trùng nhau của mã vạch 1 chiều phải cách nhau không quá khoảng này */
const CONFIRM_MS = 1500;

export type ScanTone = 'ok' | 'warn' | 'bad';
export type ScanNote = string | { text: string; tone?: ScanTone };

type Detector = { detect(src: CanvasImageSource): Promise<Array<{ rawValue: string; format?: string }>> };
type DetectorCtor = { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> };

/** Mã 2 chiều có sửa lỗi: đọc một lần là tin được */
const TWO_D = new Set(['qr_code', 'data_matrix', 'QR_CODE', 'DATA_MATRIX']);

export function camErrorText(e: unknown): string {
  const name = (e as { name?: string })?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Chưa cho phép dùng camera. Bật quyền camera cho trình duyệt rồi thử lại, hoặc nhập mã bằng tay.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Không tìm thấy camera trên máy. Nhập mã bằng tay.';
  return 'Không mở được camera. Trang cần mở bằng địa chỉ an toàn (https), hoặc nhập mã bằng tay.';
}

/** Gọi trong sự kiện bấm nút mở camera: mở khoá âm thanh trên iPhone */
export const prepareScanner = unlockBeep;

interface Shot {
  id: number;
  code: string;
  text: string;
  tone: ScanTone;
}

const TONE_ICON: Record<ScanTone, 'check' | 'warning' | 'xmark'> = { ok: 'check', warn: 'warning', bad: 'xmark' };
const TONE_LABEL: Record<ScanTone, string> = { ok: 'Đã quét', warn: 'Cần chú ý', bad: 'Không nhận' };

function feedback(tone: ScanTone) {
  beep(tone === 'bad' ? 'error' : tone);
  try {
    navigator.vibrate?.(tone === 'ok' ? 80 : tone === 'warn' ? [80, 60, 80] : [200, 80, 200]);
  } catch {
    /* iPhone không có rung qua web */
  }
}

/** Câu kết quả hiện trên lớp phủ: bỏ phần lặp lại mã (đã hiện to ở trên) */
function flashNote(s: Shot): string {
  return s.text
    .split(s.code)
    .join('')
    .replace(/^[\s:,-]+|[\s:,-]+$/g, '')
    .replace(/^Đã thêm$/, 'Đã thêm vào danh sách');
}

/** Mã hiện to, 6 ký tự cuối tô đậm để so với tem cho nhanh */
function BigCode({ code }: { code: string }) {
  const cut = Math.max(0, code.length - 6);
  return (
    <span className="scan-bigcode">
      {code.slice(0, cut)}
      <b>{code.slice(cut)}</b>
    </span>
  );
}

export function ScannerSheet({ close, onCode }: { close: () => void; onCode: (code: string) => ScanNote | Promise<ScanNote> }) {
  const video = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const pausedUntil = useRef(0);
  const last = useRef({ text: '', at: 0 });
  const pending = useRef({ text: '', at: 0 });
  const seq = useRef(0);
  const flashTimer = useRef(0);
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);
  const [shots, setShots] = useState<Shot[]>([]);
  const [flash, setFlash] = useState<Shot | null>(null);
  const [tally, setTally] = useState<Record<ScanTone, number>>({ ok: 0, warn: 0, bad: 0 });
  const [torch, setTorch] = useState<{ has: boolean; on: boolean }>({ has: false, on: false });
  const torchFn = useRef<((on: boolean) => Promise<void>) | null>(null);

  const accept = useCallback((code: string) => {
    const now = Date.now();
    pausedUntil.current = now + PAUSE_MS;
    last.current = { text: code, at: now };
    pending.current = { text: '', at: 0 };
    const id = ++seq.current;
    const show = (s: Shot) => {
      setFlash(s);
      setTally((t) => ({ ...t, [s.tone]: t[s.tone] + 1 }));
      setShots((list) => [s, ...list.filter((x) => x.id !== s.id)].slice(0, 20));
      window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setFlash((f) => (f?.id === s.id ? null : f)), PAUSE_MS + 300);
    };
    Promise.resolve()
      .then(() => onCodeRef.current(code))
      .then(
        (note) => {
          const n = typeof note === 'string' ? { text: note } : note || { text: '' };
          const tone: ScanTone = n.tone ?? 'ok';
          feedback(tone);
          show({ id, code, text: n.text || code, tone });
        },
        (e) => {
          feedback('bad');
          show({ id, code, text: `Lỗi: ${(e as Error)?.message || e}`, tone: 'bad' });
        },
      );
  }, []);

  /** Mỗi kết quả thô từ một trong hai bộ giải mã đi qua đây */
  const handle = useCallback(
    (raw: string, format: string) => {
      const code = normalizeCode(String(raw ?? ''));
      const now = Date.now();
      if (!code) return;
      if (code === last.current.text && now - last.current.at < SAME_CODE_MS) {
        last.current.at = now; // vẫn còn trong khung: dời mốc, chưa tính lại
        return;
      }
      if (now < pausedUntil.current) return;
      if (TWO_D.has(format)) return accept(code);
      // Mã vạch 1 chiều: cần 2 lần đọc giống hệt nhau
      if (pending.current.text === code && now - pending.current.at < CONFIRM_MS) return accept(code);
      pending.current = { text: code, at: now };
    },
    [accept],
  );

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
      const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120, delayBetweenScanSuccess: 120 });
      if (!video.current || cancelled) return;
      const constraints = {
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, focusMode: 'continuous' } as MediaTrackConstraints,
        audio: false,
      };
      const controls = await reader.decodeFromConstraints(constraints, video.current, (result) => {
        if (result && !cancelled) handle(result.getText(), BarcodeFormat[result.getBarcodeFormat()] ?? '');
      });
      stop = () => controls.stop();
      if (cancelled) return stop();
      setReady(true);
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
      window.clearTimeout(flashTimer.current);
    };
  }, [handle]);

  // BarcodeDetector gốc (Android/Chrome): đọc khung hình đầy đủ, máy không có thì bỏ qua
  useEffect(() => {
    const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (!Ctor) return;
    const WANT = ['qr_code', 'data_matrix', 'ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'itf'];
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
            if (codes[0]?.rawValue) handle(codes[0].rawValue, codes[0].format || '');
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

  /** Chạm khung camera: mở khoá mã vừa quét để tính thêm lần nữa mà không cần đưa ra khỏi khung */
  const rescan = () => {
    last.current = { text: '', at: 0 };
    pending.current = { text: '', at: 0 };
    pausedUntil.current = 0;
    window.clearTimeout(flashTimer.current);
    setFlash(null);
  };

  const toggleTorch = async () => {
    if (!torchFn.current) return;
    try {
      await torchFn.current(!torch.on);
      setTorch((t) => ({ ...t, on: !t.on }));
    } catch {
      setTorch({ has: false, on: false });
    }
  };

  const latest = shots[0];

  return (
    <>
      <SheetHead title="Quét mã" onCancel={close} onDone={close} doneLabel="Xong" />
      <div className="sheet-body scan-body" onPointerDown={unlockBeep}>
        {err ? (
          <div className="scan-error">{err}</div>
        ) : (
          <div className={`scan-stage${flash ? ` is-${flash.tone}` : ''}`} onClick={rescan}>
            <video ref={video} className="scan-video" playsInline muted autoPlay />
            <div className="scan-frame" aria-hidden="true">
              <span className="scan-laser" />
            </div>
            {!ready && <div className="scan-hint">Đang mở camera…</div>}
            {torch.has && (
              <button
                className={`glass-btn icon scan-torch${torch.on ? ' prominent' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleTorch();
                }} aria-label={torch.on ? 'Tắt đèn pin' : 'Bật đèn pin'}>
                <Icon name="bolt" size={19} stroke={2.2} />
              </button>
            )}
            {flash && (
              <div key={flash.id} className={`scan-flash ${flash.tone}`} role="status">
                <div className="scan-flash-badge">
                  <Icon name={TONE_ICON[flash.tone]} size={34} stroke={2.6} />
                </div>
                <div className="scan-flash-label">{TONE_LABEL[flash.tone]}</div>
                <BigCode code={flash.code} />
                {flashNote(flash) && <div className="scan-flash-note">{flashNote(flash)}</div>}
              </div>
            )}
          </div>
        )}
        <div className={`scan-status${latest ? ` ${latest.tone}` : ''}`} aria-live="polite">
          {latest ? (
            <>
              <div className="scan-status-row">
                <span className={`scan-dot ${latest.tone}`}>
                  <Icon name={TONE_ICON[latest.tone]} size={14} stroke={2.8} />
                </span>
                <BigCode code={latest.code} />
              </div>
              <div className="t-subhead scan-status-text">{latest.text}</div>
            </>
          ) : (
            <div className="t-headline">Đưa mã vạch hoặc QR vào khung, giữ yên 1 giây</div>
          )}
          <div className="t-foot c2">
            Đã quét {tally.ok + tally.warn + tally.bad} mã · {tally.ok} được · {tally.warn} chú ý · {tally.bad} lỗi. Quét lại cùng mã: đưa ra rồi đưa vào, hoặc chạm khung camera.
          </div>
        </div>
        {shots.length > 1 && (
          <div className="scan-log">
            {shots.slice(1, 8).map((s) => (
              <div key={s.id} className="scan-log-row">
                <span className={`scan-dot ${s.tone}`}>
                  <Icon name={TONE_ICON[s.tone]} size={12} stroke={2.8} />
                </span>
                <span className="scan-log-code">{s.code}</span>
                <span className="scan-log-text c2">{s.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
