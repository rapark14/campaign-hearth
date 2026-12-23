/**
 * How a picture sits on the Hearth: { x, y, ox, oy, zoom, layout, title }.
 *
 * Screens differ, so a position isn't pixels. x and y (0 to 1) say which part shows where the picture is bigger than its
 * space, as CSS background-position does, so a picture that fills the GM's screen fills everyone's. ox and oy are how far
 * past that it was dragged, as a share of the space; the gap this leaves is filled with a blurred copy.
 * zoom 1 just fills the space; 0 shows the whole picture.
 */
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);

export const MIN_ZOOM = 0.2, MAX_ZOOM = 4;
export const LAYOUTS = ["auto", "beside", "behind"];
export const standard = layout => ({ x: 0.5, y: layout === "landscape" ? 0.5 : 0.18, ox: 0, oy: 0, zoom: 1, layout: "auto", title: "bottom" });

export function clean(fit) {
  return { x: clamp(num(fit?.x, 0.5), 0, 1), y: clamp(num(fit?.y, 0.5), 0, 1), ox: clamp(num(fit?.ox, 0), -1, 1), oy: clamp(num(fit?.oy, 0), -1, 1),
    zoom: fit?.zoom === 0 ? 0 : clamp(num(fit?.zoom, 1), MIN_ZOOM, MAX_ZOOM),
    layout: LAYOUTS.includes(fit?.layout) ? fit.layout : "auto", title: fit?.title === "top" ? "top" : "bottom" };
}

/** Which way the Hearth is laid out: "portrait" is a column beside the board, "landscape" fills the screen behind it. */
export const orientation = (fit, size) => (fit?.layout === "beside" ? "portrait" : fit?.layout === "behind" ? "landscape"
  : size && size.w / Math.max(1, size.h) > 1.15 ? "landscape" : "portrait");

/** The picture's rectangle inside a box: { left, top, w, h, zoom, gap }. */
export function place(fit, size, box) {
  const cover = Math.max(box.w / size.w, box.h / size.h), contain = Math.min(box.w / size.w, box.h / size.h);
  const k = fit.zoom === 0 ? contain : cover * fit.zoom, w = size.w * k, h = size.h * k;
  const left = fit.x * (box.w - w) + fit.ox * box.w, top = fit.y * (box.h - h) + fit.oy * box.h;
  return { left, top, w, h, zoom: k / cover, gap: left > 0.5 || top > 0.5 || left + w < box.w - 0.5 || top + h < box.h - 0.5 };
}

/** One axis: turn a wanted edge position back into a share of the slack and what's left over. Some picture always shows. */
function axis(at, size, box, was) {
  const p = clamp(at, 0.15 * box - size, 0.85 * box), slack = box - size;
  const inside = clamp(p, Math.min(0, slack), Math.max(0, slack));
  return [Math.abs(slack) < 0.5 ? was : clamp(inside / slack, 0, 1), (p - inside) / box];
}

/** The same fit with the picture moved to left/top, for a picture w by h. */
export function moveTo(fit, { left, top, w, h }, box) {
  const [x, ox] = axis(left, w, box.w, fit.x), [y, oy] = axis(top, h, box.h, fit.y);
  return { ...fit, x, y, ox, oy };
}

/** Zoom, keeping the point of the picture under `at` (in the box) where it is. */
export function zoomTo(fit, size, box, zoom, at) {
  const now = place(fit, size, box), z = clamp(zoom, MIN_ZOOM, MAX_ZOOM), k = z / now.zoom;
  return moveTo({ ...fit, zoom: z }, { left: at.x - (at.x - now.left) * k, top: at.y - (at.y - now.top) * k, w: now.w * k, h: now.h * k }, box);
}
