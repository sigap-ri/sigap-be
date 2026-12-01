import { parseGradioSse } from './ai-client';

describe('parseGradioSse', () => {
  it('mengambil output pertama dari event complete', () => {
    expect(parseGradioSse('event: generating\ndata: null\n\nevent: complete\ndata: [{"ok":1}]\n\n')).toEqual({ ok: 1 });
  });

  it('event error / tanpa complete / data kosong = gagal', () => {
    expect(() => parseGradioSse('event: error\ndata: "Token salah"\n')).toThrow(/Token salah/);
    expect(() => parseGradioSse('event: heartbeat\ndata: null\n')).toThrow(/tanpa event complete/);
    expect(() => parseGradioSse('event: complete\ndata: []\n')).toThrow(/kosong/);
  });
});
