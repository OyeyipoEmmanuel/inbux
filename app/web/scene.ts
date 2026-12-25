/** The 3D envelope on the home page. Coins fly into it, it closes, and it flies to the inbox. */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const BLUE = 0x2447ff;
const W = 3.4;
const H = 2.25;

/** The face of a coin or a letter, drawn once. */
function picture(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  draw(canvas.getContext("2d")!);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function coin(color: string, light: string, mark: string) {
  const group = new THREE.Group();
  const metal = new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.2 });
  // The outline of half a coin, spun around its axis: a raised rim and a flat face.
  const outline = [[0, 0.07], [0.44, 0.07], [0.47, 0.11], [0.54, 0.11], [0.58, 0.07], [0.58, -0.07], [0.54, -0.11], [0.47, -0.11], [0.44, -0.07], [0, -0.07]];
  const body = new THREE.Mesh(new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 72), metal);
  body.rotation.x = Math.PI / 2;
  group.add(body);
  const face = new THREE.MeshPhysicalMaterial({
    map: picture(256, 256, (c) => {
      c.fillStyle = color;
      c.fillRect(0, 0, 256, 256);
      c.fillStyle = light;
      c.font = "800 190px Onest, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(mark, 128, 138);
    }),
    roughness: 0.3, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.2,
  });
  for (const side of [1, -1]) {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.44, 48), face);
    disc.position.z = 0.0715 * side;
    disc.rotation.y = side < 0 ? Math.PI : 0;
    group.add(disc);
  }
  return group;
}

/** An @ made of one bent tube. */
function at() {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    points.push(new THREE.Vector3(Math.cos(a) * 0.24, Math.sin(a) * 0.24, 0));
  }
  for (let i = 1; i <= 8; i++) points.push(new THREE.Vector3(0.24 + i * 0.004, -i * 0.022, 0));
  for (let i = 0; i <= 60; i++) {
    const a = -0.75 + (i / 60) * Math.PI * 1.86;
    const r = 0.36 + Math.min(i / 14, 1) * 0.2;
    points.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
  }
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 260, 0.075, 18);
  const paint = new THREE.MeshPhysicalMaterial({ color: BLUE, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.1 });
  const group = new THREE.Group();
  group.add(new THREE.Mesh(tube, paint));
  for (const p of [points[0]!, points.at(-1)!]) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.075, 18, 18), paint);
    cap.position.copy(p);
    group.add(cap);
  }
  return group;
}

