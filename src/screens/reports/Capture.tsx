// Chụp báo cáo 8NTTT: camera trong app (chọn ống kính góc rộng) hoặc máy ảnh của điện thoại. Báo cáo 8NTTT chỉ nhận ảnh,
// không nhận video (CameraView vẫn hỗ trợ video qua allowVideo nếu nơi khác cần). Ảnh đóng dấu giờ máy chủ; tệp từ máy ảnh điện thoại phải vừa chụp xong. Kiểm tra vị trí.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSession, useStoreData } from '../../state/session';
import { useUI } from '../../ui/Overlay';
import { Icon } from '../../ui/Icon';
import { Check, Group, Section, Cell, Img } from '../../ui/controls';
import { captureFrame, shotFromImageFile, type Shot, type StampInfo } from '../../lib/image';
import { canRecordVideo, shotFromVideoFile, startRecording, type Recording } from '../../lib/video';
import { deviceFileProblem, fmtDur, isVideo, lensStops, MAX_VIDEO_SEC, MAX_VIDEOS, ultraWideOf, zoomLabel } from '../../lib/media';
import { distanceMeters, formatDistance, geoErrorText, getPosition, type Position } from '../../lib/geo';
import { now, stamp, vnDate } from '../../lib/time';
import { uploadShots } from '../../lib/photos';
import { submitReport } from '../../lib/actions';
import { areaKind, minPhotosOf } from '../../lib/reports';
import { extractMentions } from '../../lib/mentions';
import { MentionInput } from '../../ui/Mention';
import { MAX_PHOTOS } from '../../lib/constants';
import { useActor } from '../shared';
import type { Area, Report } from '../../lib/types';

const MAX_AGE_MS = 15 * 60000; // ảnh phải gửi trong 15 phút sau khi chụp

export function useCapture() {
  const [state, setState] = useState<{ area: Area; existing?: Report | null } | null>(null);
  return {
    open: (area: Area, existing?: Report | null) => setState({ area, existing }),
    element: state ? createPortal(<CaptureFlow area={state.area} existing={state.existing} onClose={() => setState(null)} />, document.body) : null,
  };
}

/** Camera chụp ảnh xác nhận hoàn tất công việc (không cần định vị). below: dấu giờ nằm dưới ảnh, không che chữ trong ảnh. */
export function useProofCamera() {
  const [state, setState] = useState<{ title: string; min: number; below?: boolean; resolve: (s: Shot[] | null) => void } | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const s = useSession();
  const actor = useActor();
  return {
    /** min: số ảnh cần chụp, hiện trên máy ảnh (chụp chưa đủ vẫn gửi được phần đã chụp) */
    capture: (title: string, min = 1, below?: boolean) =>
      new Promise<Shot[] | null>((resolve) => {
        setShots([]);
        setState({ title, min: Math.min(min, MAX_PHOTOS), below, resolve });
      }),
    element: state ? (
      <CameraView
        area={{ id: 'proof', storeCode: s.storeCode || '', name: state.title, criteria: [], order: 0, active: true, createdAt: 0, createdDate: '' }}
        storeCode={s.storeCode || ''}
        name={actor.name}
        geo={{ status: 'loading' }}
        shots={shots}
        minPhotos={state.min}
        stampBelow={state.below}
        onShot={(sh) => setShots((x) => [...x, sh])}
        onClose={() => {
          state.resolve(null);
          setState(null);
        }}
        onNext={() => {
          state.resolve(shots);
          setState(null);
        }}
      />
    ) : null,
  };
}

type GeoState = { status: 'loading' } | { status: 'ok'; pos: Position; distance: number | null } | { status: 'error'; code: string };

