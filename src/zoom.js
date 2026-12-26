// Full-screen chart with zoom and pan. It starts with everything in view.
const MAX = 12;

export function fullscreen(dialog, title, draw) {
  const host = dialog.querySelector('#full-chart');
  let from = 0;
  let size = 1;
  const render = () => {
    draw(host, { view: [from, from + size], height: Math.max(260, host.parentElement.clientHeight - 4) });
    dialog.querySelector('#zoom-level').textContent = `${Math.round(10 / size) / 10}×`;
    dialog.querySelector('[data-zoom="out"]').disabled = size >= 1;
    dialog.querySelector('[data-zoom="in"]').disabled = size <= 1 / MAX;
  };
  const set = (nextSize, nextFrom) => {
    size = Math.min(1, Math.max(1 / MAX, nextSize));
    from = Math.min(1 - size, Math.max(0, nextFrom));
    render();
  };
  // Zoom keeping the point at `anchor` (0..1 across the view) where it is.
  const zoom = (factor, anchor = 0.5) => {
    const next = Math.min(1, Math.max(1 / MAX, size * factor));
    set(next, from + (size - next) * anchor);
  };
  const across = (x) => {
    const r = host.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - r.left - 40) / (r.width - 52)));
  };

  dialog.querySelector('#full-title').textContent = title;
  dialog.onclick = (e) => {
    const b = e.target.closest('[data-zoom]');
    if (!b) return;
    if (b.dataset.zoom === 'all') set(1, 0);
    else if (b.dataset.zoom === 'left') set(size, from - size / 2);
    else if (b.dataset.zoom === 'right') set(size, from + size / 2);
    else zoom(b.dataset.zoom === 'in' ? 0.6 : 1 / 0.6, b.dataset.zoom === 'in' ? 1 : 0.5);
  };
  host.onwheel = (e) => {
    e.preventDefault();
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) set(size, from + (e.deltaX / host.clientWidth) * size);
    else zoom(Math.exp(e.deltaY / 300), across(e.clientX));
  };
  // One finger drags, two fingers pinch.
  const fingers = new Map();
  let start = null;
  const begin = () => {
    const xs = [...fingers.values()];
    start = { from, size, x: xs.reduce((a, b) => a + b, 0) / xs.length, gap: xs.length > 1 ? Math.abs(xs[0] - xs[1]) : 0 };
  };
  host.onpointerdown = (e) => {
    delete host.dataset.dragged;
    fingers.set(e.pointerId, e.clientX);
    begin();
  };
  host.onpointermove = (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, e.clientX);
    const xs = [...fingers.values()];
    const x = xs.reduce((a, b) => a + b, 0) / xs.length;
    const gap = xs.length > 1 ? Math.abs(xs[0] - xs[1]) : 0;
    if (Math.abs(x - start.x) < 6 && Math.abs(gap - start.gap) < 6 && !host.dataset.dragged) return;
    host.dataset.dragged = '1';
    const next = start.gap && gap ? Math.min(1, Math.max(1 / MAX, (start.size * start.gap) / gap)) : start.size;
    const anchor = across(start.x);
    set(next, start.from + (start.size - next) * anchor - ((x - start.x) / host.clientWidth) * next);
  };
  host.onpointerup = host.onpointercancel = host.onpointerleave = (e) => {
    fingers.delete(e.pointerId);
    if (fingers.size) begin();
  };
  delete host.dataset.dragged;
  dialog.showModal();
  render();
}
