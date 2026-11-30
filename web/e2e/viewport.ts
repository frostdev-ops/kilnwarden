// The two screens every tour runs at. KWA_DESKTOP=<width>x<height> changes the desktop one (the look's before and after
// pictures are taken at 1440x900); the phone is always 390x844.
const m = /^(\d{3,4})x(\d{3,4})$/.exec(process.env.KWA_DESKTOP ?? '');
export const DESKTOP = m ? { width: Number(m[1]), height: Number(m[2]) } : { width: 1280, height: 800 };
export const PHONE = { width: 390, height: 844 };