function CaptureFlow({ area, existing, onClose }: { area: Area; existing?: Report | null; onClose: () => void }) {
  const s = useSession();
  const ui = useUI();
  const actor = useActor();
  const store = s.store!;
  const minPhotos = area.minPhotos || minPhotosOf(store, areaKind(area));
  const userCode = s.profile?.role === 'pg' ? (s.profile.brand ? `PG ${s.profile.brand}` : 'PG') : s.profile?.userCode || undefined;
  const [shots, setShots] = useState<Shot[]>([]);
  const [mode, setMode] = useState<'camera' | 'compose'>('camera');
  const [geo, setGeo] = useState<GeoState>({ status: 'loading' });

  // fresh = true khi người dùng bấm "Thử lại": bỏ vị trí cũ lưu tạm, lấy vị trí mới
  const locate = (fresh = false) => {
    setGeo({ status: 'loading' });
    getPosition(fresh ? 20000 : 12000, fresh ? 0 : 10000)
      .then((pos) => setGeo({ status: 'ok', pos, distance: store.location ? distanceMeters(pos, store.location) : null }))
      .catch((e: Error) => setGeo({ status: 'error', code: e.message }));
  };
  useEffect(() => locate(), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => shots.forEach((x) => URL.revokeObjectURL(x.previewUrl)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const close = async () => {
    if (shots.length && !(await ui.confirm('Huỷ báo cáo?', 'Các ảnh vừa chụp sẽ bị bỏ.', 'Huỷ báo cáo', true))) return;
    onClose();
  };

  if (mode === 'camera')
    return (
      <CameraView
        area={area}
        storeCode={store.code}
        name={actor.name}
        userCode={userCode}
        geo={geo}
        shots={shots}
        minPhotos={minPhotos}
        onShot={(sh) => setShots((x) => [...x, sh])}
        onClose={close}
        onNext={() => setMode('compose')}
      />
    );

  return (
    <Compose
      area={area}
      existing={existing}
      shots={shots}
      setShots={setShots}
      minPhotos={minPhotos}
      geo={geo}
      relocate={() => locate(true)}
      onMore={() => setMode('camera')}
      onClose={close}
      onDone={onClose}
    />
  );
}

type Lens = { label: string; zoom?: number; device?: string };
type ZoomCaps = MediaTrackCapabilities & { zoom?: { min: number; max: number } };

function CameraView({
  area,
  storeCode,
  name,
  userCode,
  geo,
  shots,
  minPhotos,
  allowVideo = false,
  stampBelow,
  onShot,
  onClose,
  onNext,
}: {
  area: Area;
  storeCode: string;
  name: string;
  userCode?: string;
  geo: GeoState;
  shots: Shot[];
  minPhotos: number;
  allowVideo?: boolean;
  stampBelow?: boolean;
  onShot: (s: Shot) => void;
  onClose: () => void;
  onNext: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const recRef = useRef<Recording | null>(null);
  const pendingZoom = useRef<number | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [deviceId, setDeviceId] = useState(''); // ống kính mở theo thiết bị (iPhone: góc siêu rộng); '' = ống chính
  const [lenses, setLenses] = useState<Lens[]>([]);
  const [lens, setLens] = useState(-1);
  const lensesRef = useRef(lenses);
  lensesRef.current = lenses;
  const [paused, setPaused] = useState(false); // đang mở máy ảnh của điện thoại
  const [mode, setMode] = useState<'photo' | 'video'>('photo');
  const [recAt, setRecAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [showRef, setShowRef] = useState(!!area.refPhotoUrl);
  const [clock, setClock] = useState(stamp(now()));
  const [flash, setFlash] = useState(0);
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState(false); // đang xử lý ảnh/video vừa nhận
  const canRec = allowVideo && canRecordVideo();
  const videos = shots.filter(isVideo).length;

  useEffect(() => {
    const id = setInterval(() => setClock(stamp(now())), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 6000);
    return () => clearTimeout(t);
  }, [msg]);

  const applyZoom = (z: number) => {
    const t = streamRef.current?.getVideoTracks()[0];
    t?.applyConstraints({ advanced: [{ zoom: z } as MediaTrackConstraintSet] }).catch(() => {});
  };

  // Tìm các ống kính: Android báo mức thu phóng (có thể nhỏ hơn 1× = góc rộng), iPhone liệt kê riêng camera góc siêu rộng
  const detectLenses = async (stream: MediaStream) => {
    const track = stream.getVideoTracks()[0];
    const z = (track?.getCapabilities?.() as ZoomCaps | undefined)?.zoom;
    let list: Lens[] = [];
    if (z && z.min < 0.95) list = lensStops(z.min, z.max).map((v) => ({ label: zoomLabel(v), zoom: v }));
    else {
      const devs = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
      const uw = ultraWideOf(devs);
      if (uw && uw.deviceId !== track?.getSettings?.().deviceId) list.push({ label: '0,5×', device: uw.deviceId });
      if (list.length || (z && z.max >= 2)) {
        list.push({ label: '1×', zoom: z ? 1 : undefined });
        if (z && z.max >= 2) list.push({ label: '2×', zoom: 2 });
      }
    }
    if (list.length < 2) return;
    setLenses(list);
    // Chọn sẵn nút đúng mức thu phóng camera đang dùng (thường là 1×)
    const cur = (track?.getSettings?.() as { zoom?: number } | undefined)?.zoom;
    const near = cur === undefined ? -1 : list.findIndex((l) => l.zoom !== undefined && Math.abs(l.zoom - cur) < 0.05);
    setLens(near >= 0 ? near : Math.max(0, list.findIndex((l) => l.label === '1×')));
  };

  useEffect(() => {
    if (paused) return;
    let cancelled = false;
    setReady(false);
    setError(null);
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        const size = { width: { ideal: 1920 }, height: { ideal: 1440 } };
        const stream = await navigator.mediaDevices.getUserMedia({
          video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: { ideal: facing }, ...size },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (video.current) {
          video.current.srcObject = stream;
          await video.current.play().catch(() => {});
        }
        if (pendingZoom.current !== null) {
          applyZoom(pendingZoom.current);
          pendingZoom.current = null;
        }
        if (!deviceId && facing === 'environment' && !lensesRef.current.length) void detectLenses(stream);
      } catch (e) {
        if (cancelled) return;
        if (deviceId) {
          // ống kính phụ không mở được: quay về ống chính
          setDeviceId('');
          setLens(lensesRef.current.findIndex((l) => l.label === '1×'));
          return;
        }
        const n = (e as Error).name;
        setError(
          n === 'NotAllowedError'
            ? 'Chưa cho phép dùng camera trong app. Vào Cài đặt › Safari › Camera (hoặc Cài đặt › Nhắc việc) và chọn Cho phép, hoặc dùng máy ảnh của điện thoại.'
            : 'Không mở được camera trong app. Hãy dùng máy ảnh của điện thoại.',
        );
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [facing, deviceId, paused]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rời màn hình khi đang quay: bỏ đoạn đang quay
  useEffect(() => () => recRef.current?.cancel(), []);

  const geoText = geo.status === 'ok' && geo.distance !== null ? `Cách siêu thị ${formatDistance(geo.distance)}` : undefined;
  const isPrice = areaKind(area) === 'price';
  const whoLabel = userCode ? `${name} (${userCode})` : name;
  const defaultTag = isPrice ? `Thay giá · ${whoLabel}` : undefined;
  const info = (ms: number, tag?: string): StampInfo => ({
    time: stamp(ms),
    name,
    userCode,
    area: area.name,
    store: storeCode,
    geo: geoText,
    tag: tag || defaultTag,
    below: stampBelow,
  });

  const shoot = async () => {
    if (!video.current || busy || shots.length >= MAX_PHOTOS) return;
    setBusy(true);
    setFlash((f) => f + 1);
    try {
      const at = now();
      onShot(await captureFrame(video.current, info(at), at));
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startRec = () => {
    if (!video.current || recRef.current) return;
    try {
      const at = now();
      recRef.current = startRecording(video.current, (ms) => info(ms, 'Nhắc việc · Video quay trực tiếp'), at, now);
      setRecAt(at);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const stopRec = async () => {
    const r = recRef.current;
    if (!r) return;
    recRef.current = null;
    setRecAt(null);
    setWorking(true);
    try {
      onShot(await r.stop());
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setWorking(false);
    }
  };

  // Quay đủ thời lượng tối đa thì tự dừng
  const elapsed = recAt ? Math.max(0, (now() - recAt) / 1000) : 0;
  useEffect(() => {
    if (recAt && elapsed >= MAX_VIDEO_SEC) void stopRec();
  }, [clock]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickLens = (i: number) => {
    const L = lenses[i];
    if (!L || i === lens) return;
    const want = L.device || '';
    if (want !== deviceId) {
      if (recRef.current) return; // đang quay không đổi ống kính vật lý
      pendingZoom.current = L.zoom ?? null;
      setLens(i);
      setDeviceId(want);
      return;
    }
    setLens(i);
    if (L.zoom !== undefined) applyZoom(L.zoom);
  };

  const flip = () => {
    if (recRef.current) return;
    setFacing((f) => (f === 'environment' ? 'user' : 'environment'));
    setDeviceId('');
    setLenses([]);
    setLens(-1);
  };

  // ---------- Máy ảnh của điện thoại ----------
  const openDevice = () => {
    if (recRef.current || working) return;
    const input = (mode === 'video' ? videoInput : photoInput).current;
    if (!input) return;
    input.value = '';
    // Nhả camera trong app để máy ảnh của điện thoại dùng được
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setPaused(true);
    input.click();
  };

  useEffect(() => {
    const resume = () => setPaused(false);
    const inputs = [photoInput.current, videoInput.current];
    inputs.forEach((el) => el?.addEventListener('cancel', resume));
    return () => inputs.forEach((el) => el?.removeEventListener('cancel', resume));
  }, []);

  const onDeviceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    const asVideo = e.target === videoInput.current;
    e.target.value = '';
    if (!f) {
      setPaused(false);
      return;
    }
    setWorking(true);
    try {
      const problem = deviceFileProblem(f, asVideo, Date.now());
      if (problem) throw new Error(problem);
      if (shots.length >= MAX_PHOTOS) throw new Error(`Báo cáo đã đủ ${MAX_PHOTOS} ảnh, video.`);
      if (asVideo && videos >= MAX_VIDEOS) throw new Error(`Mỗi báo cáo tối đa ${MAX_VIDEOS} video.`);
      const at = now() - Math.max(0, Date.now() - f.lastModified);
      const shot = asVideo
        ? await shotFromVideoFile(f, info(at, 'Nhắc việc · Video máy ảnh điện thoại'), at)
        : { ...(await shotFromImageFile(f, info(at, isPrice ? `Thay giá · Camera ĐT · ${whoLabel}` : 'Nhắc việc · Máy ảnh điện thoại'), at)), device: true };
      onShot(shot);
    } catch (err) {
      setMsg((err as Error).message);
    } finally {
      setWorking(false);
      setPaused(false);
    }
  };

  const close = () => {
    recRef.current?.cancel();
    recRef.current = null;
    setRecAt(null);
    onClose();
  };

  const last = shots[shots.length - 1];
  const enough = shots.length >= minPhotos;
  const full = shots.length >= MAX_PHOTOS;
  const videoBlocked = !canRec ? 'Máy này chưa quay video trong app được. Bấm Camera điện thoại để quay.' : videos >= MAX_VIDEOS ? `Đã đủ ${MAX_VIDEOS} video cho báo cáo này.` : null;
  const shutterOff = recAt ? false : !ready || busy || working || full || (mode === 'video' && !!videoBlocked);
  const dark = { color: '#fff', background: 'rgba(60,60,64,0.6)' };

  return createPortal(
    <div className="camera" role="dialog" aria-label="Chụp báo cáo">
      <div className="camera-top">
        <button className="glass-btn icon" style={dark} onClick={close} aria-label="Đóng">
          <Icon name="xmark" size={20} stroke={2.4} />
        </button>
        <div className="cam-title">
          <div className="t-headline ellipsis">{area.name}</div>
          <div className="t-foot" style={{ color: 'rgba(255,255,255,0.7)' }}>
            {shots.length}/{minPhotos} {allowVideo ? 'ảnh, video tối thiểu' : 'ảnh tối thiểu'}
          </div>
        </div>
        <button
          className="glass-btn"
          style={{ color: enough ? '#fff' : 'rgba(255,255,255,0.4)', background: enough ? 'var(--tint)' : 'rgba(60,60,64,0.6)', fontWeight: 600 }}
          onClick={onNext}
          disabled={!shots.length || !!recAt || working}
        >
          Tiếp
        </button>
      </div>
      <div className="camera-view">
        <video ref={video} playsInline muted autoPlay onLoadedMetadata={() => setReady(true)} style={{ transform: facing === 'user' ? 'scaleX(-1)' : undefined }} />
        {showRef && area.refPhotoUrl && <Img className="ref-overlay" src={area.refPhotoUrl} />}
        <div className="camera-grid" />
        <div key={flash} className={`camera-flash${flash ? ' go' : ''}`} />
        <div className={`camera-live${recAt ? ' rec' : ''}`}>{recAt ? `● ${fmtDur(elapsed)} / ${fmtDur(MAX_VIDEO_SEC)} · ${clock.slice(11)}` : clock}</div>
        {!ready && !error && !paused && (
          <div className="cam-cover">
            <span className="spinner" style={{ borderColor: 'rgba(255,255,255,0.2)', borderTopColor: '#fff' }} />
          </div>
        )}
        {error && !paused && (
          <div className="cam-cover" style={{ padding: 32, textAlign: 'center' }}>
            <div>
              <Icon name="camera" size={48} stroke={1.5} style={{ color: 'rgba(255,255,255,0.5)' }} />
              <div className="t-callout mt12">{error}</div>
              <button className="btn mt16" onClick={openDevice}>
                <Icon name={mode === 'video' ? 'video' : 'camera'} size={19} />
                {mode === 'video' ? 'Quay bằng camera điện thoại' : 'Chụp bằng camera điện thoại'}
              </button>
            </div>
          </div>
        )}
        {(paused || working) && (
          <div className="cam-cover" style={{ background: 'rgba(0,0,0,0.75)', padding: 32, textAlign: 'center' }}>
            {working ? (
              <div>
                <span className="spinner" style={{ borderColor: 'rgba(255,255,255,0.2)', borderTopColor: '#fff' }} />
                <div className="t-sub mt12">Đang xử lý…</div>
              </div>
            ) : (
              <div>
                <div className="t-callout">Đang dùng camera điện thoại</div>
                <button className="btn tinted mt16" onClick={() => setPaused(false)}>
                  Bật lại camera trong app
                </button>
              </div>
            )}
          </div>
        )}
        {msg && (
          <button className="cam-msg" onClick={() => setMsg(null)}>
            {msg}
          </button>
        )}
        <button className="glass-btn icon cam-flip" style={dark} onClick={flip} disabled={!!recAt} aria-label="Đổi camera trước / sau">
          <Icon name="flip" size={20} />
        </button>
        {area.refPhotoUrl && (
          <button
            className="glass-btn"
            style={{ position: 'absolute', left: 12, bottom: 12, color: '#fff', background: showRef ? 'rgba(255,204,0,0.85)' : 'rgba(60,60,64,0.6)', height: 36, fontSize: 14, fontWeight: 600 }}
            onClick={() => setShowRef((v) => !v)}
          >
            <Icon name="photo" size={17} />
            Ảnh chuẩn
          </button>
        )}
        {lenses.length > 1 && (
          <div className={`cam-lenses${area.refPhotoUrl ? ' shift' : ''}`} role="group" aria-label="Ống kính">
            {lenses.map((L, i) => (
              <button
                key={L.label}
                className={i === lens ? 'on' : ''}
                onClick={() => pickLens(i)}
                disabled={!!recAt && (L.device || '') !== deviceId}
                aria-label={`Ống kính ${L.label}${L.label.startsWith('0') ? ' góc rộng' : ''}`}
                aria-pressed={i === lens}
              >
                {i === lens ? L.label : L.label.replace('×', '')}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="camera-bottom">
        {allowVideo && (
          <div className="cam-modes" role="tablist" aria-label="Chế độ">
            {(['photo', 'video'] as const).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} disabled={!!recAt || working} onClick={() => setMode(m)}>
                {m === 'photo' ? 'ẢNH' : 'VIDEO'}
              </button>
            ))}
          </div>
        )}
        {mode === 'video' && videoBlocked && !recAt && <div className="cam-hint">{videoBlocked}</div>}
        <div className="cam-row">
          <div>
            {last ? (
              <button className="cam-thumb" onClick={onNext} disabled={!!recAt} aria-label="Xem ảnh, video đã chụp">
                <img src={last.previewUrl} alt="" />
                {isVideo(last) && (
                  <span className="cam-play">
                    <Icon name="play" size={14} />
                  </span>
                )}
                <span className="badge">{shots.length}</span>
              </button>
            ) : (
              <span className="t-foot" style={{ color: 'rgba(255,255,255,0.6)' }}>
                Chụp trực tiếp
              </span>
            )}
          </div>
          <button
            className={`shutter${mode === 'video' ? ' video' : ''}${recAt ? ' rec' : ''}`}
            onClick={mode === 'video' ? (recAt ? stopRec : startRec) : shoot}
            disabled={shutterOff}
            aria-label={mode === 'video' ? (recAt ? 'Dừng quay' : 'Quay video') : 'Chụp'}
          >
            <span />
          </button>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="cam-device" onClick={openDevice} disabled={!!recAt || working || full} aria-label={mode === 'video' ? 'Quay bằng camera của điện thoại' : 'Chụp bằng camera của điện thoại'}>
              <span className="ic">
                <Icon name={mode === 'video' ? 'video' : 'camera'} size={21} />
              </span>
              <span className="lb">Camera điện thoại</span>
            </button>
          </div>
        </div>
      </div>
      <input ref={photoInput} type="file" accept="image/*" capture={facing} className="visually-hidden" tabIndex={-1} aria-hidden onChange={onDeviceFile} />
      <input ref={videoInput} type="file" accept="video/*" capture={facing} className="visually-hidden" tabIndex={-1} aria-hidden onChange={onDeviceFile} />
    </div>,
    document.body,
  );
}

function Compose({
  area,
  existing,
  shots,
  setShots,
  minPhotos,
  geo,
  relocate,
  onMore,
  onClose,
  onDone,
}: {
  area: Area;
  existing?: Report | null;
  shots: Shot[];
  setShots: (f: (s: Shot[]) => Shot[]) => void;
  minPhotos: number;
  geo: GeoState;
  relocate: () => void;
  onMore: () => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const store = s.store!;
  const [checks, setChecks] = useState<boolean[]>(() => area.criteria.map(() => false));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const failedIdx = existing?.review?.result === 'fail' ? existing.review.failed : [];

  const radius = store.radius || 200;
  const geoOk =
    !store.location || (geo.status === 'ok' && geo.distance !== null && geo.distance - Math.min(geo.pos.accuracy, 100) <= radius);
  const tooOld = shots.some((x) => now() - x.capturedAt > MAX_AGE_MS);
  const unchecked = checks.filter((c) => !c).length;
  // Phải tích đủ mọi tiêu chí Tự kiểm tra mới gửi được
  const canSend = shots.length >= minPhotos && geoOk && !tooOld && unchecked === 0 && !busy;

  const send = async () => {
    setBusy(true);
    try {
      const date = vnDate();
      const photos = await uploadShots(shots, (sh, i) => `reports/${store.code}/${date}/${area.id}/${actor.uid}/${sh.capturedAt}_${i}`, setProgress);
      const reviewers = d.active
        .filter((m) => m.role === 'manager' || m.permissions?.deputy || m.permissions?.review)
        .map((m) => m.uid);
      await submitReport({
        storeCode: store.code,
        area,
        by: actor,
        photos,
        checks,
        note,
        geo: geo.status === 'ok' ? { accuracy: geo.pos.accuracy, distance: geo.distance } : null,
        existing,
        mentions: extractMentions(note, d.active).filter((u) => u !== actor.uid),
        reviewers,
      });
      ui.toast({ text: 'Đã gửi báo cáo', icon: 'check', color: 'green' });
      onDone();
    } catch (e) {
      console.error(e);
      ui.alert({ title: 'Chưa gửi được', message: 'Kiểm tra kết nối mạng rồi thử lại. Ảnh, video vẫn được giữ trên máy.' });
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="camera" style={{ background: 'var(--bg)', color: 'var(--label)' }} role="dialog" aria-label="Gửi báo cáo">
      <div className="sheet-head" style={{ paddingTop: 'calc(var(--safe-top) + 6px)' }}>
        <div style={{ width: 88 }}>
          <button className="glass-btn icon" onClick={onClose} aria-label="Huỷ" disabled={busy}>
            <Icon name="xmark" size={20} stroke={2.2} />
          </button>
        </div>
        <div className="sheet-title">{area.name}</div>
        <div style={{ width: 88 }} />
      </div>
      <div className="sheet-body" style={{ paddingBottom: 'calc(var(--safe-bottom) + 110px)' }}>
        <Section
          title={`Ảnh, video (${shots.length})`}
          small
          action={shots.length < MAX_PHOTOS ? 'Chụp thêm' : undefined}
          onAction={onMore}
          footer={`Tối thiểu ${minPhotos} ảnh hoặc video, tối đa ${MAX_VIDEOS} video. Ảnh, video được đóng dấu giờ máy chủ và phải gửi trong 15 phút sau khi chụp.`}
        >
          <div className="photo-grid">
            {shots.map((sh, i) => (
              <div className="ph" key={sh.capturedAt + '-' + i}>
                <img src={sh.previewUrl} alt={isVideo(sh) ? `Video ${i + 1}` : `Ảnh ${i + 1}`} />
                <MediaBadge item={sh} />
                <button
                  onClick={() => setShots((x) => x.filter((_, k) => k !== i))}
                  aria-label={isVideo(sh) ? 'Xoá video' : 'Xoá ảnh'}
                  style={{ position: 'absolute', top: 6, right: 6, width: 28, height: 28, borderRadius: 14, background: 'rgba(0,0,0,0.55)', color: '#fff', display: 'grid', placeItems: 'center' }}
                  disabled={busy}
                >
                  <Icon name="xmark" size={14} stroke={2.8} />
                </button>
              </div>
            ))}
            {shots.length < MAX_PHOTOS && (
              <button className="ph" onClick={onMore} style={{ display: 'grid', placeItems: 'center', color: 'var(--tint)' }} disabled={busy}>
                <div className="center">
                  <Icon name="camera" size={28} />
                  <div className="t-foot semibold mt8">Chụp thêm</div>
                </div>
              </button>
            )}
          </div>
          {tooOld && <div className="field-hint c-red">Có ảnh hoặc video đã chụp hơn 15 phút. Xoá mục đó và chụp lại.</div>}
        </Section>

        <Section title="Vị trí" small>
          <Group>
            {geo.status === 'loading' && <Cell icon="location" iconColor="gray" title="Đang xác định vị trí…" trailing={<span className="spinner" />} />}
            {geo.status === 'error' && (
              <Cell icon="location" iconColor="red" title="Chưa có vị trí" sub={geoErrorText(geo.code)} trailing={<button className="btn sm tinted" onClick={relocate}>Thử lại</button>} />
            )}
            {geo.status === 'ok' && (
              <Cell
                icon="location"
                iconColor={geoOk ? 'green' : 'red'}
                title={geo.distance === null ? 'Đã ghi nhận vị trí' : geoOk ? `Tại siêu thị · cách ${formatDistance(geo.distance)}` : `Cách siêu thị ${formatDistance(geo.distance)}`}
                sub={
                  !store.location
                    ? 'Siêu thị chưa cài vị trí chuẩn, quản lý cần cài trong Cài đặt kho.'
                    : geoOk
                      ? `Sai số ±${geo.pos.accuracy} m`
                      : `Báo cáo phải chụp trong bán kính ${radius} m quanh siêu thị.`
                }
                trailing={!geoOk ? <button className="btn sm tinted" onClick={relocate}>Thử lại</button> : undefined}
              />
            )}
          </Group>
        </Section>

        <Section
          title={`Tự kiểm tra (${checks.filter(Boolean).length}/${checks.length})`}
          small
          footer={unchecked ? 'Chạm từng tiêu chí để xác nhận. Phải tích đủ tất cả mới gửi được báo cáo.' : undefined}
        >
          <Group>
            {area.criteria.map((c, i) => (
              <button
                key={i}
                className="cell"
                style={{ alignItems: 'flex-start', ['--sep-inset' as string]: '54px' }}
                onClick={() => setChecks((x) => x.map((v, k) => (k === i ? !v : v)))}
              >
                <Check on={checks[i]} color="green" ring={failedIdx.includes(i) ? 'red' : undefined} />
                <div className="cell-body">
                  <div className="t-sub" style={{ letterSpacing: -0.24 }}>
                    <span className="c2 tnum">{i + 1}. </span>
                    {c}
                  </div>
                  {failedIdx.includes(i) && <div className="t-foot c-red semibold mt8">Lần trước không đạt</div>}
                </div>
              </button>
            ))}
          </Group>
        </Section>

        <Section title="Ghi chú" small>
          <Group>
            <MentionInput multiline rows={3} className="textarea" placeholder="Tồn tại cần báo quản lý (nếu có). Gõ @ để gắn tên" value={note} onChange={setNote} />
          </Group>
        </Section>
      </div>
      <div className="bottom-bar">
        <button className="btn block" disabled={!canSend} onClick={send}>
          {busy ? (
            <>
              <span className="spinner" style={{ borderTopColor: '#fff', borderColor: 'rgba(255,255,255,0.3)' }} /> Đang gửi {progress}%
            </>
          ) : shots.length < minPhotos ? (
            `Cần thêm ${minPhotos - shots.length} ảnh hoặc video`
          ) : !geoOk ? (
            'Chưa xác nhận vị trí'
          ) : unchecked > 0 ? (
            `Còn ${unchecked} tiêu chí chưa tích`
          ) : (
            'Gửi báo cáo'
          )}
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** Dấu trên ô ảnh: video (nút phát + thời lượng), chụp bằng camera điện thoại */
export function MediaBadge({ item }: { item: { kind?: 'video'; dur?: number; device?: boolean } }) {
  if (!isVideo(item) && !item.device) return null;
  return (
    <>
      {isVideo(item) && (
        <span className="media-play" aria-hidden>
          <Icon name="play" size={18} />
        </span>
      )}
      <span className="media-tag">
        {isVideo(item) && (
          <>
            <Icon name="video" size={12} stroke={2.2} /> {fmtDur(item.dur)}
          </>
        )}
        {isVideo(item) && item.device ? ' · ' : ''}
        {item.device ? 'Camera ĐT' : ''}
      </span>
    </>
  );
}