function envelope() {
  const group = new THREE.Group();
  const paper = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.35 });
  const cover = new THREE.MeshPhysicalMaterial({ color: 0xd3dcff, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.25 });
  const blue = new THREE.MeshPhysicalMaterial({ color: BLUE, roughness: 0.6, clearcoat: 0.15, clearcoatRoughness: 0.5, side: THREE.DoubleSide });

  const back = new THREE.Mesh(new RoundedBoxGeometry(W, H, 0.09, 5, 0.045), blue);
  back.position.z = -0.12;

  const [x, y, r] = [W / 2, H / 2, 0.12];
  const front = new THREE.Shape();
  front.moveTo(-x, y - 0.12);
  front.lineTo(-0.16, -0.16);
  front.quadraticCurveTo(0, -0.29, 0.16, -0.16);
  front.lineTo(x, y - 0.12);
  front.lineTo(x, -y + r);
  front.quadraticCurveTo(x, -y, x - r, -y);
  front.lineTo(-x + r, -y);
  front.quadraticCurveTo(-x, -y, -x, -y + r);
  const bevel = { depth: 0.05, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.025, bevelSegments: 4, curveSegments: 12 };
  const pocket = new THREE.Mesh(new THREE.ExtrudeGeometry(front, bevel), cover);
  pocket.position.z = 0.1;

  // The flap turns around the envelope's top edge.
  const triangle = new THREE.Shape();
  triangle.moveTo(-x, 0);
  triangle.lineTo(-x, -0.14);
  triangle.lineTo(-0.2, -1.36);
  triangle.quadraticCurveTo(0, -1.52, 0.2, -1.36);
  triangle.lineTo(x, -0.14);
  triangle.lineTo(x, 0);
  const flap = new THREE.Group();
  flap.position.set(0, y - 0.03, -0.06);
  flap.add(new THREE.Mesh(new THREE.ExtrudeGeometry(triangle, { ...bevel, depth: 0.03 }), blue));

  const letter = new THREE.Mesh(new RoundedBoxGeometry(W - 0.5, H - 0.25, 0.03, 4, 0.015), [
    ...Array(4).fill(paper),
    new THREE.MeshPhysicalMaterial({
      roughness: 0.6,
    }),
    paper,
  ]);
  group.add(back, pocket, flap, letter);
  const write = (amount: string) => {
    const page = (letter.material as THREE.MeshPhysicalMaterial[])[4]!;
    page.map?.dispose();
    page.map = picture(1160, 800, (c) => {
      c.fillStyle = "#fff";
      c.fillRect(0, 0, 1160, 800);
      c.fillStyle = "#4c5472";
      c.font = "600 62px Onest, sans-serif";
      c.fillText("You sent", 90, 130);
      c.fillStyle = "#0c0f1f";
      c.font = `800 ${amount.length > 4 ? 190 : 250}px Onest, sans-serif`;
      c.fillText(amount, 78, 365);
    });
    page.needsUpdate = true;
  };
  return { group, flap, letter, write };
}

const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

export interface Scene {
  /** 0 is an open envelope, 1 is when every coin is inside and it is closed. */
  progress: number;
  /** 0 is in the middle, 1 is inside the other person's inbox. */
  fly: number;
  /** When this envelope appeared. Setting it to now makes a new one arrive. */
  born: number;
  amount: string;
}

