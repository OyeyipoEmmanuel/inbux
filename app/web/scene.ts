/** The 3D envelope on the home page. Its letter slides in, it closes, and it flies to the other person. */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const BLUE = 0x2447ff;
const W = 3.4;
const H = 2.25;

/** The face of a letter, drawn once. */
function picture(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  draw(canvas.getContext("2d")!);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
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
  const write = (label: string, amount: string) => {
    const page = (letter.material as THREE.MeshPhysicalMaterial[])[4]!;
    page.map?.dispose();
    page.map = picture(1160, 800, (c) => {
      c.fillStyle = "#fff";
      c.fillRect(0, 0, 1160, 800);
      c.fillStyle = "#4c5472";
      c.font = "600 62px Onest, sans-serif";
      c.fillText(label, 90, 130, 980);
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
  /** 0 is an open envelope, 1 is a closed one with the letter inside. */
  progress: number;
  /** 0 is in the middle, 1 is gone to the right, -1 is still to come from the left. */
  fly: number;
  /** When the envelope first appeared. */
  born: number;
  label: string;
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
  world.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
  });
  scene.add(world);

  const pointer = { x: 0, y: 0 };
  let [turnX, turnY, last] = [0, 0, 0];
  let written = "";
  /** From the middle to the side of the window. */
  let edge = 0;

  const draw = (now: number) => {
    const time = still ? 0 : now / 1000;
    const appear = still ? 9 : (now - state.born) / 1000;
    if (written !== state.label + state.amount) {
      written = state.label + state.amount;
      mail.write(state.label, state.amount);
    }
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const follow = still ? 1 : 1 - Math.exp(-dt * 7);
    turnX += (pointer.y * 0.14 - turnX) * follow;
    turnY += (pointer.x * 0.24 - turnY) * follow;

    const opening = 1 - Math.pow(1 - Math.min(Math.max((appear - 0.15) / 1, 0), 1), 3);
    const close = smooth(0.5, 1, state.progress);
    // Open stands behind the letter; closed lies on the pocket.
    mail.flap.rotation.x = -(Math.PI * 1.06) * opening * (1 - close);
    mail.flap.position.z = -0.1 + close * 0.31;
    mail.letter.position.set(0, 0.78 * opening * (1 - smooth(0, 0.55, state.progress)) - 0.03, -0.03);
    mail.group.scale.setScalar(0.86 + 0.14 * opening);
    world.rotation.set(0.06 + turnX, -0.2 + turnY + close * 0.2 + Math.sin(time * 0.4) * 0.03, 0.03 - close * 0.03 - state.fly * 0.3);
    world.position.set(state.fly * (edge + 2.6), -0.82 + close * 0.7 + Math.sin(time * 0.8) * 0.05, 0);
    renderer.render(scene, camera);
  };

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Fits the open envelope whatever the shape of the window.
    camera.position.z = Math.max(6.5, 7.6 / camera.aspect);
    edge = Math.tan((camera.fov / 2) * (Math.PI / 180)) * camera.position.z * camera.aspect;
    camera.updateProjectionMatrix();
    if (still) draw(0);
  };
  const size = new ResizeObserver(resize);
  size.observe(canvas);
  const seen = new IntersectionObserver(([e]) => {
    if (!still) renderer.setAnimationLoop(e!.isIntersecting ? draw : null);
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
