/** Scroll and text motion for the home page. Everything reads well without it. */
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(ScrollTrigger, SplitText);

const HASH = "0123456789abcdef";

export async function animate(root: HTMLElement, page: AbortSignal) {
  await document.fonts.ready;
  if (page.aborted) return;
  const all = <E extends Element = HTMLElement>(q: string, from: ParentNode = root) => [...from.querySelectorAll<E>(q)];
  const one = <E extends Element = HTMLElement>(q: string) => root.querySelector<E>(q)!;
  const media = gsap.matchMedia();
  page.addEventListener("abort", () => media.revert());

  // First the section that holds still, because it pushes everything below it down.
  const calm = "(prefers-reduced-motion: no-preference)";
  media.add(`${calm} and (min-width: 921px) and (min-height: 560px), ${calm} and (min-height: 600px)`, story);

  media.add(calm, () => {
    // The headline rises word by word from behind its own line.
    const title = SplitText.create(one(".hero h1"), { type: "lines,words", mask: "lines", linesClass: "line" });
    gsap.timeline({ defaults: { ease: "power4.out" }, onComplete: () => title.revert() })
      .set(one(".hero"), { visibility: "visible" })
      .from(title.words, { yPercent: 110, duration: 0.9, stagger: 0.05 })
      .from(one(".hero-text").querySelectorAll(".lead, .row"), { y: 18, autoAlpha: 0, duration: 0.8, stagger: 0.08 }, 0.3)
      .from(one(".stage"), { y: 90, autoAlpha: 0, duration: 1.1 }, 0.4);
    gsap.fromTo(".stage-phone .phone", { y: 0 }, { y: -36, ease: "none", scrollTrigger: { trigger: one(".stage"), start: "top 40%", end: "bottom top", scrub: 0.4 } });

    // Section titles, one line after another.
    for (const h of all("[data-title]")) {
      const lines = SplitText.create(h, { type: "lines", mask: "lines", linesClass: "line" });
      gsap.from(lines.lines, { yPercent: 105, duration: 0.95, stagger: 0.09, ease: "power4.out", onComplete: () => lines.revert(), scrollTrigger: { trigger: h, start: "top 86%" } });
    }
    for (const group of all("[data-rise]")) {
      gsap.from(group.children, { y: 40, autoAlpha: 0, duration: 0.9, stagger: 0.09, ease: "power3.out", scrollTrigger: { trigger: group, start: "top 82%" } });
    }
    gsap.fromTo(".subjects-in", { yPercent: 0 }, { yPercent: -50, duration: 24, ease: "none", repeat: -1 });
    locks();
    hideAddress(one(".hide"));
    gsap.from(".week i", { scaleX: 0, transformOrigin: "left", duration: 1.6, ease: "power2.inOut", scrollTrigger: { trigger: one(".week"), start: "top 88%" } });
    gsap.from(all(".table > div"), { autoAlpha: 0, y: 14, duration: 0.6, stagger: 0.08, ease: "power3.out", scrollTrigger: { trigger: one(".table"), start: "top 82%" } });
    tries();
    gsap.from(all(".word i"), { yPercent: 105, duration: 1.1, stagger: 0.07, ease: "power4.out", scrollTrigger: { trigger: one(".word"), start: "top 92%" } });
  });

  ScrollTrigger.refresh();

  /** The phone acts out one payment while the page stands still. */
  function story() {
    const section = one(".story");
    section.classList.add("live");
    const [steps, screens] = [all(".story .step"), all(".story .screen")];
    const subject = one(".story [data-type]");
    const full = subject.dataset.type!;
    const typed = { n: 0 };
    let now = -1;
    const show = (i: number) => {
      if (i === now) return;
      now = i;
      for (const list of [steps, screens]) list.forEach((el, n) => { el.classList.toggle("on", n === i); el.classList.toggle("past", n < i); });
    };
    show(0);
    const write = () => { subject.textContent = full.slice(0, Math.round(typed.n)); };
    write();
    gsap.timeline({ defaults: { ease: "none" }, scrollTrigger: {
      trigger: section, start: "top top", end: "+=2200", pin: true, scrub: 0.4,
      onUpdate: (s) => show(Math.min(2, Math.floor(s.progress * 3))),
    } })
      .to(typed, { n: full.length, duration: 0.8, onUpdate: write }, 0.05)
      .fromTo(".story .ridges:not(.ghost) path", { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.6, stagger: 0.02 }, 1.12)
      .fromTo(".steps", { "--filled": 0 }, { "--filled": 1, duration: 3 }, 0);
    return () => {
      section.classList.remove("live");
      for (const el of [...steps, ...screens]) { el.classList.remove("past"); el.classList.add("on"); }
      subject.textContent = full;
    };
  }

  /** Both keys arrive, the contract checks them one by one, and the money moves. */
  function locks() {
    gsap.timeline({ defaults: { ease: "power3.out", duration: 0.6 }, scrollTrigger: { trigger: one(".locks"), start: "top 72%" } })
      .from(".lock", { x: -24, autoAlpha: 0, stagger: 0.15 })
      .from(".beams", { autoAlpha: 0, duration: 0.4 })
      .from(".vault", { y: 24, autoAlpha: 0 }, "<")
      .from(".vault .check", { autoAlpha: 0, x: -10, stagger: 0.28, duration: 0.4 })
      .from(".vault-end", { autoAlpha: 0, duration: 0.5 });
  }

  /** An address turns into the number that Stellar sees. */
  function hideAddress(el: HTMLElement) {
    const [from, to] = [el.dataset.from!, el.dataset.to!];
    const state = { n: 0 };
    gsap.fromTo(state, { n: 0 }, {
      n: 1, duration: 1.8, delay: 0.6, ease: "power1.inOut", scrollTrigger: { trigger: el, start: "top 84%" },
      onUpdate: () => {
        const edge = state.n * (to.length + 6);
        el.textContent = Array.from({ length: Math.max(from.length, to.length) }, (_, i) =>
          i < edge - 6 ? to[i] ?? "" : i < edge ? HASH[Math.floor(Math.random() * 16)] : from[i] ?? "").join("");
      },
    });
  }

  /** Each forgery goes to Stellar and comes back refused. */
  function tries() {
    const t = gsap.timeline({ scrollTrigger: { trigger: one(".tries"), start: "top 74%" } });
    all(".try").forEach((row, i) => {
      t.from(row, { autoAlpha: 0, y: 16, duration: 0.5, ease: "power3.out" }, i * 0.55)
        .from(row.querySelector(".pill"), { autoAlpha: 0, scale: 1.25, duration: 0.25, ease: "power3.out" }, i * 0.55 + 0.75);
    });
  }
}
