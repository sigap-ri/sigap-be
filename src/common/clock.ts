/**
 * Sumber waktu tunggal. SEMUA aturan waktu (90 menit, 6 jam, 24 jam, jam kerja, kedaluwarsa token) memakai Clock,
 * tidak pernah `new Date()` atau `now()` SQL, sehingga uji bisa memajukan waktu (FakeClock) dan hasilnya pasti.
 */
export abstract class Clock {
  abstract now(): Date;
}

export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}

/** Jam tiruan untuk uji: mulai dari [start], maju hanya lewat [advance]/[set]. */
export class FakeClock extends Clock {
  private current: Date;

  constructor(start: Date | string = '2026-09-26T03:00:00Z') {
    super();
    this.current = new Date(start);
  }

  now(): Date {
    return new Date(this.current);
  }

  set(at: Date | string): void {
    this.current = new Date(at);
  }

  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
