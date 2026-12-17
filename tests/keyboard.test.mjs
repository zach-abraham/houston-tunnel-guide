// The iPhone keyboard gap: iOS can leave a Home Screen app too short after the keyboard closes. Chrome
// doesn't have the bug, so this fakes it: innerHeight stays short until the page is laid out with the
// body hidden, which is what makes iOS measure again. Whether real iOS recovers needs a real iPhone.
import { STUBS, planCFA } from "./helpers.mjs";

const IPHONE = `(() => {
  const real = Object.getOwnPropertyDescriptor(window, "innerHeight").get;
  window.__stuck = false; window.__flips = 0;
  Object.defineProperty(window, "innerHeight", { configurable: true, get: () => real.call(window) - (window.__stuck ? 78 : 0) });
  const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight").get;
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get() {
    if (this === document.body && this.style.display === "none") { window.__flips++; window.__stuck = false; }
    return own.call(this);
  } });
})();`;

export default async function (t) {
  const flips = () => t.eval(`window.__flips`);
  const type = (sel) => t.eval(`document.querySelector("${sel}").focus()`);
  await t.preload(STUBS);
  await t.preload(IPHONE);
  await t.size(375, 812, true);

  // not from the Home Screen: leave the page alone
  await t.goto();
  await t.click("#reportBtn"); await type("#reportText");
  await t.eval(`window.__stuck = true`);
  await t.click("#sendReport"); await t.sleep(900);
  t.ok((await flips()) === 0, "in a normal browser tab nothing is re-measured");

  await t.preload(`Object.defineProperty(navigator, "standalone", { get: () => true });`);
  await t.goto();
  await planCFA(t);
  await t.click("#reportBtn"); await type("#reportText");
  await t.click("#sendReport"); await t.sleep(900);
  t.ok((await flips()) === 0, "keyboard closes cleanly: nothing to fix, so no flicker");

  await t.eval(`document.getElementById("sheet").scrollTop = 120`);
  const before = await t.eval(`document.getElementById("sheet").scrollTop`);
  await t.eval(`document.getElementById("report").showModal()`); await type("#reportText");
  await t.eval(`window.__stuck = true`);
  await t.sleep(900);
  t.ok((await flips()) === 0, "still typing: the page is left alone");
  await t.click("#sendReport"); await t.sleep(900);
  t.ok((await flips()) === 1, "page stuck short after sending a report: measured again, once");
  t.ok(before > 0 && (await t.eval(`document.getElementById("sheet").scrollTop`)) === before, `and the steps stay scrolled where they were (${before}px)`);
  t.ok((await t.eval(`getComputedStyle(document.body).display`)) !== "none" && (await t.visible("#steps")), "and everything is showing again");

  // a shorter window that really is shorter (phone turned sideways) isn't a gap
  await t.size(812, 375, true); await t.sleep(200);
  await t.click("#menuBtn"); await t.eval(`document.getElementById("menu").close()`); await t.sleep(900);
  t.ok((await flips()) === 1, "turning the phone isn't mistaken for the gap");
  await t.size(375, 812, true);
  await t.eval(`document.getElementById("clearRoute").click()`);
}
