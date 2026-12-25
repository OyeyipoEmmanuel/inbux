/** Scroll and text motion for the home page. Everything reads well without it. */
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import type { Scene } from "./scene.ts";

gsap.registerPlugin(ScrollTrigger, SplitText);

const HASH = "0123456789abcdef";

export async function animate(root: HTMLElement, page: AbortSignal, scene: Scene) {
  await document.fonts.ready;
  if (page.aborted) return;
  const all = <E extends Element = HTMLElement>(q: string, from: ParentNode = root) => [...from.querySelectorAll<E>(q)];
  const one = <E extends Element = HTMLElement>(q: string) => root.querySelector<E>(q)!;
  const media = gsap.matchMedia();
  page.addEventListener("abort", () => media.revert());

  media.add("(prefers-reduced-motion: no-preference)", () => {
    // The headline rises word by word from behind its own line.
    const title = SplitText.create(one(".hero h1"), { type: "lines,words", mask: "lines", linesClass: "line" });
    gsap.timeline({ defaults: { ease: "power4.out" }, onComplete: () => title.revert() })
      .set(one(".hero"), { visibility: "visible" })
      .from(title.words, { yPercent: 115, rotate: 5, duration: 1.1, stagger: 0.055 })
      .from(all(".hero .rise"), { y: 26, autoAlpha: 0, duration: 0.9, stagger: 0.09 }, 0.45);

    // Section titles, one line after another.
    for (const h of all("[data-title]")) {
      const lines = SplitText.create(h, { type: "lines", mask: "lines", linesClass: "line" });
      gsap.from(lines.lines, { yPercent: 110, duration: 1, stagger: 0.09, ease: "power4.out", onComplete: () => lines.revert(), scrollTrigger: { trigger: h, start: "top 84%" } });
    }
    for (const group of all("[data-rise]")) {
      gsap.from(group.children, { y: 56, autoAlpha: 0, scale: 0.97, duration: 0.95, stagger: 0.09, ease: "power3.out", scrollTrigger: { trigger: group, start: "top 80%" } });
    }

    // The statement fills with ink as you read it.
    const words = SplitText.create(one(".statement p"), { type: "words" }).words;
    gsap.fromTo(words, { opacity: 0.13 }, { opacity: 1, stagger: 0.1, ease: "none", scrollTrigger: { trigger: one(".statement"), start: "top 72%", end: "bottom 62%", scrub: 0.4 } });

    fingerprint(one("#fingerprint"));
    hideAddress(one(".hide"));
    gsap.from(one(".week i"), { scaleX: 0, transformOrigin: "left", duration: 1.8, ease: "power2.inOut", scrollTrigger: { trigger: one(".week"), start: "top 85%" } });
    for (const n of all("[data-count]")) {
      const end = Number(n.dataset.count);
      const value = { n: 0 };
      gsap.to(value, { n: end, duration: 1.5, ease: "power3.out", onUpdate: () => { n.textContent = String(Math.round(value.n)); }, scrollTrigger: { trigger: n, start: "top 88%", once: true } });
    }
    cheat();
    gsap.fromTo(one(".last"), { scale: 0.9, borderRadius: 72 }, { scale: 1, borderRadius: 40, ease: "none", scrollTrigger: { trigger: one(".last"), start: "top 95%", end: "top 35%", scrub: true } });
    gsap.from(all(".last .ring"), { scale: 0.7, opacity: 0, stagger: 0.05, transformOrigin: "center", ease: "none", scrollTrigger: { trigger: one(".last"), start: "top 90%", end: "center center", scrub: 0.5 } });
  });

  // Coins drop into the envelope and it closes. On wide screens the page waits for it.
  const fill = (s: ScrollTrigger) => { scene.progress = s.progress; };
  media.add("(prefers-reduced-motion: no-preference) and (min-width: 921px)", () => {
    ScrollTrigger.create({ trigger: one(".hero"), start: "top 72px", end: "+=950", pin: true, onUpdate: fill, refreshPriority: 2 });
  });
  media.add("(prefers-reduced-motion: no-preference) and (max-width: 920px)", () => {
    ScrollTrigger.create({ trigger: one(".hero canvas"), start: "top 45%", end: "bottom 45%", onUpdate: fill, refreshPriority: 2 });
  });
  media.add("(prefers-reduced-motion: no-preference) and (min-height: 560px)", () => story());

  // Pins push later sections down, so positions are measured from the top of the page.
  ScrollTrigger.sort();
  ScrollTrigger.refresh();

  /** The phone acts out one payment while the page stands still. */
  function story() {
    const section = one(".story");
    section.classList.add("live");
    const steps = all(".story .step");
    const screens = all(".story .screen");
    const dots = all(".story .dots i");
    const subject = one(".story [data-type]");
    const full = subject.dataset.type!;
    const typed = { n: 0 };
    const amount = { n: 0 };
    const total = one(".story [data-received]");
    const show = () => { subject.textContent = full.slice(0, Math.round(typed.n)); };
    show();
    gsap.set(steps.slice(1), { autoAlpha: 0, y: 40 });
    gsap.set(screens.slice(1), { autoAlpha: 0, xPercent: 12 });
    const swap = (i: number, at: number) => {
      t.to(steps[i - 1]!, { autoAlpha: 0, y: -40, duration: 0.35 }, at)
        .to(screens[i - 1]!, { autoAlpha: 0, xPercent: -12, duration: 0.4 }, at)
        .to(steps[i]!, { autoAlpha: 1, y: 0, duration: 0.4 }, at + 0.3)
        .to(screens[i]!, { autoAlpha: 1, xPercent: 0, duration: 0.4 }, at + 0.2);
    };
    const t = gsap.timeline({ defaults: { ease: "none" }, scrollTrigger: { trigger: section, start: "top top", end: "+=2600", pin: true, refreshPriority: 1, scrub: 0.5 } });
    t.to(typed, { n: full.length, duration: 1, onUpdate: show }, 0.1)
      .to(".story .screen:nth-child(1) .key", { scale: 0.94, duration: 0.08, yoyo: true, repeat: 1 }, 1.2)
      .to(dots[0]!, { scaleX: 1, duration: 1.4 }, 0);
    swap(1, 1.4);
    t.fromTo(".story .screen .print path", { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.8, stagger: 0.03 }, 1.9)
      .fromTo(".story .ok", { scale: 0.4, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.25, ease: "back.out(2)" }, 2.65)
      .to(dots[1]!, { scaleX: 1, duration: 1.6 }, 1.4);
    swap(2, 3);
    t.from(".story .screen:nth-child(3) .note", { y: -70, autoAlpha: 0, duration: 0.4, ease: "power3.out" }, 3.4)
      .to(amount, { n: 20, duration: 0.6, onUpdate: () => { total.textContent = `$${Math.round(amount.n)}`; } }, 3.6)
      .to(dots[2]!, { scaleX: 1, duration: 1.3 }, 3)
      .to({}, { duration: 0.4 });
    gsap.fromTo(".story .phone", { rotateY: -16, rotateX: 6, y: 90 }, { rotateY: 0, rotateX: 0, y: 0, ease: "none", scrollTrigger: { trigger: section, start: "top 90%", end: "top top", scrub: 0.4 } });
    return () => {
      section.classList.remove("live");
      subject.textContent = full;
      total.textContent = "$20";
    };
  }

  function fingerprint(svg: HTMLElement) {
    gsap.fromTo(all("path", svg), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 1.6, stagger: 0.09, ease: "power2.inOut", scrollTrigger: { trigger: svg, start: "top 80%" } });
  }

  /** An address turns into the number that Stellar sees. */
  function hideAddress(el: HTMLElement) {
    const [from, to] = [el.dataset.from!, el.dataset.to!];
    const state = { n: 0 };
    gsap.fromTo(state, { n: 0 }, {
      n: 1, duration: 2, delay: 0.7, ease: "power1.inOut", scrollTrigger: { trigger: el, start: "top 80%" },
      onUpdate: () => {
        const edge = state.n * (to.length + 6);
        el.textContent = Array.from({ length: Math.max(from.length, to.length) }, (_, i) =>
          i < edge - 6 ? to[i] ?? "" : i < edge ? HASH[Math.floor(Math.random() * 16)] : from[i] ?? "").join("");
        el.classList.toggle("hidden-now", state.n > 0.9);
      },
    });
  }

  /** $20 becomes $2,000, goes to Stellar, and is refused. */
  function cheat() {
    const amount = one(".heist [data-amount]");
    const status = one(".heist .status");
    const value = { n: 20 };
    const write = () => { amount.textContent = `$${Math.round(value.n).toLocaleString("en-US")}`; };
    gsap.timeline({ scrollTrigger: { trigger: one(".heist .ticket"), start: "top 62%" } })
      .set(value, { n: 20, onComplete: write })
      .set(status, { textContent: "Signed by Gmail for $20" })
      .to(one(".heist .ticket"), { rotate: -2, duration: 0.5, ease: "power2.out" }, 0.4)
      .to(value, { n: 2000, duration: 0.9, ease: "power2.in", onUpdate: write }, 0.8)
      .to(amount, { color: "#e5372c", duration: 0.3 }, 1.2)
      .set(status, { textContent: "Sending it to Stellar…" }, 1.7)
      .fromTo(one(".heist .stamped"), { scale: 2.6, autoAlpha: 0, rotate: 4 }, { scale: 1, autoAlpha: 1, rotate: -10, duration: 0.28, ease: "power4.in" }, 2.6)
      .set(status, { textContent: "The contract compared it with what Gmail signed" }, 2.88)
      .fromTo(one(".heist .ticket"), { x: 0 }, { keyframes: { x: [-12, 10, -7, 4, 0] }, duration: 0.4 }, 2.88);
  }
}
