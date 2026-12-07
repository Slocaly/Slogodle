import Matter from "matter-js";
import { LOGOS } from "@slogodle/logos";
import type { Logo } from "@slogodle/logos";

const MARK = "/slogodle-mark.svg";
// Icons referenced in @slogodle/logos that have no file under public/logos yet.
const MISSING_ICONS = new Set(["/logos/denojs.svg"]);
const WALL = 60;
const SCATTER_RADIUS = 425;
// Room around each sprite so its baked shadow is not clipped.
const SHADOW_PAD = 32;

export interface Pile {
  /** Throw `n` extra logos in from one side of the screen */
  launch: (n: number) => void;
  /** Remove every logo added by `launch` */
  clearLaunched: () => void;
  stop: () => void;
}

interface Item {
  img: HTMLImageElement;
  /** Logo and shadow pre-rendered once; undefined until the image has loaded */
  sprite?: HTMLCanvasElement;
  body: Matter.Body;
  w: number;
  h: number;
  launched?: boolean;
}

function randomLogos(n: number): Logo[] {
  const pool = LOGOS.filter((logo) => !MISSING_ICONS.has(logo.icon));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

/**
 * Physics pile of random logos from the game resting at the bottom of `container`.
 * Logos thrown in by `launch` are the Slogodle mark.
 * Clicking anywhere in `hero` (outside interactive elements) scatters it.
 */
export function startPile(
  container: HTMLElement,
  hero: HTMLElement,
  maxCount = 45,
): Pile {
  const { Engine, Bodies, Body, Composite, Events, Runner } = Matter;
  container.innerHTML = "";

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const engine = Engine.create();
  let W = container.clientWidth;
  let H = container.clientHeight;
  let walls: Matter.Body[] = [];

  const makeWalls = () => {
    if (walls.length > 0) Composite.remove(engine.world, walls);
    const o = { friction: 0.8, isStatic: true };
    walls = [
      Bodies.rectangle(W / 2, H + WALL / 2, W + WALL * 2, WALL, o),
      Bodies.rectangle(-WALL / 2, H / 2 - 400, WALL, H + 1000, o),
      Bodies.rectangle(W + WALL / 2, H / 2 - 400, WALL, H + 1000, o),
      Bodies.rectangle(W / 2, -900 - WALL / 2, W + WALL * 2, WALL, o),
    ];
    Composite.add(engine.world, walls);
  };
  makeWalls();

  const mobile = W < 640 || window.innerHeight < 600;
  const [mn, mx] = mobile ? [36, 60] : [64, 104];
  const band = window.innerHeight * 0.3;
  const avg = ((mn + mx) / 2) ** 2;
  const count = Math.min(
    maxCount,
    Math.max(6, Math.floor((W * band * 0.55) / avg)),
  );
  const randomSize = () => mn + Math.random() * (mx - mn);

  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
  container.append(canvas);
  const ctx = canvas.getContext("2d")!;
  let dpr = 1;
  const sizeCanvas = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(container.clientWidth * dpr);
    canvas.height = Math.round(container.clientHeight * dpr);
  };
  sizeCanvas();

  const shadowColor = () =>
    getComputedStyle(container).getPropertyValue("--shadow").trim();
  let shadow = shadowColor();

  // Drawing the SVG and blurring its shadow once here keeps each frame to a plain bitmap copy.
  const makeSprite = ({ img, w, h }: Item) => {
    const sprite = document.createElement("canvas");
    sprite.width = Math.ceil((w + SHADOW_PAD * 2) * dpr);
    sprite.height = Math.ceil((h + SHADOW_PAD * 2) * dpr);
    const c = sprite.getContext("2d")!;
    // Shadow values ignore the canvas transform, so they are given in device pixels.
    c.shadowColor = shadow;
    c.shadowBlur = 16 * dpr;
    c.shadowOffsetY = 6 * dpr;
    const nw = img.naturalWidth || w;
    const nh = img.naturalHeight || h;
    const k = Math.min(w / nw, h / nh);
    c.drawImage(
      img,
      (SHADOW_PAD + (w - nw * k) / 2) * dpr,
      (SHADOW_PAD + (h - nh * k) / 2) * dpr,
      nw * k * dpr,
      nh * k * dpr,
    );
    return sprite;
  };

  const makeItem = (
    src: string,
    body: Matter.Body,
    w: number,
    h: number,
    launched = false,
  ) => {
    const img = new Image();
    const item: Item = { body, h, img, launched, w };
    img.onload = () => {
      item.sprite = makeSprite(item);
    };
    img.src = src;
    return item;
  };

  const makeBody = (x: number, y: number, w: number, h: number) =>
    Bodies.rectangle(x, y, w, h, {
      angle: Math.random() * Math.PI * 2,
      chamfer: { radius: Math.min(w, h) * 0.18 },
      friction: 0.6,
      frictionAir: 0.02,
      restitution: 0.15,
    });

  let items: Item[] = [];
  for (const logo of randomLogos(count)) {
    const s = randomSize();
    const aspect = logo.aspect || 1;
    const w = aspect >= 1 ? s : s * aspect;
    const h = aspect >= 1 ? s / aspect : s;
    const x = w / 2 + Math.random() * Math.max(W - w, 1);
    const y = reduced
      ? H - h / 2 - Math.random() * 60
      : -h - Math.random() * 700;
    const body = makeBody(x, y, w, h);
    if (!reduced) {
      Body.setVelocity(body, {
        x: (Math.random() - 0.5) * 30,
        y: Math.random() * 6,
      });
      Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.6);
    }
    items.push(makeItem(logo.icon, body, w, h));
  }
  Composite.add(
    engine.world,
    items.map((i) => i.body),
  );

  const draw = () => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const { sprite, body, w, h } of items) {
      if (!sprite) continue;
      const cos = Math.cos(body.angle);
      const sin = Math.sin(body.angle);
      ctx.setTransform(
        cos * dpr,
        sin * dpr,
        -sin * dpr,
        cos * dpr,
        body.position.x * dpr,
        body.position.y * dpr,
      );
      ctx.drawImage(
        sprite,
        -w / 2 - SHADOW_PAD,
        -h / 2 - SHADOW_PAD,
        w + SHADOW_PAD * 2,
        h + SHADOW_PAD * 2,
      );
    }
  };

  const rebuildSprites = () => {
    for (const item of items) {
      if (item.sprite) item.sprite = makeSprite(item);
    }
  };
  // The shadow is baked into the sprites, so redo them when the theme changes.
  const themeObserver = new MutationObserver(() => {
    shadow = shadowColor();
    rebuildSprites();
  });
  themeObserver.observe(document.documentElement, {
    attributeFilter: ["data-theme"],
  });

  const runner = Runner.create();
  // Draw once per displayed frame, however many physics steps it took.
  Events.on(runner, "afterTick", draw);
  Runner.run(runner, engine);

  const onDown = (e: PointerEvent) => {
    if ((e.target as Element).closest('a,button,input,summary,[role="button"]'))
      return;
    const r = container.getBoundingClientRect();
    const cx = e.clientX - r.left;
    const cy = e.clientY - r.top;
    for (const { body } of items) {
      const dx = body.position.x - cx;
      const dy = body.position.y - cy;
      const d = Math.hypot(dx, dy) || 1;
      if (d > SCATTER_RADIUS) continue;
      const imp = (1 - d / SCATTER_RADIUS) * 40;
      Body.setVelocity(body, {
        x: body.velocity.x + (dx / d) * imp,
        y: body.velocity.y + (dy / d) * imp,
      });
      Body.setAngularVelocity(
        body,
        body.angularVelocity + (Math.random() - 0.5) * 0.6,
      );
    }
  };
  hero.addEventListener("pointerdown", onDown);

  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  const ro = new ResizeObserver(() => {
    const previousDpr = dpr;
    sizeCanvas();
    if (dpr !== previousDpr) rebuildSprites();
    draw();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      W = container.clientWidth;
      H = container.clientHeight;
      makeWalls();
    }, 150);
  });
  ro.observe(container);

  const timers: ReturnType<typeof setTimeout>[] = [];

  return {
    clearLaunched() {
      const gone = items.filter((i) => i.launched);
      if (gone.length === 0) return;
      Composite.remove(
        engine.world,
        gone.map((i) => i.body),
      );
      items = items.filter((i) => !i.launched);
    },
    launch(n) {
      if (reduced) return;
      const left = Math.random() < 0.5;
      for (let k = 0; k < n; k++) {
        timers.push(
          setTimeout(() => {
            const s = randomSize();
            const x = left ? s / 2 + 10 : W - s / 2 - 10;
            const y = H * 0.55 + Math.random() * H * 0.15;
            const body = makeBody(x, y, s, s);
            const sp = 30 + Math.random() * 10;
            Body.setVelocity(body, {
              x: left ? sp : -sp,
              y: -(15 + Math.random() * 10),
            });
            Body.setAngularVelocity(body, (Math.random() - 0.5) * 1);
            Composite.add(engine.world, body);
            items.push(makeItem(MARK, body, s, s, true));
          }, k * 90),
        );
      }
    },
    stop() {
      timers.forEach(clearTimeout);
      ro.disconnect();
      themeObserver.disconnect();
      clearTimeout(resizeTimer);
      hero.removeEventListener("pointerdown", onDown);
      Runner.stop(runner);
      Composite.clear(engine.world, false);
      Engine.clear(engine);
      container.innerHTML = "";
    },
  };
}
