/**
 * Katalog kode error API (API Docs Fase 1). Body gagal selalu `{ msg, code }`. [message] menimpa pesan bawaan bila
 * endpoint punya kalimat sendiri di API docs (mis. "Laporan tidak ditemukan").
 */
const ERRORS = {
  VALIDATION_ERROR: { status: 400, message: 'Data yang dikirim tidak valid' },
  UNAUTHORIZED: { status: 401, message: 'Token tidak valid atau sudah kedaluwarsa' },
  NOT_OWNER: { status: 403, message: 'Kamu hanya bisa mengubah milikmu sendiri' },
  OWN_REPORT: { status: 403, message: 'Kamu tidak bisa vote laporanmu sendiri' },
  NOT_FOUND: { status: 404, message: 'Data tidak ditemukan' },
  EMAIL_TAKEN: { status: 409, message: 'Email sudah terdaftar' },
  KEJADIAN_CLOSED: { status: 409, message: 'Kejadian sudah selesai atau kedaluwarsa' },
  PAYLOAD_TOO_LARGE: { status: 413, message: 'Ukuran foto maksimal 2 MB' },
  FIELD_LOCKED: { status: 422, message: 'Kategori dan lokasi tidak bisa diubah' },
  OUTSIDE_JAKARTA: { status: 422, message: 'Sigap RI baru tersedia untuk DKI Jakarta' },
  GPS_INACCURATE: { status: 422, message: 'Lokasi GPS kurang akurat, coba di tempat terbuka' },
  MEDIA_LIMIT: { status: 422, message: 'Maksimal 3 foto per laporan' },
  RATE_LIMITED: { status: 429, message: 'Terlalu banyak permintaan. Coba lagi nanti' },
  SERVER_ERROR: { status: 500, message: 'Terjadi kesalahan di server. Silakan coba lagi nanti' },
} as const satisfies Record<string, { status: number; message: string }>;

export type ErrorCode = keyof typeof ERRORS;

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message?: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message ?? ERRORS[code].message);
    this.name = 'AppError';
  }

  get status(): number {
    return ERRORS[this.code].status;
  }
}
