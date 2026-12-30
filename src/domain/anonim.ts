/** Penulis laporan/komentar seperti terlihat [viewerId]: anonim → tanpa nama, dan user_id hanya untuk pemiliknya. */
export function penulis(viewerId: string, r: { user_id: string; nama: string; anonim: boolean }) {
  return { user_id: r.anonim && r.user_id !== viewerId ? null : r.user_id, nama: r.anonim ? 'Anonim' : r.nama };
}
