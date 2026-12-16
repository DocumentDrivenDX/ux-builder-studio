/* Bring an element into view by scrolling only boxes that scroll (overflow
   auto or scroll), else the page; never scrollIntoView, which also scrolls
   boxes that only clip. In the studio the app's preview sits in such a box,
   and scrollIntoView shifted the whole studio page up, leaving it blank below.
   block "start" puts the element's top at the top when it is above it;
   "nearest" scrolls as little as needed. */
export function reveal(el: HTMLElement, { block = "nearest" }: { block?: "start" | "nearest" } = {}) {
  let box: HTMLElement | null = el.parentElement;
  while (box && box !== document.body && box !== document.documentElement) {
    const y = getComputedStyle(box).overflowY;
    if ((y === "auto" || y === "scroll") && box.scrollHeight > box.clientHeight) break;
    box = box.parentElement;
  }
  const r = el.getBoundingClientRect();
  const page = !box || box === document.body || box === document.documentElement;
  const top = page ? 0 : box!.getBoundingClientRect().top;
  const bottom = page ? window.innerHeight : box!.getBoundingClientRect().bottom;
  let by = 0;
  if (r.top < top) by = r.top - top;
  else if (block === "nearest" && r.bottom > bottom) by = Math.min(r.bottom - bottom, r.top - top);
  if (!by) return;
  if (page) window.scrollBy({ top: by, behavior: "smooth" });
  else box!.scrollBy({ top: by, behavior: "smooth" });
}
