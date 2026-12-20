/**
 * Frame guard of the screener app (P19, finding 001). Only `/embed/*` may be framed by other sites
 * (P12 §3); the app routes send `frame-ancestors 'none'`, and the app also refuses to render inside
 * any frame, so a path the header rules do not list cannot be used for clickjacking either.
 */
export interface FrameWindow {
  self: unknown;
  top: unknown;
}

export function isFramed(win: FrameWindow): boolean {
  try {
    return win.self !== win.top;
  } catch {
    // Some browsers throw on a cross-origin `top`: that only happens inside a frame.
    return true;
  }
}
