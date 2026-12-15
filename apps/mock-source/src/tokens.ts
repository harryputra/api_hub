export const DATASET = Symbol('DATASET');

/** Kunci API, latensi, dan batas laju mode vendor; hanya terdaftar bila `MOCK_MODE=vendor`. */
export const VENDOR_SETTINGS = Symbol('VENDOR_SETTINGS');
/** Jam monoton (milidetik) untuk token bucket; uji menggantinya agar tidak bergantung waktu nyata. */
export const VENDOR_CLOCK = Symbol('VENDOR_CLOCK');
/** Sumber acak latensi; uji dapat menggantinya dengan deret tetap. */
export const VENDOR_RANDOM = Symbol('VENDOR_RANDOM');
export const VENDOR_RATE_LIMITER = Symbol('VENDOR_RATE_LIMITER');
