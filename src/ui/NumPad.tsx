// Bàn phím số của app (dùng chung với Kiểm quỹ): không bật bàn phím iPhone, có Ô trước / Ô tiếp, Xong, Đóng.
import type { ReactNode } from 'react';
import { Icon } from './Icon';

/** sep: phím thứ ba của hàng cuối — dấu phẩy (tiền theo triệu) hoặc 00 (số lượng) */
export function NumPad({ sep, last, onKey }: { sep: ',' | '00'; last: boolean; onKey: (k: string) => void }) {
  const key = (k: string, children: ReactNode, cls = '', label?: string) => (
    <button type="button" className={`pad-k${cls ? ` ${cls}` : ''}`} data-k={k} aria-label={label || k} onMouseDown={(e) => e.preventDefault()} onClick={() => onKey(k)}>
      {children}
    </button>
  );
  return (
    <div className="cash-pad" role="group" aria-label="Bàn phím số">
      {key('1', '1')}
      {key('2', '2')}
      {key('3', '3')}
      {key('back', '⌫', 'fn', 'Xoá lùi')}
      {key('4', '4')}
      {key('5', '5')}
      {key('6', '6')}
      {key('prev', <Icon name="chevronUp" size={20} stroke={2.4} />, 'fn', 'Ô trước')}
      {key('7', '7')}
      {key('8', '8')}
      {key('9', '9')}
      {key(
        'next',
        <>
          {last ? 'Xong' : 'Tiếp'}
          {!last && <Icon name="chevronDown" size={17} stroke={2.6} />}
        </>,
        'go',
        last ? 'Xong' : 'Ô tiếp',
      )}
      {key('clear', 'C', 'fn', 'Xoá hết')}
      {key('0', '0')}
      {key(sep, sep, 'sm', sep === ',' ? 'Dấu phẩy' : 'Thêm 00')}
      {key('done', 'Đóng', 'fn', 'Đóng bàn phím')}
    </div>
  );
}