export function start(canvas: HTMLCanvasElement, page: AbortSignal, still: boolean, state: Scene) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  const scene = new THREE.Scene();
  const light = new THREE.PMREMGenerator(renderer);
  scene.environment = light.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.5;
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(-3, 5, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 6;
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
  sun.shadow.bias = -0.001;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);

  const mail = envelope();
  const world = new THREE.Group();
  world.add(mail.group);
  const gold = ["#ffb400", "#7a4300"] as const;
  const royal = ["#2447ff", "#ffffff"] as const;
  // Where each piece floats, how big it is, and how it leans.
  const pieces = ([
    [coin(...gold, "$"), -2.1, 1.55, 0.8, 1.2, 0.5],
    [coin(...royal, "$"), 2.2, 1.35, 0.7, 1.0, -0.6],
    [coin(...gold, "$"), 2.1, -1.1, 1.0, 0.95, -0.45],
    [coin(...gold, "$"), 0.95, 2.2, 0.35, 0.72, 0.3],
    [coin(...royal, "$"), -1.85, -1.35, 0.9, 0.72, 0.6],
    [at(), -2.5, -0.05, 0.75, 0.9, 0.35],
  ] as [THREE.Group, number, number, number, number, number][]).map(([object, px, py, pz, size, lean], i) => {
    object.scale.setScalar(size);
    world.add(object);
    return { object, home: new THREE.Vector3(px, py, pz), size, lean, i };
  });
  world.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
  });
  scene.add(world);

  const pointer = { x: 0, y: 0 };
  let [turnX, turnY, eased, visible, last] = [0, 0, 0, true, 0];
  let written = "";

  const draw = (now: number) => {
    const time = still ? 0 : now / 1000;
    const appear = still ? 9 : (now - state.born) / 1000;
    if (written !== state.amount) mail.write((written = state.amount));
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const follow = still ? 1 : 1 - Math.exp(-dt * 7);
    // A new envelope starts open at once.
    eased = state.progress === 0 ? 0 : eased + (state.progress - eased) * follow * 2;
    turnX += (pointer.y * 0.14 - turnX) * follow;
    turnY += (pointer.x * 0.24 - turnY) * follow;

    for (const { object, home, size, lean, i } of pieces) {
      const arrive = 1 - Math.pow(1 - Math.min(Math.max((appear - 0.35 - i * 0.09) / 0.9, 0), 1), 4);
      const into = Math.min(Math.max((eased - 0.02 - i * 0.07) / 0.42, 0), 1);
      const bob = Math.sin(time * 1.1 + i * 1.7) * 0.09 * (1 - into);
      // In front of the envelope until it is above the opening, then straight down into it.
      const lift = smooth(0, 0.62, into);
      const drop = smooth(0.58, 1, into);
      const mix = (a: number, b: number, t: number) => a + (b - a) * t;
      object.position.set(
        mix(home.x * arrive * (camera.aspect > 1.6 ? 0.88 : 1), (i - 2.5) * 0.2, lift), mix(home.y * arrive + bob, 1.8, lift) - drop * 2.1, mix(home.z, 0.06, smooth(0.72, 1, lift)));
      const loose = 1 - lift;
      object.rotation.set(Math.sin(time * 0.7 + i) * 0.16 * loose, (lean + Math.sin(time * 0.5 + i * 2) * 0.3) * loose + lift * Math.PI * 2, lean * 0.4 * loose);
      object.scale.setScalar(size * arrive * (1 - lift * 0.6));
      object.visible = into < 0.995;
    }
    const opening = 1 - Math.pow(1 - Math.min(Math.max((appear - 0.15) / 1, 0), 1), 3);
    const close = smooth(0.8, 0.98, eased);
    // Open stands behind the letter; closed lies on the pocket.
    mail.flap.rotation.x = -(Math.PI * 1.06) * opening * (1 - close);
    mail.flap.position.z = -0.1 + close * 0.31;
    mail.letter.position.set(0, 0.78 * opening * (1 - smooth(0.62, 0.82, eased)) - 0.03, -0.03);
    mail.group.scale.setScalar(0.86 + 0.14 * opening);
    world.rotation.set(0.1 + turnX - close * 0.1, -0.3 + turnY + close * 0.3 + Math.sin(time * 0.4) * 0.03, 0.05 - close * 0.05);
    // To the inbox: beside it on wide screens, below it on narrow ones.
    const fly = smooth(0, 1, state.fly);
    const wide = camera.aspect > 1.6;
    world.position.x = wide ? fly * 4.9 : 0;
    world.position.y = -0.3 + Math.sin(time * 0.8) * 0.05 + close * 0.2 + (wide ? Math.sin(fly * Math.PI) * 0.9 : fly * -3.4);
    world.rotation.z -= Math.sin(fly * Math.PI) * 0.35;
    world.scale.setScalar(1 - fly * 0.66);
    world.visible = state.fly < 1;
    renderer.render(scene, camera);
  };

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Fits the widest piece whatever the shape of the window.
    camera.position.z = camera.aspect > 1.6 ? 11.4 : Math.max(9.6, 11.4 / camera.aspect);
    camera.updateProjectionMatrix();
    if (still) draw(0);
  };
  const size = new ResizeObserver(resize);
  size.observe(canvas);
  const seen = new IntersectionObserver(([e]) => {
    visible = e!.isIntersecting;
    if (!still) renderer.setAnimationLoop(visible ? draw : null);
  });
  seen.observe(canvas);
  addEventListener("pointermove", (e) => {
    pointer.x = (e.clientX / innerWidth) * 2 - 1;
    pointer.y = (e.clientY / innerHeight) * 2 - 1;
  }, { signal: page, passive: true });
  page.addEventListener("abort", () => {
    renderer.setAnimationLoop(null);
    size.disconnect();
    seen.disconnect();
    light.dispose();
    renderer.dispose();
  });
  resize();
}
