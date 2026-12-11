// 도서관의 비밀 — 3D 도서관 탐험 게임
// 게임 내용(대사, 문제, 정답)은 모두 game.json 에 있습니다. 이 파일은 "엔진" 역할만 합니다.
import * as THREE from 'three';

const $ = (id) => document.getElementById(id);
const IS_TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (IS_TOUCH) document.body.classList.add('touch');

// ───────────────────────── 데이터 불러오기 ─────────────────────────
// game.json 은 정답이 바로 보이지 않게 변환(enc)되어 있어요. 원본은 관리자용 game.source.json + encode.html 로 관리합니다.
function decodeData(json) {
  if (!json || !json.enc) return json; // 변환 안 된 일반 JSON도 그대로 읽을 수 있어요
  const k = new TextEncoder().encode('BSSM-글가람-library-2026'), bin = atob(json.enc), b = new Uint8Array(bin.length);
  for (let i = 0; i < b.length; i++) b[i] = bin.charCodeAt(i) ^ k[i % k.length] ^ ((i * 31 + 7) & 255);
  return JSON.parse(new TextDecoder().decode(b));
}
let DATA;
try {
  const res = await fetch('game.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(res.status);
  DATA = decodeData(await res.json());
} catch (e) {
  $('startBtn').textContent = '불러오기 실패';
  const err = $('loadError');
  err.hidden = false;
  err.textContent = location.protocol === 'file:'
    ? '파일을 직접 열면 데이터를 읽을 수 없어요. GitHub Pages 주소로 열거나, 폴더에서 "python -m http.server" 로 실행해 주세요.'
    : 'game.json 을 읽지 못했어요. JSON 문법(쉼표, 따옴표)을 확인해 주세요.';
  throw e;
}

const fmt = (s, vars = {}) => String(s).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? `{${k}}`));
document.title = DATA.meta.title;

// 캔버스 글씨에 쓸 웹폰트를 기다립니다(최대 2.5초).
await Promise.race([
  Promise.all([document.fonts.load('40px Jua'), document.fonts.load('40px "Gowun Dodum"')]).catch(() => {}),
  new Promise((r) => setTimeout(r, 2500)),
]);
const FONT_HEAD = "'Jua', 'Gowun Dodum', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans CJK KR', sans-serif";
const FONT_BODY = "'Gowun Dodum', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans CJK KR', sans-serif";

// ───────────────────────── 게임 상태 ─────────────────────────
const MISSION_IDS = DATA.missions.map((m) => m.id);
const TOTAL_KEYS = MISSION_IDS.length;
const state = {
  started: false,
  keys: new Set(),
  carried: 0,        // 주운 책 수
  placed: false,     // 북카트에 꽂았는지
  callnoStarted: false,
  rulesDone: new Set(),
  doorOpen: false,
  readMessages: false,
  pickedBook: null,
  mistakes: 0,
  startTime: 0,
  endTime: 0,
  finished: false,
  sitting: null,
};
const done = (id) => state.keys.has(id);

// ───────────────────────── 렌더러 / 씬 ─────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#e4e3df');
scene.fog = new THREE.Fog('#e4e3df', 30, 62);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 80);
const player = { x: -8.55, z: 28.6, yaw: 0, pitch: -0.05, r: 0.35, bob: 0, y: 0 };

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

scene.add(new THREE.HemisphereLight('#ffffff', '#7d7266', 1.2));
const sun = new THREE.DirectionalLight('#ffffff', 1.3);
sun.position.set(10, 18, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 34, bottom: -34, near: 1, far: 70 });
sun.shadow.bias = -0.0005;
scene.add(sun);

// ───────────────────────── 도우미 ─────────────────────────
const matCache = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...opts }));
  return matCache.get(key);
}
const colliders = []; // {minX,maxX,minZ,maxZ,id}
function box(w, h, d, x, y, z, material, { collide = false, shadow = true, id } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), typeof material === 'string' ? mat(material) : material);
  m.position.set(x, y, z);
  m.castShadow = shadow; m.receiveShadow = true;
  scene.add(m);
  if (collide) colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, id });
  return m;
}
function addCollider(x, z, w, d, id) { const c = { minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, id }; colliders.push(c); return c; }

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const ch of Array.from(para)) {
      if (ctx.measureText(line + ch).width > maxW && line) { out.push(line); line = ch.trimStart(); } else line += ch;
    }
    out.push(line);
  }
  return out;
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function labelSprite(text, { bg = 'rgba(44,42,38,.85)', color = '#fff', size = 44, height = 0.32 } = {}) {
  const tmp = document.createElement('canvas').getContext('2d');
  tmp.font = `${size}px ${FONT_HEAD}`;
  const w = Math.ceil(tmp.measureText(text).width) + size * 1.1, h = Math.ceil(size * 1.6);
  const tex = canvasTex(w, h, (ctx) => {
    ctx.fillStyle = bg; roundRect(ctx, 0, 0, w, h, h / 2); ctx.fill();
    ctx.font = `${size}px ${FONT_HEAD}`; ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  s.scale.set(height * (w / h), height, 1);
  return s;
}
function markerSprite() {
  const tex = canvasTex(128, 128, (ctx) => {
    ctx.fillStyle = '#f2b631'; ctx.beginPath(); ctx.arc(64, 64, 54, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 8; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.fillStyle = '#2c2a26'; ctx.font = `86px ${FONT_HEAD}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('!', 64, 70);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  s.scale.set(0.42, 0.42, 1);
  return s;
}
function plane(w, h, tex, x, y, z, rotY = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
  m.position.set(x, y, z); m.rotation.y = rotY; m.receiveShadow = true; scene.add(m);
  return m;
}

// ───────────────────────── 도서관 짓기 ─────────────────────────
// 학생이 그려 준 평면도(디지털 버전)를 그대로 옮겼어요. 평면도 1px ≈ 3.5cm.
// 좌표: x(왼쪽→오른쪽), z(평면도 위쪽→아래쪽). 아래쪽 복도 자동문으로 들어와요.
const S = 0.028; // 평면도 1px = 2.8cm (전체 간격을 80%로 줄임)
const SXF = 0.78; // 가로 간격만 더 줄임: 서가 사이 통로가 좁아지고 책상·소파가 가까워져요
const PX = (px) => (px - 384) * S * SXF;
const XC = (x) => (x * S * SXF) / 0.035; // 예전 좌표(x)를 새 배치로
// 서가 위쪽(안쪽) 공간은 너무 넓어서 75%로 줄였어요
// 서가 앞 ~ 아래쪽 책상 사이 빈 공간(평면도 835~975)도 절반으로 줄였어요
const PBAND = (py) => (py <= 835 ? py : py < 975 ? 835 + (py - 835) * 0.5 : py - 70);
// 서가 길이를 줄임: 서가 위쪽 끝(평면도 447)을 511로 내리고, 그 뒤(위쪽) 공간은 그만큼 앞으로 당김
const SHELF_TOP = 511;
const PZ = (py) => (py >= SHELF_TOP ? (PBAND(py) - 704) * S : py >= 447 ? (SHELF_TOP - 704) * S : (SHELF_TOP - 704) * S - (447 - py) * S * 0.75);
const ZC = (z) => (z >= -9 ? PZ(z / 0.035 + 704) : PZ(447 - ((447 - 704) * 0.035 - z) / (0.035 * 0.75))); // 예전 좌표(z)를 새 배치로 바꿔 줌
player.z = ZC(28.6); player.x = XC(-8.55);
const ROOM = { minX: PX(15), maxX: PX(753), minZ: PZ(12), maxZ: PZ(1395), h: 4.4 };   // x ±12.9, z ±24.2
const HALL = { minX: ROOM.minX, maxX: ROOM.maxX, minZ: ROOM.maxZ, maxZ: ROOM.maxZ + 5.6, h: 3.2 };
const SECRET = { minX: ROOM.minX, maxX: PX(348), minZ: ROOM.minZ, maxZ: PZ(200) };
const PLATFORM = { minX: ROOM.minX, maxX: ROOM.maxX, minZ: PZ(430), maxZ: PZ(775), h: 0.14 };
const ENTRY = { x0: PX(72), x1: PX(207) };                 // 자동문(출입문)
const RDOOR = { z0: PZ(237), z1: PZ(313) };                 // 오른쪽 벽 자동문
const TDOOR = { x0: PX(562), x1: PX(690) };                // 선생님 전용 문(유리문, 닫혀 있음)
const WALL = '#d8d29e', WALL_HALL = '#ecebe4', BIRCH = '#e3c9a0', BIRCH_DARK = '#c9a877', PARTITION = '#cfc9a8';
const floorH = (x, z) => (x > PLATFORM.minX && x < PLATFORM.maxX && z > PLATFORM.minZ && z < PLATFORM.maxZ ? PLATFORM.h : 0);
const wallC = (x, z, w, d) => addCollider(x, z, w, d, 'wall');
const rectBox = (px0, py0, px1, py1) => ({ x: (PX(px0) + PX(px1)) / 2, z: (PZ(py0) + PZ(py1)) / 2, w: PX(px1) - PX(px0), d: PZ(py1) - PZ(py0) });
const RW = ROOM.maxX - ROOM.minX, RD = ROOM.maxZ - ROOM.minZ, RCZ = (ROOM.minZ + ROOM.maxZ) / 2;

// 바닥: 길쭉한 주황빛 원목 마루
const floorTex = canvasTex(512, 512, (ctx, w, h) => {
  ctx.fillStyle = '#4a2a14'; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 16; i++) {
    const off = (i * 157) % 512;
    for (let j = -1; j < 2; j++) {
      ctx.fillStyle = `hsl(${22 + Math.random() * 8}, ${40 + Math.random() * 12}%, ${26 + Math.random() * 12}%)`;
      ctx.fillRect(off + j * 512, i * 32, 510, 31);
    }
    ctx.fillStyle = 'rgba(210,160,110,.16)';
    for (let k = 0; k < 6; k++) ctx.fillRect(Math.random() * w, i * 32 + 8 + Math.random() * 16, 60 + Math.random() * 120, 1.5);
  }
});
floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(5, 12);
const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.45, metalness: 0.05 });
const floor = new THREE.Mesh(new THREE.PlaneGeometry(RW + 14, RD + 12), floorMat);
floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, RCZ + 3); floor.receiveShadow = true; scene.add(floor);

// 한 단 높은 서가 구역 + 금속 테두리
{
  const w = RW, d = PLATFORM.maxZ - PLATFORM.minZ, cz = (PLATFORM.minZ + PLATFORM.maxZ) / 2;
  box(w, PLATFORM.h, d, 0, PLATFORM.h / 2, cz, floorMat, { shadow: false });
  for (const z of [PLATFORM.minZ + 0.02, PLATFORM.maxZ - 0.02]) box(w, 0.03, 0.06, 0, PLATFORM.h + 0.005, z, '#b8bcc0', { shadow: false });
}

// 바깥 벽
const wallMat = mat(WALL), hallWallMat = mat(WALL_HALL);
box(0.4, ROOM.h - 3.0, RD + 0.4, ROOM.minX - 0.2, 3.0 + (ROOM.h - 3.0) / 2, RCZ, hallWallMat, { shadow: false }); wallC(ROOM.minX - 0.2, RCZ, 0.4, RD + 0.4);
box(0.4, ROOM.h - 3.0, RD + 0.4, ROOM.maxX + 0.2, 3.0 + (ROOM.h - 3.0) / 2, RCZ, hallWallMat, { shadow: false }); wallC(ROOM.maxX + 0.2, (ROOM.minZ - 0.2 + RDOOR.z0) / 2, 0.4, RDOOR.z0 - ROOM.minZ + 0.2); wallC(ROOM.maxX + 0.2, (RDOOR.z1 + ROOM.maxZ + 0.2) / 2, 0.4, ROOM.maxZ + 0.2 - RDOOR.z1);
box(RW + 0.8, ROOM.h, 0.4, 0, ROOM.h / 2, ROOM.minZ - 0.2, wallMat, { shadow: false }); wallC(0, ROOM.minZ - 0.2, RW + 0.8, 0.4);
for (const x of [ROOM.minX - 0.2, ROOM.maxX + 0.2]) box(0.12, 0.12, RD, x, 0.06, RCZ, '#b4b8bd', { shadow: false });

// 가벽들 (평면도의 검은 부분)
function partition(px0, py0, px1, py1, h = ROOM.h) {
  const r = rectBox(px0, py0, px1, py1);
  box(r.w, h, r.d, r.x, h / 2, r.z, PARTITION, { shadow: false }); wallC(r.x, r.z, r.w, r.d);
}
partition(545, 12, 753, 222);      // 오른쪽 위 큰 가벽 구역
partition(452, 350, 712, 372);     // 가로 가벽: 오른쪽 벽 바로 앞은 뚫어서 지나갈 수 있게
partition(376, 350, 398, 812, 2.6); // 세로 가벽: 가로 가벽 높이까지 // 300·200 서가 사이 세로 가벽

// 복도 (시작 지점)
const HZ = (HALL.minZ + HALL.maxZ) / 2, HD = HALL.maxZ - HALL.minZ;
box(RW + 13, HALL.h, 0.4, 0, HALL.h / 2, HALL.maxZ + 0.2, hallWallMat, { shadow: false }); wallC(0, HALL.maxZ + 0.2, RW + 13, 0.4);
// (복도는 양옆 유리벽 바깥 복도와 이어져요)
const hallCeil = new THREE.Mesh(new THREE.PlaneGeometry(RW + 12.6, HD + 0.4), new THREE.MeshStandardMaterial({ color: '#f4f2ec', emissive: '#e8e5dc', emissiveIntensity: 0.7 }));
hallCeil.rotation.x = Math.PI / 2; hallCeil.position.set(0, HALL.h, HZ); scene.add(hallCeil);
box(RW + 0.4, ROOM.h - HALL.h, 0.3, 0, HALL.h + (ROOM.h - HALL.h) / 2, ROOM.maxZ, hallWallMat, { shadow: false });
const panelLamp = new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fffaf0', emissiveIntensity: 1.3 });
for (const x of [-8, -1, 6]) box(2.2, 0.04, 0.5, x, HALL.h - 0.02, HZ, panelLamp, { shadow: false });
for (let x = -11; x <= 11; x += 1.3) box(0.05, 1.0, 0.05, x, 0.5, HALL.maxZ - 0.5, '#c8ccd0', { shadow: false });
for (const y of [0.5, 0.75, 1.0]) box(22.2, 0.04, 0.05, 0, y, HALL.maxZ - 0.5, '#c8ccd0', { shadow: false });
wallC(0, HALL.maxZ - 0.5, 22.4, 0.2);

// 아래쪽 유리벽: 자동문(열림) / 게시판 / 선생님 전용 유리문(닫힘)
const GZ = ROOM.maxZ;
const glassMat = new THREE.MeshStandardMaterial({ color: '#d9eef2', transparent: true, opacity: 0.22, roughness: 0.1, metalness: 0.1, depthWrite: false });
const frostMat = new THREE.MeshStandardMaterial({ color: '#f5f7f6', transparent: true, opacity: 0.75, roughness: 0.8, depthWrite: false });
function glassSpan(x0, x1) {
  const w = x1 - x0, cx = (x0 + x1) / 2;
  box(w, HALL.h, 0.06, cx, HALL.h / 2, GZ, glassMat, { shadow: false });
  box(w, 0.5, 0.07, cx, 1.15, GZ, frostMat, { shadow: false });
  for (let x = x0; x <= x1 + 0.01; x += Math.max(1.6, w / Math.max(1, Math.round(w / 1.8)))) box(0.07, HALL.h, 0.1, x, HALL.h / 2, GZ, '#b4b8bd', { shadow: false });
  box(w, 0.07, 0.1, cx, 2.45, GZ, '#b4b8bd', { shadow: false });
  box(w, 0.12, 0.1, cx, 0.06, GZ, '#b4b8bd', { shadow: false });
  addCollider(cx, GZ, w, 0.3, 'wall');
}
glassSpan(ROOM.minX, ENTRY.x0); glassSpan(ENTRY.x1, ROOM.maxX);
box(ENTRY.x1 - ENTRY.x0, 0.07, 0.1, (ENTRY.x0 + ENTRY.x1) / 2, 2.45, GZ, '#b4b8bd', { shadow: false });
for (const x of [ENTRY.x0, ENTRY.x1]) box(0.09, HALL.h, 0.12, x, HALL.h / 2, GZ, '#b4b8bd', { shadow: false });
// 입구 표시
{
  const cx = (ENTRY.x0 + ENTRY.x1) / 2;
  const sign = labelSprite('▼ 도서관 입구 (자동문)', { height: 0.34, bg: 'rgba(47,125,91,.95)' }); sign.position.set(cx, 2.85, GZ + 0.2); scene.add(sign);
  const arrowTex = canvasTex(128, 128, (ctx) => { ctx.fillStyle = '#f2b631'; ctx.beginPath(); ctx.moveTo(64, 10); ctx.lineTo(118, 70); ctx.lineTo(84, 70); ctx.lineTo(84, 118); ctx.lineTo(44, 118); ctx.lineTo(44, 70); ctx.lineTo(10, 70); ctx.closePath(); ctx.fill(); });
  for (const z of [GZ + 2.6, GZ + 3.8]) {
    const a = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.8), new THREE.MeshStandardMaterial({ map: arrowTex, transparent: true }));
    a.rotation.x = -Math.PI / 2; a.position.set(cx, 0.02, z); scene.add(a);
  }
  // 선생님 전용 문 표시
  const t = labelSprite('사서 선생님 · 도서부 전용', { height: 0.24, bg: 'rgba(90,90,90,.85)' }); t.position.set((TDOOR.x0 + TDOOR.x1) / 2, 2.75, GZ + 0.2); scene.add(t);
  // 선생님 전용 문: 진한 프레임 유리문 두 짝 + 손잡이 + 출입 금지 표시
  const tcx = (TDOOR.x0 + TDOOR.x1) / 2, tw = 2.2;
  const tGlass = new THREE.MeshStandardMaterial({ color: '#b9d3da', transparent: true, opacity: 0.45, roughness: 0.1, depthWrite: false });
  for (const side of [-1, 1]) {
    const dx = tcx + side * tw / 4;
    box(tw / 2 - 0.08, 2.3, 0.05, dx, 1.15, GZ + 0.08, tGlass, { shadow: false });
    for (const ex of [-1, 1]) box(0.06, 2.3, 0.08, dx + ex * (tw / 4 - 0.03), 1.15, GZ + 0.08, '#b4b8bd', { shadow: false });
    box(tw / 2, 0.06, 0.08, dx, 2.3, GZ + 0.08, '#b4b8bd', { shadow: false });
    for (const dz of [0.15, 0.01]) box(0.035, 1.3, 0.035, tcx + side * 0.12, 1.15, GZ + dz, '#d6d9dc', { shadow: false });
  }
  // 작은 안내판 (차분한 초록·흰색)
  const plateTex = canvasTex(256, 112, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#2c2a26'; ctx.font = `25px ${FONT_HEAD}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('반대편 문으로', w / 2, 40, w - 28); ctx.fillText('출입하세요', w / 2, 76, w - 28);
  });
  for (const [dz, ry] of [[0.13, 0], [0.03, Math.PI]]) { const pl = plane(0.6, 0.26, plateTex, tcx + 0.55, 1.55, GZ + (ry ? -0.02 : dz), ry); pl.material.transparent = true; }
}

// 노출 천장: 흰 배관 + 사각 LED 프레임 조명
const ceil = new THREE.Mesh(new THREE.PlaneGeometry(RW + 1, RD + 0.6), new THREE.MeshStandardMaterial({ color: '#e9eaea', emissive: '#d9dad8', emissiveIntensity: 0.55, roughness: 1 }));
ceil.rotation.x = Math.PI / 2; ceil.position.set(0, ROOM.h, RCZ); scene.add(ceil);
const pipeMat = mat('#f3f3f1');
for (const [z, r, y] of [[-20, 0.16, 4.05], [-11, 0.12, 4.12], [-2, 0.18, 4.0], [7, 0.12, 4.12], [16, 0.16, 4.05]]) {
  const p = new THREE.Mesh(new THREE.CylinderGeometry(r, r, RW, 12), pipeMat); p.rotation.z = Math.PI / 2; p.position.set(0, y, z); scene.add(p);
}
for (const x of [-6, 6]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, RD, 10), pipeMat); p.rotation.x = Math.PI / 2; p.position.set(x, 4.2, RCZ); scene.add(p); }
const ledMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fffdf4', emissiveIntensity: 1.6 });
function ledFrame(x, z, s) {
  const y = 3.55, t = 0.06;
  box(s, t, t, x, y, z - s / 2, ledMat, { shadow: false }); box(s, t, t, x, y, z + s / 2, ledMat, { shadow: false });
  box(t, t, s, x - s / 2, y, z, ledMat, { shadow: false }); box(t, t, s, x + s / 2, y, z, ledMat, { shadow: false });
  for (const [dx, dz] of [[-1, -1], [1, 1]]) box(0.01, ROOM.h - y, 0.01, x + dx * s / 2, (ROOM.h + y) / 2, z + dz * s / 2, '#888', { shadow: false });
}
for (const [x, z, s] of [[-10, 12, 2.2], [-10, 17, 2.2], [-4, 9, 2.4], [1, 14, 2.6], [6, 9, 2.2], [9.8, 13, 2.2], [3, 20, 2.2], [-6, -13, 2.4], [1.5, -19, 2.2], [6, 4.5, 2.0], [-7, 5, 2.0]]) ledFrame(XC(x), ZC(z), s);
for (const z of [-7, -1]) box(RW - 1, 0.05, 0.08, 0, 3.6, z, ledMat, { shadow: false });

// 앞쪽 모서리 흰 기둥 (사진처럼 앞 유리벽과 옆 유리벽 사이)
for (const side of [-1, 1]) {
  const ox = side < 0 ? ROOM.minX - 0.2 : ROOM.maxX + 0.2, cx = ox - side * 0.35, w = 1.2, d = 0.8;
  box(w, ROOM.h, d, cx, ROOM.h / 2, ROOM.maxZ, '#f4f4f1', { shadow: false });
  box(w + 0.02, 0.12, d + 0.02, cx, 0.06, ROOM.maxZ, '#4a4d52', { shadow: false });
  addCollider(cx, ROOM.maxZ, w, d, 'wall');
}

// 양쪽 벽: 바닥부터 천장 아래까지 유리 (사진처럼 은색 얇은 프레임 + 반투명 띠)
{
  const GH = 3.0, silver = '#b4b8bd';
  for (const side of [-1, 1]) {
    const x = side < 0 ? ROOM.minX - 0.2 : ROOM.maxX + 0.2;
    if (side < 0) { const z0 = ROOM.minZ, z1 = SECRET.maxZ; box(0.3, ROOM.h, z1 - z0, x, ROOM.h / 2, (z0 + z1) / 2, '#f4f4f1', { shadow: false }); } // 비밀의 방 바깥쪽은 흰 벽 (밖에서 안 보이게)
    const segs = side < 0 ? [[SECRET.maxZ, ROOM.maxZ]] : [[ROOM.minZ, RDOOR.z0], [PLATFORM.minZ, ROOM.maxZ]]; // 오른쪽: 자동문 자리 + 흰 벽 구간 비움
    if (side > 0) { const z0 = RDOOR.z1, z1 = PLATFORM.minZ; box(0.3, ROOM.h, z1 - z0, x, ROOM.h / 2, (z0 + z1) / 2, '#f4f4f1', { shadow: false }); } // 흰 벽
    for (const [z0, z1] of segs) {
      const L = z1 - z0, cz = (z0 + z1) / 2;
      box(0.05, GH, L, x, GH / 2, cz, glassMat, { shadow: false });
      box(0.06, 0.55, L, x, 1.0, cz, frostMat, { shadow: false });
      const n = Math.max(1, Math.round(L / 1.8)); // 창 하나 폭 약 1.8m
      for (let i = 0; i <= n; i++) box(0.09, GH, 0.06, x, GH / 2, z0 + (L * i) / n, silver, { shadow: false });
      for (const y of [0.35, 2.2]) box(0.1, 0.06, L, x, y, cz, silver, { shadow: false });
    }
    box(0.1, 0.06, RD, x, GH, RCZ, silver, { shadow: false });
    // 유리 바깥: 복도 바닥·벽·천장
    const ox = x + side * 3.2;
    const zTop = ROOM.minZ - 1.4, zLen = HALL.maxZ - zTop, zMid = (zTop + HALL.maxZ) / 2;
    box(0.3, 3.2, zLen, x + side * 6.2, 1.6, zMid, hallWallMat, { shadow: false }); wallC(x + side * 6.2, zMid, 0.3, zLen);
    box(6.2, 3.2, 0.3, x + side * 3.1, 1.6, zTop, hallWallMat, { shadow: false }); wallC(x + side * 3.1, zTop, 6.2, 0.3);
    const oc = new THREE.Mesh(new THREE.PlaneGeometry(6, zLen), new THREE.MeshStandardMaterial({ color: '#f4f2ec', emissive: '#e8e5dc', emissiveIntensity: 0.7 }));
    oc.rotation.x = Math.PI / 2; oc.position.set(ox, 3.2, zMid); scene.add(oc);
    for (let z = ROOM.minZ + 4; z < ROOM.maxZ; z += 8) box(0.5, 0.04, 2.2, ox, 3.18, z, panelLamp, { shadow: false });
  }
}

// 흰 기둥 + 시계
const clockTex = canvasTex(128, 128, (ctx) => {
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(64, 64, 60, 0, 7); ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = '#333'; ctx.stroke();
  ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(64, 64); ctx.lineTo(64, 24); ctx.moveTo(64, 64); ctx.lineTo(92, 74); ctx.stroke();
});
for (const [r, clock] of [[rectBox(15, 889, 60, 945), false], [rectBox(15, 1323, 63, 1380), false]]) {
  const pw = 0.6, pd = r.d * 0.5, px = ROOM.minX + pw / 2; // 벽 기둥: 얇게
  box(pw, ROOM.h, pd, px, ROOM.h / 2, r.z, '#f6f6f3', { shadow: false }); addCollider(px, r.z, pw, pd);
  if (clock) { const c = plane(0.42, 0.42, clockTex, r.x + r.w / 2 + 0.01, 2.7, r.z, Math.PI / 2); c.material.transparent = true; }
}
{ const r = rectBox(153, 763, 210, 779), w = r.w * 0.5; box(w, ROOM.h, 0.5, r.x, ROOM.h / 2, r.z, '#f6f6f3', { shadow: false }); addCollider(r.x, r.z, w, 0.5); } // 서가 앞 기둥

// 서가 ─ 평면도 그대로. 양면 서가는 왼쪽 면/오른쪽 면 분류가 달라요. (800 | 700·600 서가는 오른쪽 면 위쪽 700, 아래쪽 600)
const SHELF_Z0 = PZ(447), SHELF_Z1 = PZ(763), SHELF_L = SHELF_Z1 - SHELF_Z0, SHELF_Z = (SHELF_Z0 + SHELF_Z1) / 2, SHELF_H = 2.0;
const shelfData = DATA.shelves;
const shelfInfo = (code) => DATA.shelves.find((s) => s.code === code) || { code, name: '', desc: '' };
const SHELF_UNITS = [
  { px: [15, 47], codes: ['900'], wall: 'left' },
  { px: [66, 121], codes: ['800', '800'] },
  { px: [153, 215], codes: ['800', ['700', '600']] },
  { px: [245, 303], codes: ['500', '400'] },
  { px: [345, 376], codes: ['300'], wall: 'right' },
  { px: [398, 435], codes: ['200'], wall: 'left' },
  { px: [469, 526], codes: ['100', '000'] },
  { px: [554, 611], codes: ['000', '000'] },
  { px: [639, 696], codes: ['000', '000'] },
  { px: [724, 753], codes: ['000'], wall: 'right' },
];
const bookPalette = ['#c0504d', '#4f81bd', '#9bbb59', '#f79646', '#8064a2', '#4bacc6', '#d4a017', '#2f7d5b', '#e07a8b', '#5a5a5a', '#f2efe6', '#3b6aa0', '#e8e4d8'];
const bookInstances = [];
const signTex = (s, small) => canvasTex(256, 330, (ctx, w, h) => {
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#d0d0d0'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, w - 4, h - 4);
  ctx.fillStyle = '#2c2a26'; ctx.textAlign = 'center'; ctx.font = `${small ? 60 : 68}px ${FONT_HEAD}`; ctx.fillText(s.name, w / 2, 96);
  ctx.fillStyle = '#2f7d5b'; ctx.fillRect(24, 128, w - 48, 82);
  ctx.fillStyle = '#ffffff'; ctx.font = `66px ${FONT_HEAD}`; ctx.fillText(s.code, w / 2, 192);
  ctx.fillStyle = '#7a7266'; ctx.font = `26px ${FONT_BODY}`; ctx.fillText(s.desc, w / 2, 262);
});
const rulerTex = canvasTex(32, 256, (ctx, w, h) => { ctx.fillStyle = '#fafafa'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#9a9a9a'; for (let y = 4; y < h; y += 12) ctx.fillRect(w - 12, y, 12, 2); });
const shelfSpots = [];
for (const u of SHELF_UNITS) {
  // 평면도에 그린 폭 그대로
  const double = u.codes.length === 2, D = double ? 0.7 : 0.4;
  let x = (PX(u.px[0]) + PX(u.px[1])) / 2;
  if (u.wall === 'left') x = PX(u.px[0]) + D / 2 + 0.05; if (u.wall === 'right') x = PX(u.px[1]) - D / 2 - 0.05;
  const y0 = PLATFORM.h, zF = SHELF_Z1, zB = SHELF_Z0;
  for (const ez of [zF, zB]) box(D, SHELF_H, 0.06, x, y0 + SHELF_H / 2, ez, BIRCH);
  const backX = double ? x : (u.wall === 'left' ? x - D / 2 + 0.02 : x + D / 2 - 0.02);
  box(0.04, SHELF_H, SHELF_L, backX, y0 + SHELF_H / 2, SHELF_Z, BIRCH, { shadow: false });
  box(D + 0.04, 0.05, SHELF_L + 0.06, x, y0 + SHELF_H + 0.025, SHELF_Z, BIRCH_DARK);
  for (let lv = 0; lv < 5; lv++) box(D - 0.04, 0.025, SHELF_L - 0.1, x, y0 + 0.08 + lv * 0.43, SHELF_Z, '#f6f6f4', { shadow: false });
  for (const dx of [-1, 1]) plane(0.06, SHELF_H - 0.1, rulerTex, x + dx * (D / 2 - 0.05), y0 + SHELF_H / 2, zF + 0.035);
  // 끝판(아래쪽) 표지판
  const faceCodes = u.codes.map((c) => (Array.isArray(c) ? c[c.length - 1] : c));
  const sw = double ? D / 2 - 0.04 : D - 0.08;
  if (double) faceCodes.forEach((c, i) => plane(sw, sw * 1.29, signTex(shelfInfo(c), true), x + (i ? D / 4 : -D / 4), y0 + 1.5, zF + 0.04));
  else plane(sw, sw * 1.29, signTex(shelfInfo(faceCodes[0])), x, y0 + 1.5, zF + 0.04);
  // 700 표지는 서가 위쪽 끝(뒤 끝판)에도
  // 반대쪽 끝판(뒤)에도 번호판
  const backCodes = u.codes.map((c) => (Array.isArray(c) ? c[0] : c));
  if (double) backCodes.forEach((c, i) => plane(sw, sw * 1.29, signTex(shelfInfo(c), true), x + (i ? D / 4 : -D / 4), y0 + 1.5, zB - 0.04, Math.PI));
  else plane(sw, sw * 1.29, signTex(shelfInfo(backCodes[0])), x, y0 + 1.5, zB - 0.04, Math.PI);
  // 책 (양면 / 벽에 붙은 서가는 한 면)
  const sides = double ? [-1, 1] : [u.wall === 'left' ? 1 : -1];
  for (const side of sides) {
    for (let lv = 0; lv < 4; lv++) {
      let z = zB + 0.08;
      while (z < zF - 0.12) {
        const bw = 0.05 + Math.random() * 0.06, bh = 0.24 + Math.random() * 0.12;
        if (Math.random() > 0.18) bookInstances.push({ x: x + side * (double ? D / 4 : 0), y: y0 + 0.105 + lv * 0.43 + bh / 2, z: z + bw / 2, sx: double ? D / 2 - 0.08 : D - 0.1, sy: bh, sz: bw, c: bookPalette[(Math.random() * bookPalette.length) | 0] });
        z += bw + 0.008;
      }
    }
  }
  // 상호작용 영역
  if (double) {
    const hw = (D + 0.1) / 2;
    u.codes.forEach((c, i) => {
      const cx = x + (i ? hw / 2 : -hw / 2);
      if (Array.isArray(c)) {
        const half = SHELF_L / 2;
        c.forEach((cc, j) => { const cz = SHELF_Z0 + half / 2 + j * half; shelfSpots.push({ x: cx, z: cz, ...shelfInfo(cc), collider: addCollider(cx, cz, hw, half, 'shelf') }); });
      } else shelfSpots.push({ x: cx, z: SHELF_Z, ...shelfInfo(c), collider: addCollider(cx, SHELF_Z, hw, SHELF_L + 0.1, 'shelf') });
    });
  } else shelfSpots.push({ x, z: SHELF_Z, ...shelfInfo(u.codes[0]), collider: addCollider(x, SHELF_Z, D + 0.1, SHELF_L + 0.1, 'shelf') });
}
{
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.75 }), bookInstances.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  bookInstances.forEach((b, i) => { m4.compose(new THREE.Vector3(b.x, b.y, b.z), q, new THREE.Vector3(b.sx, b.sy, b.sz)); im.setMatrixAt(i, m4); im.setColorAt(i, col.set(b.c)); });
  im.castShadow = true; im.receiveShadow = true; scene.add(im);
}
// 빈백
function beanbag(x, z) {
  // 빈백: 조금 작게, 그리고 지나다닐 수 있게 충돌(막힘) 없음
  const b = new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 14), mat('#8e9e9a'));
  b.scale.set(1, 0.6, 1.05); b.position.set(x, floorH(x, z) + 0.24, z); b.castShadow = true; scene.add(b);
}
beanbag(PX(425), PZ(795)); beanbag(PX(729), PZ(798));

// 곡선 책장(특화 책장) ─ 평면도처럼 C자, 오목한 쪽이 오른쪽
const spineTex = canvasTex(512, 128, (ctx, w, h) => {
  ctx.fillStyle = BIRCH; ctx.fillRect(0, 0, w, h);
  for (const [y0, y1] of [[10, 58], [70, 118]]) {
    let x = 4;
    while (x < w - 4) { const bw = 6 + Math.random() * 8; ctx.fillStyle = Math.random() < 0.55 ? '#f1ece2' : bookPalette[(Math.random() * 10) | 0]; ctx.fillRect(x, y0 + Math.random() * 8, bw, y1 - y0); x += bw + 1; }
    ctx.fillStyle = '#f6f6f4'; ctx.fillRect(0, y1, w, 4);
  }
});
spineTex.wrapS = THREE.RepeatWrapping; spineTex.repeat.set(3, 1);
function curvedShelf(cx, cz, r, h = 1.2, arc = Math.PI * 1.1, t = 1.0, mid = -Math.PI / 2) {
  // 원의 중심 (cx, cz), 바깥 반지름 r, 두께 t. mid = 볼록한 쪽 방향(θ: x = r·sinθ, z = r·cosθ → -π/2 는 -x, +π/2 는 +x)
  const g = new THREE.Group(); g.position.set(cx, 0, cz); scene.add(g);
  const start = mid - arc / 2;
  const outer = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 32, 1, true, start, arc), new THREE.MeshStandardMaterial({ map: spineTex, roughness: 0.8, side: THREE.DoubleSide }));
  outer.position.y = h / 2; outer.castShadow = true; g.add(outer);
  const inner = new THREE.Mesh(new THREE.CylinderGeometry(r - t, r - t, h, 32, 1, true, start, arc), new THREE.MeshStandardMaterial({ map: spineTex, roughness: 0.8, side: THREE.DoubleSide }));
  inner.position.y = h / 2; g.add(inner);
  // 윗판: 링의 각도 φ 는 원통 각도 θ 와 φ = θ - π/2 관계
  const top = new THREE.Mesh(new THREE.RingGeometry(r - t, r, 32, 1, start - Math.PI / 2, arc), mat(BIRCH, { side: THREE.DoubleSide }));
  top.rotation.x = -Math.PI / 2; top.position.y = h + 0.01; g.add(top);
  // 양쪽 끝 막음판 (끝이 뚫려 투명해 보이지 않게)
  for (const a of [start, start + arc]) {
    const mr = r - t / 2, cap = new THREE.Mesh(new THREE.BoxGeometry(t, h, 0.05), mat(BIRCH));
    cap.position.set(Math.sin(a) * mr, h / 2, Math.cos(a) * mr); cap.rotation.y = a + Math.PI / 2; cap.castShadow = true; g.add(cap);
  }
  // 충돌: 호를 따라 작은 상자 여러 개
  for (let k = 0; k <= 10; k++) {
    const a = start + (arc * k) / 10, mx = cx + Math.sin(a) * (r - t / 2), mz = cz + Math.cos(a) * (r - t / 2);
    addCollider(mx, mz, t * 0.85, t * 0.85);
  }
  return { x: cx, z: cz, r, h, topX: cx + Math.sin(mid) * (r - t / 2), topZ: cz + Math.cos(mid) * (r - t / 2) };
}
// 거꾸로 된 S자(Ƨ) 책장 2개: 위쪽 반원은 오른쪽으로 볼록, 아래쪽 반원은 왼쪽으로 볼록, 가운데에서 이어짐
function sShelf(x, top, rm = 0.8, t = 0.5) {
  const upper = curvedShelf(x, top + rm, rm + t / 2, 1.2, Math.PI, t, Math.PI / 2);
  const lower = curvedShelf(x, top + 3 * rm, rm + t / 2, 1.2, Math.PI, t, -Math.PI / 2);
  return { upper, lower };
}
const sLeft = sShelf(-1.3, 8.0), sRight = sShelf(2.0, 7.3);
const curvedA = sLeft.lower, curvedB = sRight.upper;

// 책상 + 의자 + 스탠드
const lampShade = new THREE.MeshStandardMaterial({ color: '#fbf8f0', emissive: '#fff1cf', emissiveIntensity: 0.55 });
// 앉을 수 있는 자리 목록: { x, z, h(앉는 높이), yaw(앉았을 때 보는 방향), label }
const seats = [];
const addSeat = (x, z, h, yaw, label, opts = {}) => seats.push({ x, z, h, yaw, label, ...opts });
function longTable(cx, cz, len, alongX, perSide, chairSides = [-1, 1]) {
  const w = 1.25, W = alongX ? len : w, Dp = alongX ? w : len;
  box(W, 0.05, Dp, cx, 0.76, cz, '#ecdcc0');
  box(alongX ? W : 0.12, 0.052, alongX ? 0.12 : Dp, cx, 0.76, cz, '#1e1e1e', { shadow: false }); // 가운데 검은 띠: 책상 높이 그대로 붙어 있음(평면도의 검은 선)
  for (const a of [-1, 1]) for (const b of [-1, 1]) box(0.05, 0.74, 0.05, cx + a * (W / 2 - 0.1), 0.37, cz + b * (Dp / 2 - 0.1), '#222', { shadow: false });
  addCollider(cx, cz, W, Dp);
  for (let k = 0; k < perSide; k++) {
    const t = -len / 2 + (len * (k + 0.5)) / perSide; // 평면도처럼 한쪽에 perSide개씩
    for (const side of chairSides) {
      const px = alongX ? cx + t : cx + side * 0.9, pz = alongX ? cz + side * 0.9 : cz + t;
      box(0.45, 0.05, 0.45, px, 0.46, pz, '#f4f4f2');
      if (alongX) box(0.45, 0.45, 0.06, px, 0.7, pz + side * 0.22, '#f4f4f2'); else box(0.06, 0.45, 0.45, px + side * 0.22, 0.7, pz, '#f4f4f2');
      box(0.05, 0.44, 0.05, px, 0.22, pz, '#bbb', { shadow: false });
      addSeat(px, pz, 0.48, alongX ? (side > 0 ? 0 : Math.PI) : (side > 0 ? Math.PI / 2 : -Math.PI / 2), '의자');
    }
  }
  for (const t of [-len / 2 + 0.8, len / 2 - 0.8]) {
    const lx = alongX ? cx + t : cx, lz = alongX ? cz : cz + t;
    const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.25, 16, 1, true), lampShade); sh.position.set(lx, 1.42, lz); scene.add(sh);
    box(0.02, 0.45, 0.02, lx, 1.1, lz, '#444', { shadow: false });
  }
}
for (const [py0, py1] of [[978, 1035], [1082, 1138], [1186, 1242]]) { const r = rectBox(15, py0, 115, py1); longTable(r.x + 0.15, r.z, r.w - 0.3, true, 2); }
for (const [py0, py1] of [[888, 1028], [1060, 1198]]) { const r = rectBox(640, py0, 697, py1); longTable(r.x, r.z, r.d, false, 3); }
// 필사 코너: 오른쪽 창가 아래 책상의 위쪽 끝 (펼친 필사 노트 + 펜 + 독서대에 펼친 책 + 작은 안내판)
const TRANSCRIBE = (() => { const r = rectBox(640, 1060, 697, 1198); return { x: r.x, z: r.z - r.d / 2 + 0.8 }; })();
{
  const { x, z } = TRANSCRIBE, top = 0.79;
  const note = canvasTex(256, 160, (ctx, w, h) => {
    ctx.fillStyle = '#fffdf6'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#d9d2c3'; ctx.fillRect(w / 2 - 2, 0, 4, h);
    ctx.strokeStyle = '#b9cbe0'; ctx.lineWidth = 2; for (let y = 22; y < h; y += 16) { ctx.beginPath(); ctx.moveTo(8, y); ctx.lineTo(w - 8, y); ctx.stroke(); }
    ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 2; for (let y = 22; y < 110; y += 16) { ctx.beginPath(); ctx.moveTo(14, y - 3); for (let xx = 14; xx < (y < 90 ? 112 : 70); xx += 6) ctx.lineTo(xx, y - 3 - ((xx / 6) % 2) * 4); ctx.stroke(); }
  });
  const nb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.012, 0.3), [mat('#f6f1e6'), mat('#f6f1e6'), new THREE.MeshStandardMaterial({ map: note, roughness: 0.9 }), mat('#f6f1e6'), mat('#f6f1e6'), mat('#f6f1e6')]);
  nb.position.set(x - 0.42, top + 0.006, z + 0.12); nb.rotation.y = Math.PI / 2 + 0.08; nb.receiveShadow = true; scene.add(nb);
  const pen = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.15, 8), mat('#2c4a8a')); pen.rotation.z = Math.PI / 2; pen.rotation.y = 0.5; pen.position.set(x - 0.3, top + 0.01, z + 0.36); scene.add(pen);
  // 독서대 + 펼친 책
  const stand = new THREE.Group(); stand.position.set(x - 0.2, top, z - 0.14); stand.rotation.y = -Math.PI / 2; scene.add(stand); // 필사하는 사람(왼쪽 의자) 쪽을 보게
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.02, 0.24), mat(BIRCH)); back.rotation.x = 1.05; back.position.set(0, 0.1, 0); stand.add(back);
  const lip = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.03), mat(BIRCH)); lip.position.set(0, 0.02, 0.06); stand.add(lip);
  const page = canvasTex(256, 180, (ctx, w, h) => { ctx.fillStyle = '#fffaf0'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#cfc6b4'; ctx.fillRect(w / 2 - 1, 0, 2, h); ctx.fillStyle = '#8a8478'; for (let y = 18; y < h - 10; y += 11) { ctx.fillRect(14, y, 98, 3); ctx.fillRect(w / 2 + 14, y, 98, 3); } });
  const book = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.012, 0.21), [mat('#7a3b3b'), mat('#7a3b3b'), new THREE.MeshStandardMaterial({ map: page }), mat('#7a3b3b'), mat('#7a3b3b'), mat('#7a3b3b')]);
  book.rotation.x = 1.05; book.position.set(0, 0.115, 0.012); stand.add(book);
  // 필사 책 3권: 작은 북엔드 사이에 세워 둠 (책등에 '필사')
  const rack = new THREE.Group(); rack.position.set(x + 0.3, top, z + 0.05); scene.add(rack);
  for (const dz of [-0.17, 0.17]) { const be = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.015), mat(BIRCH_DARK)); be.position.set(0, 0.09, dz); rack.add(be); }
  [['#3f6f9e', '필사 노트 ①'], ['#c2574a', '필사 노트 ②'], ['#4f8a5b', '필사 노트 ③']].forEach(([c, t], i) => {
    const spine = canvasTex(64, 256, (ctx, w, h) => { ctx.fillStyle = c; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#fff'; ctx.fillRect(6, 20, w - 12, 3); ctx.fillRect(6, h - 24, w - 12, 3);
      ctx.font = `bold 30px ${FONT_BODY}`; ctx.textAlign = 'center'; ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(Math.PI / 2); ctx.fillText(t, 0, 10); ctx.restore(); });
    const cm = mat(c), bk = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2 + i * 0.012, 0.045), [cm, new THREE.MeshStandardMaterial({ map: spine }), cm, cm, cm, cm]);
    bk.position.set(0, 0.1 + i * 0.006, -0.1 + i * 0.1); bk.castShadow = true; rack.add(bk); // 책등(-x 쪽 면)이 필사 자리 쪽을 봄
  });
  // 책상 위 삼각 표지판: '필사하는 곳' (양쪽에서 보이게)
  const signTex = canvasTex(384, 160, (ctx, w, h) => {
    ctx.fillStyle = '#fffdf7'; ctx.fillRect(0, 0, w, h); ctx.strokeStyle = '#2f7d5b'; ctx.lineWidth = 8; ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.fillStyle = '#2c2a26'; ctx.font = `bold 58px ${FONT_HEAD}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('✍ 필사하는 곳', w / 2, h / 2 + 4); });
  const tent = new THREE.Group(); tent.position.set(x, top + 0.005, z - 0.62); scene.add(tent);
  for (const sd of [-1, 1]) {
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.19), new THREE.MeshStandardMaterial({ map: signTex, side: THREE.FrontSide }));
    pl.position.set(sd * 0.045, 0.092, 0); pl.rotation.set(0, sd * Math.PI / 2, -sd * 0.0); pl.rotation.order = 'YXZ'; pl.rotation.x = -0.45; tent.add(pl);
    const bk = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.19), mat('#e8e2d4')); bk.position.copy(pl.position); bk.rotation.copy(pl.rotation); bk.rotation.y += Math.PI; tent.add(bk);
  }
}

// 위쪽 공간: 둥근 테이블 2개, 사물함, 청소도구함, 자동문(오른쪽 벽), 소파, 왼쪽 벽 수납장
function roundTable(x, z, r = 1.2) {
  const top = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.05, 28), mat('#e9dcc4')); top.position.set(x, 0.74, z); top.castShadow = true; scene.add(top);
  box(0.08, 0.72, 0.08, x, 0.36, z, '#333', { shadow: false });
  addCollider(x, z, r * 1.6, r * 1.6);
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + 0.4, cx = x + Math.cos(a) * (r + 0.35), cz = z + Math.sin(a) * (r + 0.35);
    const ch = new THREE.Group(); ch.position.set(cx, 0, cz); ch.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a)); scene.add(ch);
    addSeat(cx, cz, 0.48, Math.atan2(Math.cos(a), Math.sin(a)), '의자');
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.44), mat('#c99a63')); seat.position.y = 0.46; ch.add(seat);
    const bk = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.36, 0.04), mat('#c99a63')); bk.position.set(0, 0.72, -0.22); ch.add(bk);
    for (const [lx, lz] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.46, 0.03), mat('#3a3a3a')); l.position.set(lx, 0.23, lz); ch.add(l); }
  }
}
roundTable(PX(410), PZ(68), 0.75); roundTable(PX(452), PZ(250), 0.75); // 테이블 크기 줄임
// 사물함·청소도구함: 앞면을 그림으로 그려서 문·손잡이·번호가 보이게 (실제 크기)
function lockerFrontTex(cols, rows, kind) {
  return canvasTex(cols * 96, rows * 96, (ctx, w, h) => {
    const cw = w / cols, ch = h / rows;
    ctx.fillStyle = kind === 'clean' ? '#9aa0a6' : '#dcdedf'; ctx.fillRect(0, 0, w, h);
    let n = 1;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = c * cw + 3, y = r * ch + 3, dw = cw - 6, dh = ch - 6;
      ctx.fillStyle = kind === 'clean' ? '#b9bec3' : '#fbfbfa'; ctx.fillRect(x, y, dw, dh);
      ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 2; ctx.strokeRect(x, y, dw, dh);
      if (kind === 'clean') {
        ctx.fillStyle = 'rgba(0,0,0,.35)'; for (let k = 0; k < 4; k++) ctx.fillRect(x + dw * 0.25, y + 14 + k * 8, dw * 0.5, 3); // 통풍구
        ctx.fillStyle = '#5c6166'; ctx.fillRect(c ? x + 8 : x + dw - 14, y + dh * 0.45, 6, dh * 0.18);           // 세로 손잡이
      } else {
        // 양문형: 가운데 쪽에 세로 손잡이
        const hx = c % 2 === 0 ? x + dw - 16 : x + 8;
        ctx.fillStyle = '#8a9096'; ctx.fillRect(hx, y + dh * 0.4, 8, dh * 0.2);
      }
    }
    if (kind === 'clean') { ctx.fillStyle = '#ffffff'; ctx.fillRect(w / 2 - 70, 12, 140, 34); ctx.fillStyle = '#2c2a26'; ctx.font = `24px ${FONT_HEAD}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('청소도구함', w / 2, 30); }
  });
}
// x, z: 가운데 / w: 폭 / face: 앞면이 보는 방향(0=아래쪽 +z, π/2=오른쪽 +x, -π/2=왼쪽 -x)
function lockerUnit(x, z, w, face, { cols, rows, h = 1.8, d = 0.45, kind = 'locker', label }) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = face; scene.add(g);
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(kind === 'clean' ? '#8f959b' : '#f2f2f0')); body.position.y = h / 2; body.castShadow = true; g.add(body);
  const front = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.04, h - 0.12), new THREE.MeshStandardMaterial({ map: lockerFrontTex(cols, rows, kind), roughness: 0.5, metalness: 0.2 }));
  front.position.set(0, h / 2 + 0.04, d / 2 + 0.005); g.add(front);
  const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d - 0.04), mat('#55595d')); base.position.y = 0.04; g.add(base);
  const horiz = Math.abs(Math.sin(face)) < 0.5;
  addCollider(x, z, horiz ? w : d, horiz ? d : w);
  if (label) { const s = labelSprite(label, { height: 0.18 }); s.position.set(x, h + 0.22, z); scene.add(s); }
}
function cabinet(px0, py0, px1, py1, color, label, h = 1.9) {
  const r = rectBox(px0, py0, px1, py1);
  box(r.w, h, r.d, r.x, h / 2, r.z, color, { collide: true });
  if (label) { const s = labelSprite(label, { height: 0.22 }); s.position.set(r.x, h + 0.3, r.z); scene.add(s); }
  return r;
}
{ const r = rectBox(353, 160, 423, 192); lockerUnit(r.x, r.z - r.d / 2 + 0.22, 1.4, 0, { cols: 2, rows: 1, h: 1.2, d: 0.45, label: '사물함' }); }
{ const r = rectBox(545, 222, 632, 248); lockerUnit(r.x - r.w / 2 + 0.6, r.z - r.d / 2 + 0.24, 0.9, 0, { cols: 2, rows: 1, h: 1.8, kind: 'clean', label: '청소도구함' }); }
const recColorsShelf = ['#c0504d', '#4f81bd', '#2f7d5b'];
// 왼쪽 벽 책장: 언어·종교 책 + 추천도서 (한 면짜리, 오른쪽을 바라봄)
const RECSHELF = rectBox(15, 282, 60, 364);
{
  const D = 0.5, L = RECSHELF.d, x0 = ROOM.minX, cx = x0 + D / 2, cz = RECSHELF.z, H = 2.0;
  box(0.04, H, L, x0 + 0.02, H / 2, cz, BIRCH, { shadow: false });
  for (const ez of [cz - L / 2, cz + L / 2]) box(D, H, 0.05, cx, H / 2, ez, BIRCH);
  box(D + 0.03, 0.05, L + 0.05, cx, H + 0.025, cz, BIRCH_DARK);
  for (let lv = 0; lv < 5; lv++) box(D - 0.04, 0.025, L - 0.08, cx, 0.08 + lv * 0.43, cz, '#f6f6f4', { shadow: false });
  const list = [];
  for (let lv = 0; lv < 4; lv++) {
    let z = cz - L / 2 + 0.08;
    while (z < cz + L / 2 - 0.12) {
      const bw = 0.05 + Math.random() * 0.06, bh = 0.24 + Math.random() * 0.12;
      if (Math.random() > 0.15) list.push([x0 + 0.2, 0.105 + lv * 0.43 + bh / 2, z + bw / 2, bh, bw]);
      z += bw + 0.008;
    }
  }
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.75 }), list.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  list.forEach(([x, y, z, bh, bw], i) => { m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(0.24, bh, bw)); im.setMatrixAt(i, m4); im.setColorAt(i, col.set(bookPalette[(Math.random() * bookPalette.length) | 0])); });
  im.castShadow = true; scene.add(im);
  // 표지 보이게 꽂은 추천도서 3권
  for (let k = 0; k < 3; k++) box(0.03, 0.34, 0.26, x0 + D - 0.06, 1.58, cz - 0.6 + k * 0.6, recColorsShelf[k], { shadow: false });
  const sign = plane(1.3, 0.34, canvasTex(420, 110, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); ctx.strokeStyle = '#d0d0d0'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#2f7d5b'; ctx.font = `44px ${FONT_HEAD}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('추천도서', w / 2, 40);
    ctx.fillStyle = '#5b5b5b'; ctx.font = `28px ${FONT_HEAD}`; ctx.fillText('언어 · 종교', w / 2, 84);
  }), x0 + D + 0.01, H + 0.25, cz, Math.PI / 2);
  addCollider(cx, cz, D, L);
}
// 자동문: 가까이 가면 양쪽으로 스르륵 열려요 (입구 자동문 + 오른쪽 벽 자동문)
const autoDoors = [];
function autoDoor(axis, a0, a1, fixed, label) {
  const w = a1 - a0, mid = (a0 + a1) / 2, H = 2.45, silver = '#b4b8bd';
  const dMat = new THREE.MeshStandardMaterial({ color: '#cfe6ec', transparent: true, opacity: 0.35, roughness: 0.05, depthWrite: false });
  const panels = [-1, 1].map((sgn) => {
    const g = new THREE.Group(); scene.add(g);
    const pw = w / 2;
    const gl = new THREE.Mesh(new THREE.BoxGeometry(axis === 'x' ? pw - 0.04 : 0.04, H - 0.08, axis === 'x' ? 0.04 : pw - 0.04), dMat); gl.position.y = H / 2; g.add(gl);
    for (const e of [-1, 1]) { const f = new THREE.Mesh(new THREE.BoxGeometry(axis === 'x' ? 0.05 : 0.07, H, axis === 'x' ? 0.07 : 0.05), mat(silver)); f.position.set(axis === 'x' ? e * pw / 2 : 0, H / 2, axis === 'x' ? 0 : e * pw / 2); g.add(f); }
    for (const y of [0.04, H - 0.04]) { const f = new THREE.Mesh(new THREE.BoxGeometry(axis === 'x' ? pw : 0.07, 0.06, axis === 'x' ? 0.07 : pw), mat(silver)); f.position.y = y; g.add(f); }
    const closed = mid + sgn * pw / 2;
    return { g, sgn, closed, pw };
  });
  box(axis === 'x' ? w + 0.2 : 0.25, 0.25, axis === 'x' ? 0.25 : w + 0.2, axis === 'x' ? mid : fixed, H + 0.12, axis === 'x' ? fixed : mid, '#c9ccd0', { shadow: false }); // 센서 박스
  const c = axis === 'x' ? addCollider(mid, fixed, w, 0.3, 'wall') : addCollider(fixed, mid, 0.3, w, 'wall');
  const saved = { ...c };
  if (label) { const s = labelSprite(label, { height: 0.22, bg: 'rgba(47,125,91,.95)' }); s.position.set(axis === 'x' ? mid : fixed, H + 0.5, axis === 'x' ? fixed : mid); scene.add(s); }
  const d = { axis, mid, fixed, panels, c, saved, t: 0 };
  autoDoors.push(d); updateAutoDoor(d, 0);
  return d;
}
function updateAutoDoor(d, dt) {
  const px = d.axis === 'x' ? d.mid : d.fixed, pz = d.axis === 'x' ? d.fixed : d.mid;
  const near = Math.hypot(player.x - px, player.z - pz) < 2.8;
  const prev = d.t;
  d.t = Math.max(0, Math.min(1, d.t + (near ? 1 : -1) * dt * 2.2));
  if (d.t > 0.05 && prev <= 0.05 && near) sfx('talk');
  const e = d.t * d.t * (3 - 2 * d.t);
  for (const p of d.panels) {
    const a = p.closed + p.sgn * p.pw * 0.95 * e;
    if (d.axis === 'x') p.g.position.set(a, 0, d.fixed + p.sgn * 0.0 + 0.06); else p.g.position.set(d.fixed - 0.06, 0, a);
  }
  if (d.t > 0.6) { d.c.minX = d.c.maxX = d.c.minZ = d.c.maxZ = 1e6; } else Object.assign(d.c, d.saved);
}
autoDoor('x', ENTRY.x0, ENTRY.x1, ROOM.maxZ);
autoDoor('z', RDOOR.z0, RDOOR.z1, ROOM.maxX + 0.2, '자동문');
// 소파들
const BLUE = '#7f9cc6', SKY = '#bfe6f5', BEIGE = '#ece0bf';
{ const r = rectBox(325, 395, 375, 445); box(r.w, 0.42, r.d, r.x, 0.21, r.z, BLUE, { collide: true }); box(0.3, 0.8, r.d, r.x + r.w / 2 - 0.15, 0.4, r.z, BLUE); addSeat(r.x - 0.1, r.z, 0.42, Math.PI / 2, '소파'); } // 가벽 길이에 맞춘 소파
{ // 가운데 소파: 학생이 그려 준 위에서 본 모양 그대로 (하늘색 | 베이지 | 파랑(길게) | 베이지), 위쪽이 가벽 끝에 딱 붙음
  const k = 0.00404, ox = (PX(376) + PX(398)) / 2, oz = PZ(812);
  const X = (px) => ox + (px - 393) * k, Z = (py) => oz + (py - 38) * k;
  const seat = (px0, py0, px1, py1, c, h = 0.42) => { const w = X(px1) - X(px0), d = Z(py1) - Z(py0); box(w - 0.01, h, d, (X(px0) + X(px1)) / 2, h / 2, (Z(py0) + Z(py1)) / 2, c, { collide: true }); addSeat((X(px0) + X(px1)) / 2, (Z(py0) + Z(py1)) / 2, h, Math.PI, '소파'); };
  seat(22, 38, 222, 390, SKY); seat(222, 38, 405, 390, BEIGE); seat(405, 40, 570, 488, BLUE); seat(577, 40, 765, 390, BEIGE);
  const tx = (X(125) + X(345)) / 2, tz = (Z(440) + Z(560)) / 2;                        // 흰색 테이블
  box(X(345) - X(125), 0.04, Z(560) - Z(440), tx, 0.5, tz, '#fafafa', { collide: true });
  box(0.05, 0.5, 0.05, tx, 0.25, tz, '#ddd', { shadow: false });
}

{ const r = rectBox(15, 826, 70, 885), cx = ROOM.minX + 0.55; box(0.8, 0.42, 0.8, cx, 0.21, r.z, '#a9c6ef', { collide: true }); box(0.22, 0.75, 0.8, cx - 0.29, 0.38, r.z, '#a9c6ef'); addSeat(cx + 0.05, r.z, 0.42, -Math.PI / 2, '푹신한 의자'); } // 푹신한 의자(1인용)
// 정수기
{ // 실제 크기(폭 33·깊이 45·높이 115cm)의 냉온수 정수기, 앞면은 오른쪽(+x)
  const r = rectBox(62, 894, 97, 938), g = new THREE.Group(); g.position.set(r.x - 0.2, 0, r.z); g.rotation.y = Math.PI / 2; scene.add(g);
  const W = 0.33, D = 0.42, H = 1.15, white = mat('#f7f7f5'), gray = mat('#8e949a'), dark = mat('#2f3337');
  const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  add(new THREE.BoxGeometry(W, H, D), white, 0, H / 2, 0);                                   // 몸통
  add(new THREE.BoxGeometry(W + 0.01, 0.06, D + 0.01), gray, 0, 0.03, 0);                    // 아래 받침
  add(new THREE.BoxGeometry(W - 0.04, 0.2, 0.02), dark, 0, 0.92, D / 2 + 0.005);             // 조작부 패널
  const btn = (c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.6 });
  add(new THREE.CylinderGeometry(0.025, 0.025, 0.01, 16), btn('#e0453a'), -0.07, 0.95, D / 2 + 0.02).rotation.x = Math.PI / 2; // 온수(빨강)
  add(new THREE.CylinderGeometry(0.025, 0.025, 0.01, 16), btn('#3a8ee0'), 0.07, 0.95, D / 2 + 0.02).rotation.x = Math.PI / 2;  // 냉수(파랑)
  add(new THREE.BoxGeometry(W - 0.06, 0.22, 0.12), mat('#3b4045'), 0, 0.72, D / 2 + 0.06);    // 물 나오는 곳(오목한 공간)
  add(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 8), mat('#c9ccd0'), 0, 0.8, D / 2 + 0.08); // 꼭지
  add(new THREE.BoxGeometry(W - 0.04, 0.03, 0.16), mat('#6c7277'), 0, 0.61, D / 2 + 0.08);    // 물받이
  for (let i = 0; i < 5; i++) add(new THREE.BoxGeometry(W - 0.08, 0.004, 0.14), dark, 0, 0.627, D / 2 + 0.02 + i * 0.03); // 물받이 격자
  add(new THREE.CylinderGeometry(0.035, 0.03, 0.09, 14), new THREE.MeshStandardMaterial({ color: '#e8f4fb', transparent: true, opacity: 0.6 }), 0.17 + 0.05, 1.0, D / 2 - 0.05); // 옆 종이컵
  const lab = canvasTex(128, 40, (ctx, w, h) => { ctx.fillStyle = '#2f3337'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#fff'; ctx.font = `22px ${FONT_HEAD}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('정수기', w / 2, h / 2 + 1); });
  const lp = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.06), new THREE.MeshStandardMaterial({ map: lab })); lp.position.set(0, 1.04, D / 2 + 0.012); g.add(lp);
  addCollider(r.x - 0.2, r.z, D, W);
  const s = labelSprite('정수기', { height: 0.2 }); s.position.set(r.x - 0.2, H + 0.3, r.z); scene.add(s);
}

// 입구 근처 칠판 입간판 (사진처럼)
{
  const g = new THREE.Group(); g.position.set(XC(-4.6), 0, ZC(18.6)); g.rotation.y = 0.25;
  const tex = canvasTex(256, 340, (ctx, w, h) => {
    ctx.fillStyle = '#222'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f4f1e8'; ctx.textAlign = 'center'; ctx.font = `38px ${FONT_HEAD}`;
    ['어서 와요,', '신입생!', '', '도서관에서', '만나요 :)'].forEach((l, i) => ctx.fillText(l, w / 2, 80 + i * 50));
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.82), new THREE.MeshStandardMaterial({ map: tex }));
  face.position.set(0, 0.95, 0.12); face.rotation.x = -0.15; g.add(face);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.03), mat('#111')); frame.position.set(0, 0.93, 0.1); frame.rotation.x = -0.15; g.add(frame);
  const back = frame.clone(); back.position.z = -0.1; back.rotation.x = 0.15; g.add(back);
  for (const dx of [-0.33, 0.33]) for (const dz of [0.16, -0.16]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.0, 0.03), mat('#111')); l.position.set(dx, 0.45, dz); l.rotation.x = dz > 0 ? -0.15 : 0.15; g.add(l); }
  scene.add(g); addCollider(XC(-4.6), ZC(18.6), 0.8, 0.5);
}

// 대출대 옆 노란 기둥 (사진처럼: 기둥 아래 소화기, 기둥과 유리벽 사이에 흰 자갈 위 화병, 기둥 앞에 소원나무)
const DESK_PILLAR = { x: -1.05, z: ROOM.maxZ - 1.25, w: 0.9 };
{
  const { x, z, w } = DESK_PILLAR;
  box(w, ROOM.h, w, x, ROOM.h / 2, z, WALL, { collide: true });
  box(w + 0.02, 0.1, w + 0.02, x, 0.05, z, '#55585c', { shadow: false });
  // 소화기 (빨간 몸통 + 받침대)
  const fx = x - w / 2 - 0.16, fz = z + 0.22;
  box(0.24, 0.1, 0.2, fx, 0.05, fz, '#c62828');
  const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.42, 16), mat('#d32f2f')); ex.position.set(fx, 0.31, fz); ex.castShadow = true; scene.add(ex);
  const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.12), mat('#f2c94c')); lab.position.set(fx - 0.076, 0.32, fz); lab.rotation.y = -Math.PI / 2; scene.add(lab);
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.07, 10), mat('#333')); head.position.set(fx, 0.555, fz); scene.add(head);
  const hose = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(fx, 0.56, fz), new THREE.Vector3(fx + 0.06, 0.5, fz - 0.08), new THREE.Vector3(fx + 0.05, 0.3, fz - 0.09)]), 12, 0.012, 6), mat('#222')); scene.add(hose);
  // 흰 자갈 접시 위 줄무늬 화병 + 마른 가지
  const vx = x - 0.05, vz = z + w / 2 + 0.38;
  const tray = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 24), new THREE.MeshStandardMaterial({ color: '#dfe6ea', transparent: true, opacity: 0.6 })); tray.position.set(vx, 0.025, vz); scene.add(tray);
  for (let k = 0; k < 22; k++) { const a = k * 2.4, r = 0.05 + (k % 5) * 0.045; const st = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), mat('#f7f7f5')); st.scale.y = 0.6; st.position.set(vx + Math.cos(a) * r, 0.06, vz + Math.sin(a) * r); scene.add(st); }
  const vasePts = [[0.001, 0], [0.11, 0.02], [0.14, 0.18], [0.12, 0.38], [0.05, 0.55], [0.04, 0.62], [0.055, 0.66]].map(([r, y]) => new THREE.Vector2(r, y));
  const stripes = canvasTex(64, 256, (ctx, w, h) => { ctx.fillStyle = '#2a2420'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#8a6a4a'; for (let y = 0; y < h; y += 10) ctx.fillRect(0, y, w, 3); });
  const vase = new THREE.Mesh(new THREE.LatheGeometry(vasePts, 24), new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.8 })); vase.position.set(vx, 0.05, vz); vase.castShadow = true; scene.add(vase);
  for (const [a, l] of [[0.3, 0.9], [-0.5, 0.8], [1.2, 0.7], [-1.4, 0.85]]) { const br = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.01, l, 5), mat('#7a5a40')); br.position.set(vx + Math.sin(a) * l * 0.3, 0.7 + l * 0.45, vz + Math.cos(a) * l * 0.15); br.rotation.set(Math.cos(a) * 0.35, 0, -Math.sin(a) * 0.5); scene.add(br); }
  addCollider(vx, vz, 0.6, 0.6); addCollider(fx, fz, 0.26, 0.24);
}

// 쓰레기통: 입구로 들어오면 바로 왼쪽 (일반 쓰레기통 + 3단 분리수거함)
{
  const TX = ENTRY.x0 - 0.24, TZ = ROOM.maxZ - 0.24;     // 일반 쓰레기통: 기둥과 자동문 사이, 앞 유리벽에 붙여서
  const grey = mat('#c8cac7'), dark = mat('#9a9d9f'), bag = mat('#f4f4f2');
  // 일반 쓰레기통 (아래가 살짝 좁은 몸통 + 넓은 뚜껑 + 여닫이 덮개)
  const bodyG = new THREE.CylinderGeometry(0.25, 0.22, 0.62, 4, 1); bodyG.rotateY(Math.PI / 4);
  const body = new THREE.Mesh(bodyG, grey); body.scale.set(1, 1, 0.82); body.position.set(TX, 0.31, TZ); body.castShadow = true; scene.add(body);
  box(0.4, 0.015, 0.33, TX, 0.625, TZ, '#f4f4f2', { shadow: false }); // 봉투 끝
  box(0.4, 0.06, 0.34, TX, 0.66, TZ, '#c3c5c2');
  box(0.3, 0.16, 0.26, TX, 0.77, TZ, '#c3c5c2');
  const flap = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.012), dark); flap.position.set(TX, 0.77, TZ - 0.135); scene.add(flap);
  addCollider(TX, TZ, 0.42, 0.36);
  // 3단 분리수거함 (기둥 앞): 위에서부터 캔·유리병 / 플라스틱 / '종이컵X 일반쓰레기'
  const RX = ENTRY.x0 - 0.78, RZ = ROOM.maxZ - 0.62;
  const labels = [
    (ctx, w, h) => { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.fillStyle = '#fff'; ctx.font = `bold 14px ${FONT_BODY}`; ctx.textAlign = 'center';
      for (const [cx, t] of [[w * 0.3, '캔류'], [w * 0.7, '유리병']]) { ctx.strokeRect(cx - 34, 10, 68, 50); ctx.beginPath(); ctx.arc(cx - 6, 34, 9, 0, 7); ctx.moveTo(cx + 6, 22); ctx.lineTo(cx + 14, 50); ctx.stroke(); ctx.fillText(t, cx + 14, 74); } },
    (ctx, w, h) => { ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.fillStyle = '#fff'; ctx.font = `bold 14px ${FONT_BODY}`; ctx.textAlign = 'center';
      ctx.strokeRect(w / 2 - 40, 10, 80, 50); ctx.beginPath(); ctx.moveTo(w / 2 - 20, 50); ctx.lineTo(w / 2 + 10, 20); ctx.lineTo(w / 2 + 22, 30); ctx.lineTo(w / 2 - 8, 56); ctx.closePath(); ctx.stroke(); ctx.fillText('플라스틱', w / 2 + 20, 74); },
    (ctx, w, h) => { ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(-0.06); ctx.fillStyle = '#ffe14d'; ctx.fillRect(-70, -32, 140, 64); ctx.fillStyle = '#222'; ctx.font = `bold 20px ${FONT_BODY}`; ctx.textAlign = 'center'; ctx.fillText('종이컵X', 0, -6); ctx.fillText('일반쓰레기', 0, 20); ctx.restore(); },
  ];
  labels.forEach((draw, k) => {
    const y0 = 0.62 - k * 0.3;                         // 위 칸부터 아래로
    box(0.42, 0.27, 0.36, RX, y0 + 0.135, RZ, '#d5d7d4');
    box(0.43, 0.015, 0.37, RX, y0 + 0.24, RZ, '#f4f4f2', { shadow: false }); // 봉투 끝
    const tex = canvasTex(200, 84, (ctx, w, h) => { ctx.fillStyle = '#8e9193'; ctx.fillRect(0, 0, w, h); draw(ctx, w, h); });
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.13, 0.02), [dark, dark, dark, dark, dark, new THREE.MeshStandardMaterial({ map: tex })]);
    lid.position.set(RX, y0 + 0.2, RZ - 0.18); lid.rotation.x = -0.35; lid.castShadow = true; scene.add(lid); // 앞으로 기울어진 투입구 덮개 (방 쪽 = -z)
  });
  box(0.44, 0.03, 0.38, RX, 0.92, RZ, '#9a9d9f');
  addCollider(RX, RZ, 0.46, 0.4);
}

// 대출·반납 (선생님 자리) ─ 아래쪽 가운데
const DESKR = rectBox(401, 1310, 606, 1362); DESKR.z -= 0.8; // 대출대 구역: 유리벽 쪽으로 (뒤로) 배치
const DESK = { x: DESKR.x, z: DESKR.z };
// 사진처럼: 세이지색 앞판 책상(메모지 하트·트리 가랜드) + 왼쪽(화면 기준) 키보드 보조테이블·흰 병풍, 오른쪽 검은 책 진열대 2개
{
  const X0 = DESKR.x, FZ = DESKR.z - 0.6;            // FZ = 앞판 앞면 z (방문자는 -z 쪽에서 봄, 화면 왼쪽 = +x)
  const PW = 2.6, PX0 = X0 - 0.3, PH = 1.22;         // 앞판 폭·중심·높이
  // 책상 상판(뒤쪽) + 다리
  box(PW, 0.04, 0.8, PX0, 0.75, FZ + 0.45, '#f1efe9');
  for (const dx of [-PW / 2 + 0.05, PW / 2 - 0.05]) box(0.05, 0.74, 0.7, PX0 + dx, 0.37, FZ + 0.45, '#e9e9e6', { shadow: false });
  // 앞판: 흰 테두리 + 세이지색 패널
  box(PW, PH, 0.05, PX0, PH / 2, FZ + 0.03, '#ffffff');
  box(PW - 0.08, PH - 0.32, 0.06, PX0, PH - 0.5, FZ + 0.02, '#b7c4b3');
  box(PW + 0.02, 0.03, 0.08, PX0, PH + 0.01, FZ + 0.03, '#ffffff');
  addCollider(PX0, FZ + 0.4, PW + 0.1, 0.9);
  // 메모지 하트 (알록달록한 포스트잇)
  const heart = canvasTex(256, 240, (ctx, w, h) => {
    const cols = ['#fde68a', '#bfdbfe', '#fbcfe8', '#bbf7d0', '#fed7aa', '#ddd6fe', '#a5f3fc'];
    const rows = [[1, 2, 4, 5], [0, 1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [2, 3, 4], [3]];
    rows.forEach((r, y) => r.forEach((x) => { ctx.fillStyle = cols[(x * 3 + y * 5) % cols.length]; ctx.fillRect(14 + x * 33, 10 + y * 37, 29, 32); ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(18 + x * 33, 18 + y * 37, 18, 2); ctx.fillRect(18 + x * 33, 24 + y * 37, 14, 2); }));
  });
  const hm = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.58), new THREE.MeshStandardMaterial({ map: heart, transparent: true }));
  hm.position.set(PX0 + 0.25, 0.68, FZ - 0.015); hm.rotation.y = Math.PI; scene.add(hm);
  // 트리 가랜드: 앞판 위쪽에 늘어진 줄 + 작은 초록 트리
  const gpts = []; for (let k = 0; k <= 16; k++) { const t = k / 16; gpts.push(new THREE.Vector3(PX0 + PW / 2 - 0.15 - t * (PW - 0.3), 1.12 - Math.sin(t * Math.PI * 3) ** 2 * 0.08, FZ - 0.02)); }
  scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(gpts), 60, 0.004, 4), mat('#f5f5f0')));
  for (let k = 1; k < 16; k += 2) { const tr = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.07, 6), mat('#3f8f4f')); tr.position.copy(gpts[k]); tr.position.y -= 0.045; scene.add(tr); }
  // 모니터: 방문자 쪽을 보는 큰 모니터(대출 화면) + 뒤를 보이는 모니터
  const scr = canvasTex(256, 160, (ctx, w, h) => {
    ctx.fillStyle = '#f4f6fb'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#3b6fd1'; ctx.fillRect(0, 0, w, 16);
    ctx.fillStyle = '#c9d6ef'; for (let k = 0; k < 4; k++) ctx.fillRect(12 + k * 60, 28, 50, 30);
    ctx.fillStyle = '#5b8def'; ctx.fillRect(16, 100, 14, 40); ctx.fillRect(36, 85, 14, 55); ctx.fillRect(56, 110, 14, 30);
    for (const [cx, c] of [[130, '#22b8a0'], [195, '#f59f3a']]) { ctx.strokeStyle = c; ctx.lineWidth = 12; ctx.beginPath(); ctx.arc(cx, 115, 24, 0.3, Math.PI * 1.7); ctx.stroke(); }
  });
  box(0.66, 0.42, 0.04, PX0 + 0.75, 1.36, FZ + 0.42, '#1f1f1f');
  const sm = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.36), new THREE.MeshStandardMaterial({ map: scr, emissive: '#ffffff', emissiveIntensity: 0.25, emissiveMap: scr }));
  sm.position.set(PX0 + 0.75, 1.36, FZ + 0.395); sm.rotation.y = Math.PI; scene.add(sm);
  box(0.06, 0.4, 0.06, PX0 + 0.75, 0.97, FZ + 0.46, '#2a2a2a', { shadow: false });
  box(0.62, 0.38, 0.05, PX0 - 1.0, 1.2, FZ + 0.5, '#262626'); box(0.06, 0.25, 0.06, PX0 - 1.0, 0.9, FZ + 0.55, '#2a2a2a', { shadow: false });
  // 앞판 위: 나무 명패
  const plate = canvasTex(256, 128, (ctx, w, h) => { ctx.fillStyle = '#c8955c'; ctx.fillRect(0, 0, w, h); ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 6; ctx.strokeRect(4, 4, w - 8, h - 8); ctx.fillStyle = '#3b2412'; ctx.font = `bold 52px ${FONT_HEAD}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('사서교사', w / 2, h / 2 + 2); });
  const pl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.15, 0.05), [mat('#c8955c'), mat('#c8955c'), mat('#c8955c'), mat('#c8955c'), mat('#c8955c'), new THREE.MeshStandardMaterial({ map: plate })]);
  pl.position.set(PX0 - 0.75, PH + 0.09, FZ + 0.05); scene.add(pl);
  // 키보드·스피커가 놓인 보조 테이블 (검은 받침)
  const SX = PX0 + PW / 2 + 0.38, SZ = FZ - 0.12;
  { // 사진처럼: 검은 기둥 + 넓적한 받침의 작은 테이블, 위에 키보드·마우스·마샬 스피커·바코드 스캐너·책갈피 나눔 상자·두꺼운 책
    const T = 0.88, rr = (w, d, r) => { const sh = new THREE.Shape(), x = -w / 2, y = -d / 2; sh.moveTo(x + r, y); sh.lineTo(x + w - r, y); sh.quadraticCurveTo(x + w, y, x + w, y + r); sh.lineTo(x + w, y + d - r); sh.quadraticCurveTo(x + w, y + d, x + w - r, y + d); sh.lineTo(x + r, y + d); sh.quadraticCurveTo(x, y + d, x, y + d - r); sh.lineTo(x, y + r); sh.quadraticCurveTo(x, y, x + r, y); return sh; };
    const slab = (w, d, r, h, c) => { const g = new THREE.ExtrudeGeometry(rr(w, d, r), { depth: h, bevelEnabled: false }); g.rotateX(Math.PI / 2); const m = new THREE.Mesh(g, mat(c)); m.castShadow = true; m.receiveShadow = true; return m; };
    const top = slab(0.66, 0.36, 0.06, 0.03, '#e8d6b4'); top.position.set(SX, T, SZ); scene.add(top);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, T - 0.02, 16), mat('#1b1b1b')); pole.position.set(SX + 0.16, (T - 0.02) / 2, SZ + 0.1); scene.add(pole);
    const base = slab(0.42, 0.26, 0.08, 0.02, '#1b1b1b'); base.position.set(SX + 0.06, 0.02, SZ - 0.02); scene.add(base);
    // 키보드(자판 무늬) + 마우스
    const keys = canvasTex(256, 80, (ctx, w, h) => { ctx.fillStyle = '#2b2b2d'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#4a4a4e'; for (let r = 0; r < 5; r++) for (let c = 0; c < 18; c++) { if (c > 14 && r === 0) continue; ctx.fillRect(4 + c * 14 + (r === 4 && c > 4 && c < 11 ? 0 : 0), 5 + r * 15, 11, 11); } ctx.fillRect(60, 65, 90, 11); });
    const kb = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.016, 0.13), [mat('#2b2b2d'), mat('#2b2b2d'), new THREE.MeshStandardMaterial({ map: keys, roughness: 0.7 }), mat('#2b2b2d'), mat('#2b2b2d'), mat('#2b2b2d')]);
    kb.position.set(SX + 0.04, T + 0.008, SZ - 0.07); kb.rotation.y = Math.PI; scene.add(kb);
    const mouse = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), mat('#2f2f33')); mouse.scale.set(1, 0.45, 1.5); mouse.position.set(SX - 0.24, T + 0.012, SZ - 0.06); scene.add(mouse);
    // 마샬 스피커: 검은 몸통 + 크림색 그릴 + 금색 로고, 위에 금색 다이얼
    const grill = canvasTex(256, 140, (ctx, w, h) => { ctx.fillStyle = '#d8ccb2'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = 'rgba(90,80,60,.35)'; for (let y = 0; y < h; y += 4) for (let x = (y / 4) % 2 * 2; x < w; x += 4) ctx.fillRect(x, y, 2, 2);
      ctx.strokeStyle = '#1a1a1a'; ctx.lineWidth = 10; ctx.strokeRect(0, 0, w, h); ctx.fillStyle = '#b8903a'; ctx.font = `italic bold 46px Georgia, serif`; ctx.textAlign = 'center'; ctx.fillText('Marshall', w / 2, h / 2 + 14); });
    const blk = mat('#1f1c1a'), spk = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.15), [blk, blk, blk, blk, new THREE.MeshStandardMaterial({ map: grill }), blk]);
    spk.position.set(SX + 0.02, T + 0.115, SZ + 0.08); spk.rotation.y = Math.PI; scene.add(spk);
    for (let k = 0; k < 4; k++) { const kn = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.012, 10), mat('#c9a24a')); kn.position.set(SX - 0.1 + k * 0.04, T + 0.221, SZ + 0.04); scene.add(kn); }
    // 두꺼운 책 (스피커 옆)
    const bk = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.26), [mat('#f4f0e6'), mat('#f4f0e6'), mat('#20242c'), mat('#20242c'), mat('#f4f0e6'), mat('#f4f0e6')]); bk.position.set(SX - 0.27, T + 0.045, SZ + 0.1); scene.add(bk);
    // 바코드 스캐너 (흰 받침 + 둥근 고리 머리, 빨간 창)
    const scBase = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.05, 16), mat('#f4f4f2')); scBase.position.set(SX + 0.12, T + 0.24, SZ + 0.06); scene.add(scBase);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.016, 10, 20), mat('#f7f7f5')); ring.position.set(SX + 0.12, T + 0.31, SZ + 0.06); scene.add(ring);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.022, 14), mat('#c0392b')); lens.position.set(SX + 0.12, T + 0.31, SZ + 0.055); lens.rotation.y = Math.PI; scene.add(lens);
    // 책갈피 무료나눔: 주황 아크릴 상자 + 알록달록 책갈피
    const lab = canvasTex(160, 48, (ctx, w, h) => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#222'; ctx.font = `bold 22px ${FONT_BODY}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('책갈피 무료나눔', w / 2, h / 2 + 1); });
    const orange = new THREE.MeshStandardMaterial({ color: '#f59e0b', transparent: true, opacity: 0.85 });
    const ob = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.07, 0.09), [orange, orange, orange, orange, orange, orange]); ob.position.set(SX - 0.04, T + 0.25, SZ + 0.08); scene.add(ob);
    const lb = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.035), new THREE.MeshStandardMaterial({ map: lab })); lb.position.set(SX - 0.04, T + 0.25, SZ + 0.034); lb.rotation.y = Math.PI; scene.add(lb);
    ['#fbcfe8', '#fde68a', '#bfdbfe', '#f9a8d4', '#a7f3d0', '#ddd6fe', '#fecaca'].forEach((c, k) => {
      const bm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.004), mat(c)); bm.position.set(SX - 0.11 + k * 0.022, T + 0.3, SZ + 0.08 + ((k % 3) - 1) * 0.02); bm.rotation.z = (k - 3) * 0.08; scene.add(bm);
    });
  }
  addCollider(SX, SZ, 0.62, 0.4);
  // 흰 접이식 병풍 (금색 그림 액자 2장)
  const SCX = SX + 0.75, SCZ = FZ - 0.05;
  [[-0.32, 0.35], [0.0, -0.35], [0.32, 0.35]].forEach(([dx, rot], k) => {
    const pn = new THREE.Group(); pn.position.set(SCX + dx, 0, SCZ + (k === 1 ? 0.1 : 0)); pn.rotation.y = rot; scene.add(pn);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.34, 1.72, 0.03), mat('#f7f7f4')); b.position.y = 0.9; b.castShadow = true; pn.add(b);
    if (k === 0) for (const [py, ph] of [[1.25, 0.26], [0.92, 0.2]]) {
      const art = canvasTex(64, 80, (ctx, w, h) => { ctx.fillStyle = '#111'; ctx.fillRect(0, 0, w, h); ctx.strokeStyle = '#d9b44a'; ctx.lineWidth = 2; ctx.beginPath(); for (let n = 0; n < 9; n++) { ctx.moveTo(w / 2, h * 0.8); ctx.lineTo(8 + n * 6, 10 + (n % 3) * 8); } ctx.stroke(); });
      const a = new THREE.Mesh(new THREE.PlaneGeometry(0.22, ph), new THREE.MeshStandardMaterial({ map: art })); a.position.set(0, py, -0.017); a.rotation.y = Math.PI; pn.add(a);
    }
  });
  addCollider(SCX, SCZ, 1.0, 0.4);
  // 검은 책 진열대 2개 (하나는 잡지·책이 꽂혀 있고, 하나는 비어 있음)
  const rack = (rx, filled) => {
    const g = new THREE.Group(); g.position.set(rx, 0, FZ - 0.05); g.rotation.y = Math.PI; scene.add(g); // 앞면이 방문자(-z) 쪽
    const blk = mat('#1b1b1b');
    for (const dx of [-0.3, 0.3]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.55, 0.03), blk); leg.position.set(dx, 0.8, 0.12); leg.rotation.x = -0.12; g.add(leg); }
    for (let k = 0; k < 3; k++) {
      const y = 0.45 + k * 0.42, sh = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.36, 0.02), blk); sh.position.set(0, y + 0.12, 0.1 - k * 0.05); sh.rotation.x = -0.12; g.add(sh);
      const lip = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.05, 0.06), blk); lip.position.set(0, y - 0.06, 0.13 - k * 0.05); g.add(lip);
      if (filled) for (const dx of [-0.15, 0.15]) {
        const c = ['#3f6f9e', '#8aa1b8', '#c9a46a', '#476b8a', '#5c7d5a', '#b05050'][(k * 2 + (dx > 0 ? 1 : 0)) % 6];
        const bk = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.34, 0.015), mat(c)); bk.position.set(dx, y + 0.13, 0.125 - k * 0.05); bk.rotation.x = -0.12; g.add(bk);
      }
    }
    for (const dx of [-0.3, 0.3]) for (const dz of [-0.1, 0.25]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.03, 8), blk); wh.rotation.z = Math.PI / 2; wh.position.set(dx, 0.025, dz); g.add(wh); }
    addCollider(rx, FZ - 0.05, 0.7, 0.5);
  };
  rack(PX0 - PW / 2 - 0.45, true); rack(PX0 - PW / 2 - 1.2, false);
  // 뒤쪽 유리벽: 한국십진분류표 포스터 + 대출일·반납일 안내판(오늘 / 14일 뒤)
  const kdc = canvasTex(256, 320, (ctx, w, h) => {
    ctx.fillStyle = '#fbfaf6'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#3a2e2a'; ctx.fillRect(0, 0, w, 44);
    ctx.fillStyle = '#fff'; ctx.font = `bold 26px ${FONT_HEAD}`; ctx.textAlign = 'center'; ctx.fillText('한국십진분류표', w / 2, 31);
    const names = ['총류', '철학', '종교', '사회과학', '자연과학', '기술과학', '예술', '언어', '문학', '역사'];
    ctx.textAlign = 'left'; ctx.font = `20px ${FONT_BODY}`;
    names.forEach((n, k) => { const cx = k % 2 ? 136 : 12, cy = 76 + Math.floor(k / 2) * 52; ctx.fillStyle = '#b5532f'; ctx.fillText(`${k}00`, cx, cy); ctx.fillStyle = '#333'; ctx.fillText(n, cx, cy + 22); ctx.fillStyle = '#bbb'; ctx.fillRect(cx + 60, cy - 12, 50, 3); ctx.fillRect(cx + 60, cy, 40, 3); });
  });
  const kp = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.78), new THREE.MeshStandardMaterial({ map: kdc })); kp.position.set(PX0 + 0.1, 1.75, ROOM.maxZ - 0.06); kp.rotation.y = Math.PI; scene.add(kp);
  const d1 = new Date(), d2 = new Date(Date.now() + 14 * 864e5), md = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  const dateTex = canvasTex(200, 260, (ctx, w, h) => {
    ctx.fillStyle = '#e9c9a0'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#7c5a3a'; ctx.font = `bold 20px ${FONT_BODY}`; ctx.textAlign = 'center';
    [['대출일', md(d1), 120], ['반납일', md(d2), 220]].forEach(([t, v, y]) => { ctx.fillStyle = '#7c5a3a'; ctx.fillText(t, w / 2, y - 62); ctx.fillStyle = '#222'; ctx.fillRect(22, y - 52, w - 44, 60); ctx.fillStyle = '#f7f3ea'; ctx.font = `bold 44px monospace`; ctx.fillText(v, w / 2, y - 6); ctx.font = `bold 20px ${FONT_BODY}`; });
  });
  const dp = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.52), new THREE.MeshStandardMaterial({ map: dateTex })); dp.position.set(PX0 - PW / 2 - 0.8, 1.7, ROOM.maxZ - 0.06); dp.rotation.y = Math.PI; scene.add(dp);
  addCollider(DESKR.x, (DESKR.z + 0.2 + ROOM.maxZ) / 2, DESKR.w + 0.6, ROOM.maxZ - DESKR.z - 0.2); // 데스크 뒤(선생님 자리) 막기
  // 입구 쪽에서 선생님 자리가 들여다보이지 않게: 진열대 옆에서 앞 유리벽까지 벽
}
{ const r = rectBox(689, 1295, 753, 1395); lockerUnit(ROOM.maxX - 0.22, r.z - 0.2, 1.8, -Math.PI / 2, { cols: 2, rows: 1, h: 1.2, d: 0.45, label: '사물함' }); }

// 북카트(원목 + 금속 프레임)
const CARTR = rectBox(150, 779, 194, 805);
const CART = { x: CARTR.x, z: CARTR.z + 0.1 };
// 북카트: 작게 (폭 90cm · 깊이 40cm · 높이 85cm)
box(0.9, 0.04, 0.4, CART.x, 0.25, CART.z, BIRCH);
box(0.9, 0.04, 0.4, CART.x, 0.62, CART.z, BIRCH);
box(0.9, 0.28, 0.03, CART.x, 0.78, CART.z - 0.19, BIRCH);
for (const dx of [-0.45, 0.45]) box(0.04, 0.82, 0.4, CART.x + dx, 0.49, CART.z, BIRCH_DARK);
for (const dx of [-0.38, 0.38]) for (const dz of [-0.15, 0.15]) {
  const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 12), mat('#333'));
  wh.rotation.z = Math.PI / 2; wh.position.set(CART.x + dx, 0.06, CART.z + dz); scene.add(wh);
}
addCollider(CART.x, CART.z, 1.0, 0.5);
const cartLabel = labelSprite('북카트', { height: 0.26 }); cartLabel.position.set(CART.x, 1.2, CART.z); scene.add(cartLabel);
const cartBooks = [];

const BOARDGAME_POS = { x: -0.55, z: 7.25 };
// 보드게임 카트: 북카트처럼 생긴 카트에 보드게임 상자들이 들어 있어요 (S자 책장과 가운데 소파 사이, 세로로 놓고 앞면은 왼쪽(-x)을 봄)
{
  const BG = { ...BOARDGAME_POS, yaw: -Math.PI / 2 }; // 그룹 안에서 앞면은 +z → 회전해서 -x(왼쪽)을 보게
  const g = new THREE.Group(); g.position.set(BG.x, 0, BG.z); g.rotation.y = BG.yaw; scene.add(g);
  const bx = (w, h, d, x, y, z, c) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), Array.isArray(c) ? c : mat(c)); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
  bx(0.9, 0.04, 0.4, 0, 0.25, 0, BIRCH);
  bx(0.9, 0.04, 0.4, 0, 0.62, 0, BIRCH);
  bx(0.9, 0.28, 0.03, 0, 0.78, -0.19, BIRCH);
  for (const dx of [-0.45, 0.45]) bx(0.04, 0.82, 0.4, dx, 0.49, 0, BIRCH_DARK);
  for (const dx of [-0.38, 0.38]) for (const dz of [-0.15, 0.15]) {
    const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 12), mat('#333'));
    wh.rotation.z = Math.PI / 2; wh.position.set(dx, 0.06, dz); g.add(wh);
  }
  const gameColors = ['#e0524d', '#3f7fc9', '#f2b631', '#4caf6a', '#8e6cc4', '#f08a4b', '#2bb3b1'];
  const lid = (c) => [mat(c), mat(c), mat('#ffffff'), mat(c), mat(c), mat(c)]; // 윗면만 흰 라벨
  // 아래 칸: 상자를 세워서 꽂아 둠
  let x = -0.4;
  for (const [i, w] of [0.07, 0.09, 0.06, 0.1, 0.08, 0.07, 0.09, 0.08].entries()) {
    const h = 0.26 + (i % 3) * 0.03;
    bx(w, h, 0.3, x + w / 2, 0.27 + h / 2, 0.02, gameColors[i % gameColors.length]);
    bx(w + 0.002, 0.05, 0.302, x + w / 2, 0.27 + h / 2 + h * 0.15, 0.02, '#ffffff');
    x += w + 0.012;
  }
  // 위 칸: 납작한 상자를 쌓아 둠
  for (const [k, [ox, sw, sd, n]] of [[-0.22, 0.38, 0.3, 3], [0.2, 0.32, 0.28, 2]].entries()) {
    for (let j = 0; j < n; j++) {
      const hh = 0.06 + ((j + k) % 2) * 0.02;
      const b = bx(sw - j * 0.03, hh, sd - j * 0.02, ox, 0.64 + j * 0.085 + hh / 2, 0.02, lid(gameColors[(j * 2 + k * 3) % gameColors.length]));
      b.rotation.y = (j % 2 ? 0.06 : -0.04);
    }
  }
  addCollider(BG.x, BG.z, 0.5, 1.0); // 세로로 놓여서 x 폭 0.5, z 길이 1.0
  const bgLabel = labelSprite('🎲 보드게임', { height: 0.26 }); bgLabel.position.set(BG.x, 1.25, BG.z); scene.add(bgLabel);
}

// 도서검색대 + 도서 살균기 (가벽 왼쪽)
const PCR = rectBox(330, 768, 376, 800);
const PC = { x: PX(376) - PCR.w * 0.35, z: PCR.z }; // 가벽에 딱 붙임
box(PCR.w * 0.7, 1.0, PCR.d * 0.6, PC.x, 0.5, PC.z, '#f2f2ef', { collide: true });
const pcScreen = box(0.06, 0.5, 0.75, PC.x - 0.2, 1.3, PC.z, new THREE.MeshStandardMaterial({ color: '#1d3b5a', emissive: '#2e6aa8', emissiveIntensity: 0.6 }));
pcScreen.rotation.z = 0.15;
const pcLabel = labelSprite('도서검색', { height: 0.24 }); pcLabel.position.set(PC.x, 1.9, PC.z); scene.add(pcLabel);
{ // 도서 살균기: 폭 60·깊이 45·높이 115cm, 유리문 안에 보라색 UV 불빛과 책 거치대, 위쪽 조작 패널 (앞면 +z)
  const r = rectBox(330, 802, 376, 830), SX = PX(376) - 0.225, SZ = PCR.z + PCR.d * 0.3 + 0.32, g = new THREE.Group(); g.position.set(SX, 0, SZ); g.rotation.y = -Math.PI / 2; scene.add(g); // 앞면이 왼쪽(-x)을 봄
  const W = 0.6, D = 0.45, H = 1.15;
  const add = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  add(new THREE.BoxGeometry(W, H, D), mat('#eef0f1'), 0, H / 2, 0);                                     // 몸통
  add(new THREE.BoxGeometry(W + 0.02, 0.08, D + 0.02), mat('#5d6267'), 0, 0.04, 0);                     // 받침
  add(new THREE.BoxGeometry(W - 0.1, 0.6, 0.02), new THREE.MeshStandardMaterial({ color: '#6b3fd1', emissive: '#7b4dff', emissiveIntensity: 0.9 }), 0, 0.55, D / 2 + 0.004); // 안쪽 UV 불빛
  for (let k = 0; k < 2; k++) add(new THREE.BoxGeometry(W - 0.12, 0.015, 0.07), mat('#c9ccd0'), 0, 0.36 + k * 0.28, D / 2 + 0.04); // 거치대
  for (let k = 0; k < 2; k++) for (let i = 0; i < 4; i++) { const bk = add(new THREE.BoxGeometry(0.03, 0.2, 0.05), mat(bookPalette[(k * 4 + i) % bookPalette.length]), -0.15 + i * 0.1, 0.47 + k * 0.28, D / 2 + 0.04); bk.rotation.z = 0.25; } // 펼쳐 세운 책
  add(new THREE.BoxGeometry(W - 0.06, 0.68, 0.02), new THREE.MeshStandardMaterial({ color: '#d8e6f0', transparent: true, opacity: 0.3, depthWrite: false }), 0, 0.55, D / 2 + 0.085); // 유리문
  for (const dx of [-1, 1]) add(new THREE.BoxGeometry(0.03, 0.7, 0.03), mat('#9aa0a6'), dx * (W / 2 - 0.03), 0.55, D / 2 + 0.05);
  add(new THREE.BoxGeometry(0.03, 0.22, 0.03), mat('#7c8186'), W / 2 - 0.08, 0.6, D / 2 + 0.11);         // 손잡이
  add(new THREE.BoxGeometry(W - 0.06, 0.18, 0.02), mat('#2f3337'), 0, 1.0, D / 2 + 0.005);              // 조작 패널
  const panel = canvasTex(256, 80, (ctx, w, h) => {
    ctx.fillStyle = '#2f3337'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#5be37a'; ctx.font = `26px ${FONT_HEAD}`; ctx.fillText('00:30', 14, 34);
    ctx.fillStyle = '#fff'; ctx.font = `20px ${FONT_HEAD}`; ctx.fillText('책 소독기', 14, 64);
    for (const [x, c] of [[170, '#3a8ee0'], [205, '#e0453a'], [238, '#f2b631']]) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x - 8, 40, 11, 0, 7); ctx.fill(); }
  });
  const pp = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.08, 0.16), new THREE.MeshStandardMaterial({ map: panel, emissive: '#ffffff', emissiveMap: panel, emissiveIntensity: 0.4 })); pp.position.set(0, 1.0, D / 2 + 0.017); g.add(pp);
  addCollider(SX, SZ, D, W);
  const sp = labelSprite('도서 살균기', { height: 0.2 }); sp.position.set(SX, H + 0.3, SZ); scene.add(sp);
}

// 신간도서 코너 (비밀의 방 아랫벽): 사진처럼 오른쪽 끝이 비밀의 방 문에 바로 붙어 있어요
// 왼쪽부터: 좁은 책장 1칸 | 노란 쿠션 자리 2칸 | 좁은 책장 1칸 | (바로 옆) 비밀의 방 문
{
  const r = rectBox(60, 198, 273, 235), wz = SECRET.maxZ - 0.3, cz = wz + 0.5, W = r.w, H = 2.6, D = 0.6;
  const x0 = r.x - W / 2, x1 = r.x + W / 2; // x1 = 문 바로 왼쪽
  box(W, ROOM.h, 0.4, r.x, ROOM.h / 2, wz, wallMat, { shadow: false }); wallC(r.x, wz, W, 0.4);
  const BAY = 1.6, SIDE = 0.6, bayL = x1 - SIDE - BAY * 2;
  const shelfBooks = [];
  const shelfCol = (a, b) => { // 흰 선반 + 책이 꽂힌 좁은 책장 칸
    const sx = (a + b) / 2, sw = b - a;
    box(sw - 0.06, H, 0.03, sx, H / 2, wz + 0.22, BIRCH, { shadow: false });
    for (let lv = 0; lv < 7; lv++) {
      const y = 0.04 + lv * 0.36; box(sw - 0.06, 0.025, D - 0.04, sx, y, cz, '#f6f6f4', { shadow: false });
      if (lv < 6) { let x = a + 0.06; while (x < b - 0.08) { const bw = 0.04 + Math.random() * 0.04; if (Math.random() > 0.3) shelfBooks.push([x + bw / 2, y + 0.015, cz, bw, 0.22 + Math.random() * 0.08]); x += bw + 0.008; } }
    }
  };
  // 왼쪽 좁은 책장 여러 칸
  // 왼쪽 좁은 책장 1칸 (그 왼쪽은 그냥 벽)
  const divs = [bayL - SIDE, bayL];
  shelfCol(bayL - SIDE, bayL);
  // 노란 쿠션 자리 2칸
  box(BAY * 2, H, 0.04, bayL + BAY, H / 2, wz + 0.22, '#4b3427', { shadow: false });
  for (let k = 0; k < 2; k++) {
    const cx = bayL + BAY / 2 + k * BAY;
    box(BAY - 0.06, 0.04, D, cx, 0.02, cz, BIRCH, { shadow: false });
    box(BAY - 0.06, 0.03, D, cx, 0.42, cz, '#f6f6f4', { shadow: false });
    box(BAY - 0.1, 0.1, D - 0.04, cx, 0.49, cz, '#c9c63c');
    addSeat(cx, cz, 0.54, Math.PI, '노란 쿠션 자리', { canLie: true, lieYaw: Math.PI + (k === 0 ? 0.45 : -0.45) }); // 앉거나 누울 수 있어요
    let x = cx - BAY / 2 + 0.08; while (x < cx + BAY / 2 - 0.1) { const bw = 0.05 + Math.random() * 0.05; shelfBooks.push([x + bw / 2, 0.04, cz + 0.05, bw, 0.28 + Math.random() * 0.08]); x += bw + 0.01; }
  }
  // 오른쪽 좁은 책장 (문 바로 옆)
  shelfCol(x1 - SIDE, x1);
  // 칸막이·윗판
  for (const x of [...divs, bayL + BAY, bayL + BAY * 2, x1]) box(0.06, H, D, x, H / 2, cz, BIRCH);
  const cL = bayL - SIDE, cW = x1 - cL;
  box(cW + 0.06, 0.06, D, (cL + x1) / 2, H, cz, BIRCH);
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.75 }), shelfBooks.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  shelfBooks.forEach(([x, y, z, bw, bh], k) => { m4.compose(new THREE.Vector3(x, y + bh / 2, z), q, new THREE.Vector3(bw, bh, 0.22)); im.setMatrixAt(k, m4); im.setColorAt(k, col.set(bookPalette[(Math.random() * bookPalette.length) | 0])); });
  scene.add(im);
  addCollider((cL + x1) / 2, cz, cW + 0.06, D + 0.1);
  plane(1.7, 0.34, canvasTex(400, 80, (ctx, w, h) => { ctx.fillStyle = '#1e1e1e'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#fff'; ctx.font = `52px ${FONT_HEAD}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('신간도서', w / 2, h / 2 + 3); }), bayL + BAY, H + 0.3, cz + 0.31);
}

// 게시판 (복도 쪽 유리벽: 안내포스터, 이달의 추천도서)
const BOARDR = rectBox(290, 1385, 562, 1395);
const BOARD = { x: BOARDR.x, z: GZ + 0.1 };
plane(4.2, 2.0, canvasTex(840, 400, (ctx, w, h) => {
  ctx.fillStyle = '#1f3c78'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f7f7f5'; ctx.fillRect(10, 10, w - 20, h - 20);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(28, 30, 300, 330);
  ctx.strokeStyle = '#ddd'; ctx.lineWidth = 2; ctx.strokeRect(28, 30, 300, 330);
  ctx.fillStyle = '#2f7d5b'; ctx.font = `36px ${FONT_HEAD}`; ctx.fillText(DATA.board.posterTitle, 46, 78);
  ctx.fillStyle = '#2c2a26'; ctx.font = `20px ${FONT_BODY}`;
  DATA.board.posterLines.forEach((l, i) => wrapLines(ctx, '• ' + l, 270).slice(0, 1).forEach((t) => ctx.fillText(t, 46, 126 + i * 46)));
  ctx.fillStyle = '#2f7d5b'; ctx.font = `28px ${FONT_HEAD}`; ctx.fillText('이달의 추천도서', 360, 62);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
    ctx.fillStyle = '#e9e9e6'; ctx.fillRect(360 + c * 70, 84 + r * 92, 56, 76);
    ctx.fillStyle = ['#555', '#7a8aa0', '#a26d5d', '#6b8f71'][(r + c) % 4]; ctx.fillRect(366 + c * 70, 90 + r * 92, 44, 34);
  }
  for (const [x, y, c] of [[720, 90, '#f2a38f'], [790, 104, '#f5d14a']]) {
    ctx.fillStyle = c; for (let k = 0; k < 6; k++) { ctx.beginPath(); ctx.arc(x + Math.cos(k) * 22, y + Math.sin(k) * 22, 20, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#fff7d6'; ctx.beginPath(); ctx.arc(x, y, 14, 0, 7); ctx.fill();
  }
}), BOARD.x, 1.75, GZ + 0.07);
const boardLabel = labelSprite('게시판', { height: 0.26 }); boardLabel.position.set(BOARD.x, 3.0, GZ + 0.3); scene.add(boardLabel);
// 도서 반납함 (복도)
{ // 앞면(복도 쪽 +z)에 책 넣는 투입구, "도서 반납함" 글씨, 아래쪽 문과 손잡이
  const bx = ENTRY.x1 + 1.0, bz = GZ + 0.55, W = 0.8, H = 1.05, D = 0.55, fz = bz + D / 2;
  box(W, H, D, bx, H / 2, bz, '#3f5a86', { collide: true });
  box(W + 0.06, 0.06, D + 0.06, bx, H + 0.03, bz, '#2c3f60');                        // 윗판
  box(W - 0.2, 0.07, 0.04, bx, 0.86, fz + 0.01, '#1a1a1a', { shadow: false });        // 책 투입구
  box(W - 0.14, 0.03, 0.06, bx, 0.91, fz + 0.02, '#c9ccd0', { shadow: false });       // 투입구 덮개
  box(W - 0.1, 0.5, 0.01, bx, 0.3, fz + 0.005, '#4a6797', { shadow: false });          // 아래 문
  box(0.12, 0.03, 0.03, bx + 0.22, 0.42, fz + 0.03, '#c9ccd0', { shadow: false });     // 손잡이
  const lab = canvasTex(320, 140, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff'; roundRect(ctx, 0, 0, w, h, 14); ctx.fill();
    ctx.fillStyle = '#2c3f60'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `50px ${FONT_HEAD}`; ctx.fillText('도서 반납함', w / 2, 52);
    ctx.fillStyle = '#5b5b5b'; ctx.font = `24px ${FONT_BODY}`; ctx.fillText('책을 투입구에 넣어 주세요 ↓', w / 2, 108);
  });
  plane(0.62, 0.27, lab, bx, 0.66, fz + 0.012).material.transparent = true;
  const sp = labelSprite('도서 반납함', { height: 0.2 }); sp.position.set(bx, H + 0.3, bz); scene.add(sp);
}

// ───────────────────────── 비밀의 방 (평면도 왼쪽 위) ─────────────────────────
const SCX = (SECRET.minX + SECRET.maxX) / 2, SCZ = (SECRET.minZ + SECRET.maxZ) / 2;
{ // 오른쪽 벽(세로선)
  const z0 = SECRET.minZ, z1 = PZ(228);
  box(0.2, ROOM.h, z1 - z0, SECRET.maxX, ROOM.h / 2, (z0 + z1) / 2, wallMat, { shadow: false }); wallC(SECRET.maxX, (z0 + z1) / 2, 0.2, z1 - z0);
}
// 아랫벽의 "뚫려있음" 두 곳 → 문 두 개 (열쇠 6개로 같이 열려요)
const DOORS = [
  { x0: PX(15), x1: PX(60), main: false },
  { x0: PX(273), x1: PX(348), main: true },
].map((d) => {
  const w = d.x1 - d.x0, x = (d.x0 + d.x1) / 2, z = SECRET.maxZ - 0.3;
  box(w, ROOM.h - 2.6, 0.4, x, 2.6 + (ROOM.h - 2.6) / 2, z, wallMat, { shadow: false });
  const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
  const dm = new THREE.Mesh(new THREE.BoxGeometry(w, 2.6, 0.3), mat('#6e4a2c')); dm.position.y = 1.3; dm.castShadow = true; g.add(dm);
  const dp = new THREE.Mesh(new THREE.BoxGeometry(w - 0.3, 2.2, 0.04), mat('#8a5f3a')); dp.position.set(0, 1.3, 0.17); g.add(dp);
  const sign = labelSprite('비밀의 방', { height: d.main ? 0.3 : 0.22, bg: 'rgba(110,74,44,.95)' }); sign.position.set(x, 2.95, z + 0.3); scene.add(sign);
  return { x, z, w, main: d.main, group: g, sign, slide: d.main ? -1 : 1, collider: addCollider(x, z, w, 0.4, 'door') };
});
const DOOR = DOORS.find((d) => d.main);
const keyHoles = [];
for (let i = 0; i < TOTAL_KEYS; i++) {
  const h = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 20), new THREE.MeshStandardMaterial({ color: '#4a3220', emissive: '#000' }));
  h.rotation.x = Math.PI / 2;
  const a = (i / TOTAL_KEYS) * Math.PI * 2 - Math.PI / 2;
  h.position.set(Math.cos(a) * 0.45, 1.4 + Math.sin(a) * 0.45, 0.2); DOOR.group.add(h); keyHoles.push(h);
}
const secretLight = new THREE.PointLight('#ffcf7a', 0, 14, 1.4);
secretLight.position.set(SCX, 3.4, SCZ); scene.add(secretLight);
for (const [x, z] of [[SCX - 2.5, SCZ + 1.2], [SCX + 2.5, SCZ + 1.2], [SCX - 2.5, SCZ - 1.2], [SCX + 2.5, SCZ - 1.2]]) {
  const d = new THREE.Mesh(new THREE.CircleGeometry(0.12, 16), panelLamp); d.rotation.x = Math.PI / 2; d.position.set(x, ROOM.h - 0.01, z); scene.add(d);
}
const fairy = [];
for (let i = 0; i < 22; i++) {
  const b = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: '#ffcc55', emissiveIntensity: 0 }));
  b.position.set(SECRET.minX + 0.4 + i * 0.5, 3.5 - Math.sin((i / 21) * Math.PI) * 0.5, SECRET.minZ + 0.05); scene.add(b); fairy.push(b);
}
// 하트 소원나무 = 선배들의 메시지
const MSGWALL = { x: DESK_PILLAR.x - DESK_PILLAR.w / 2 - 0.8, z: DESK_PILLAR.z + 0.05 }; // 선배들의 소원나무: 입구로 들어와 오른쪽, 노란 기둥 앞 (사진처럼)
{
  const trunkMat = mat('#6b4a32');
  const g = new THREE.Group(); g.position.set(MSGWALL.x, 0, MSGWALL.z); scene.add(g);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 0.06, 20), mat('#f4f4f4')); base.position.y = 0.03; g.add(base);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 1.6, 8), trunkMat); trunk.position.y = 0.8; g.add(trunk);
  const heartTex = canvasTex(64, 64, (ctx) => { ctx.fillStyle = '#d7263d'; ctx.beginPath(); ctx.moveTo(32, 56); ctx.bezierCurveTo(-6, 30, 12, 0, 32, 18); ctx.bezierCurveTo(52, 0, 70, 30, 32, 56); ctx.fill(); });
  const tagTex = canvasTex(48, 64, (ctx) => { ctx.fillStyle = '#fbfaf5'; ctx.fillRect(4, 4, 40, 56); ctx.fillStyle = '#999'; for (let y = 18; y < 56; y += 9) ctx.fillRect(10, y, 28, 2); });
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2, len = 0.6 + (k % 3) * 0.15;
    const br = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.025, len, 6), trunkMat);
    br.position.set(Math.cos(a) * len * 0.35, 1.45 + (k % 3) * 0.12, Math.sin(a) * len * 0.35);
    br.rotation.z = -Math.cos(a) * 0.9; br.rotation.x = Math.sin(a) * 0.9; g.add(br);
  }
  for (let k = 0; k < 26; k++) {
    const a = Math.random() * Math.PI * 2, r = 0.2 + Math.random() * 0.55;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: k % 3 === 0 ? tagTex : heartTex, transparent: true }));
    s.position.set(Math.cos(a) * r, 1.4 + Math.random() * 0.7, Math.sin(a) * r); s.scale.setScalar(k % 3 === 0 ? 0.16 : 0.13); g.add(s);
  }
  addCollider(MSGWALL.x, MSGWALL.z, 0.9, 0.9);
}
const msgTitle = labelSprite(DATA.secretRoom.messageBoardTitle, { height: 0.3, bg: 'rgba(242,182,49,.95)', color: '#2c2a26' });
msgTitle.position.set(MSGWALL.x, 2.55, MSGWALL.z); // 소원나무 위 이름표(말풍선)는 표시하지 않아요
// 원탁 + 추천도서
const RECBOOKS = { x: SCX, z: SCZ + 0.4 };
roundTable(RECBOOKS.x, RECBOOKS.z, 0.85);
const recColors = ['#c0504d', '#4f81bd', '#2f7d5b', '#8064a2'];
const recBookMeshes = DATA.secretRoom.recommendedBooks.slice(0, 4).map((b, i, arr) => {
  const a = (i / arr.length) * Math.PI * 2;
  const m = box(0.3, 0.05, 0.22, RECBOOKS.x + Math.cos(a) * 0.4, 0.79, RECBOOKS.z + Math.sin(a) * 0.4, new THREE.MeshStandardMaterial({ color: recColors[i % 4], emissive: recColors[i % 4], emissiveIntensity: 0.3 }));
  m.rotation.y = -a; return m;
});
const recLabel = labelSprite(DATA.secretRoom.booksTitle.replace(/^\S+\s/, ''), { height: 0.24 }); recLabel.position.set(RECBOOKS.x, 1.45, RECBOOKS.z); scene.add(recLabel);
// 행사 안내 화이트보드 이젤
const EVENTS = { x: SECRET.maxX - 1.2, z: SECRET.minZ + 1.4 };
{
  const g = new THREE.Group(); g.position.set(EVENTS.x, 0, EVENTS.z); g.rotation.y = -0.5; scene.add(g);
  const bd = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.3), new THREE.MeshStandardMaterial({ map: canvasTex(300, 390, (ctx, w, h) => {
    ctx.fillStyle = '#fbfbfb'; ctx.fillRect(0, 0, w, h); ctx.strokeStyle = '#333'; ctx.lineWidth = 10; ctx.strokeRect(0, 0, w, h);
    ctx.fillStyle = '#2f7d5b'; ctx.font = `34px ${FONT_HEAD}`; ctx.fillText(DATA.secretRoom.eventsTitle.replace(/^\S+\s/, ''), 20, 52);
    ctx.fillStyle = '#2c2a26'; ctx.font = `20px ${FONT_BODY}`;
    let y = 100; for (const e of DATA.secretRoom.events.slice(0, 4)) for (const l of wrapLines(ctx, '• ' + e, 258).slice(0, 2)) { ctx.fillText(l, 20, y); y += 30; }
  }) }));
  bd.position.y = 1.35; g.add(bd);
  for (const dx of [-0.42, 0.42]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.9, 0.04), mat('#222')); leg.position.set(dx, 0.95, -0.05); g.add(leg); }
  addCollider(EVENTS.x, EVENTS.z, 0.8, 0.8);
}

// ───────────────────────── NPC ─────────────────────────
const npcs = [];
// 사서 선생님: 긴 웨이브(미역) 머리 + 풀뱅 앞머리 + 땡땡이 원피스
function dressUpLibrarian({ g, legs, body, hairM, arms, hair, eyes }) {
  const dotTex = canvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#2f3e66'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) { ctx.beginPath(); ctx.arc((c + (r % 2) * 0.5) * (w / 6) + 10, r * (h / 6) + 21, 9, 0, Math.PI * 2); ctx.fill(); }
  });
  dotTex.wrapS = dotTex.wrapT = THREE.RepeatWrapping; dotTex.repeat.set(3, 2);
  const dress = new THREE.MeshStandardMaterial({ map: dotTex, roughness: 0.85 });
  body.material = dress;
  for (const a of arms) a.material = dress;
  // 다리 대신: 퍼지는 원피스 치마 + 짧은 다리
  legs.visible = false;
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.44, 0.52, 20), dress); skirt.position.y = 0.4; skirt.castShadow = true; g.add(skirt);
  for (const lx of [-0.11, 0.11]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.16, 10), mat('#f2cfb0')); l.position.set(lx, 0.08, 0); g.add(l); }
  const hairMat = mat(hair, { side: THREE.DoubleSide });
  // 정수리 + 풀뱅 앞머리: 머리 위를 둥글게 덮고, 앞은 눈썹 바로 위까지 일자로 내려오는 앞머리
  hairM.visible = false;
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.292, 28, 16, 0, Math.PI * 2, 0, 1.22), hairMat); cap.position.y = 1.6; cap.castShadow = true; g.add(cap);
  // 일자 앞머리(풀뱅): 이마를 덮고 눈썹 바로 위에서 가로로 반듯하게 잘린 앞머리
  { const r = 0.296, cut = Math.acos((1.668 - 1.6) / r); // 아랫단이 y=1.668 높이에서 수평으로 끝남
    const bang = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 20, Math.PI / 2 - 1.15, 2.3, 0, cut), hairMat); bang.position.y = 1.6; g.add(bang); }
  // 웃는 입
  { const arc = Math.PI * 0.7, mouth = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.008, 6, 20, arc), mat('#b5485a'));
    mouth.rotation.z = Math.PI + (Math.PI - arc) / 2; mouth.position.set(0, 1.505, 0.244); g.add(mouth); }
  // 큰 눈 + 반짝이는 하이라이트
  for (const e of eyes) {
    e.scale.set(1.6, 1.75, 1); e.position.y = 1.6; e.position.z = 0.24;
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), mat('#ffffff')); hl.position.set(e.position.x + 0.016, 1.62, 0.272); g.add(hl);
    const hl2 = new THREE.Mesh(new THREE.SphereGeometry(0.007, 6, 6), mat('#ffffff')); hl2.position.set(e.position.x - 0.012, 1.588, 0.272); g.add(hl2);
  }
  // 긴 웨이브 머리: 정수리에서 끊김 없이 이어지는 한 장의 머리 (옆·뒤를 감싸고 등까지 물결치며 내려옴)
  {
    const H = 0.8, top = 1.72, gap = 0.95; // gap: 얼굴 앞쪽 열어 둘 각도(±)
    const geo = new THREE.CylinderGeometry(0.262, 0.34, H, 72, 32, true, gap, Math.PI * 2 - gap * 2);
    const pos = geo.attributes.position, v = new THREE.Vector3();
    for (let n = 0; n < pos.count; n++) {
      v.fromBufferAttribute(pos, n);
      const t = (H / 2 - v.y) / H;                       // 0(위) → 1(아래)
      const th = Math.atan2(v.x, v.z);
      const swell = Math.min(1, t * 4);                    // 위는 머리에 붙고 아래로 갈수록 풍성하게
      const wave = 1 + 0.1 * swell + t * (0.12 * Math.sin(th * 9 + t * 6) + 0.08 * Math.sin(t * Math.PI * 6 + th * 2));
      v.x *= wave; v.z *= wave;
      pos.setXYZ(n, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    const longHair = new THREE.Mesh(geo, hairMat); longHair.position.y = top - H / 2; longHair.castShadow = true; g.add(longHair);
  }
}
function makeNPC({ name, color, x, z, faceYaw = 0, hair = '#3a2a1f', pose, style }) {
  const g = new THREE.Group(); g.position.set(x, floorH(x, z), z); g.rotation.y = faceYaw;
  const skin = mat('#f2cfb0');
  const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.62, 14), mat('#3a3f4a')); legs.position.y = 0.31;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 0.72, 16), mat(color)); body.position.y = 0.98;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 20, 16), skin); head.position.y = 1.6;
  const hairM = new THREE.Mesh(new THREE.SphereGeometry(0.275, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.55), mat(hair)); hairM.position.y = 1.63; hairM.rotation.x = -0.25;
  const eyeMat = mat('#2c2a26');
  const eyes = [];
  for (const ex of [-0.09, 0.09]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), eyeMat); e.position.set(ex, 1.62, 0.235); g.add(e); eyes.push(e); }
  const cheek = mat('#f4a9a0');
  for (const ex of [-0.15, 0.15]) { const c = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), cheek); c.position.set(ex, 1.54, 0.21); c.scale.z = 0.4; g.add(c); }
  const arms = [];
  for (const ax of [-0.36, 0.36]) {
    const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.5, 4, 8), mat(color)); a.position.set(ax, 1.0, 0); g.add(a); arms.push(a);
  }
  [legs, body, head, hairM].forEach((m) => { m.castShadow = true; g.add(m); });
  if (pose === 'phone') { arms[1].rotation.x = -2.4; arms[1].position.set(0.3, 1.32, 0.1); const ph = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.15, 0.02), mat('#222')); ph.position.set(0.27, 1.62, 0.12); g.add(ph); }
  if (pose === 'snack') { arms[1].rotation.x = -1.3; arms[1].position.set(0.33, 1.15, 0.2); const bag = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.07), mat('#f5c542')); bag.position.set(0.3, 1.2, 0.42); g.add(bag); }
  if (style === 'librarian') dressUpLibrarian({ g, legs, body, hairM, arms, hair, eyes });
  const label = labelSprite(name, { height: 0.24 }); label.position.y = 2.15; g.add(label);
  const marker = markerSprite(); marker.position.y = 2.6; g.add(marker);
  scene.add(g);
  const collider = addCollider(x, z, 0.7, 0.7);
  const npc = { g, marker, body, label, legs, arms, baseYaw: faceYaw, x, z, name, collider, gone: false, leaving: null, seated: false };
  npcs.push(npc);
  return npc;
}
const librarian = makeNPC({ name: DATA.intro.speaker, color: '#2f3e66', x: DESK.x - 0.6, z: DESK.z + 0.85, faceYaw: Math.PI, hair: '#3b2a20', style: 'librarian' });
const senior = makeNPC({ name: DATA.senior.name, color: DATA.senior.color, x: XC(DATA.senior.position[0]), z: ZC(DATA.senior.position[1]), faceYaw: -Math.PI / 2 });
const breakers = DATA.ruleBreakers.map((rb) => ({ data: rb, npc: makeNPC({ name: rb.name, color: rb.color, x: XC(rb.position[0]), z: ZC(rb.position[1]), pose: rb.id === 'phone' ? 'phone' : rb.id === 'snack' ? 'snack' : undefined }) }));

// 흩어진 책 (창가 책상 2곳 + 곡선 서가 위)
const bookSpots = [
  { x: XC(-11.6), z: ZC(10.25), y: 0.82 },
  { x: XC(9.66), z: ZC(8.0), y: 0.82 },
  { x: curvedA.topX, z: curvedA.topZ, y: curvedA.h + 0.06 },
  { x: curvedB.topX, z: curvedB.topZ, y: curvedB.h + 0.06 },
];
// 게임할 때마다 후보 목록에서 서로 다른 서가의 책을 무작위로 골라요 (북카트 서가 맞히기 문제가 매번 바뀜)
const pickedScattered = (() => {
  const pool = [...DATA.scatteredBooks].sort(() => Math.random() - 0.5), n = DATA.scatteredBooksPerGame || 3, out = [], used = new Set();
  for (const b of pool) { if (out.length >= n) break; if (!used.has(b.answer)) { out.push(b); used.add(b.answer); } }
  for (const b of pool) { if (out.length >= n) break; if (!out.includes(b)) out.push(b); }
  return out;
})();
const scattered = pickedScattered.map((b, i) => {
  const s = bookSpots[i % bookSpots.length];
  const g = new THREE.Group(); g.position.set(s.x, s.y, s.z); g.rotation.y = Math.random() * 2;
  const c = bookPalette[(i * 3 + 1) % bookPalette.length];
  const cover = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.07, 0.3), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.35 }));
  cover.castShadow = true; g.add(cover);
  const pages = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.28), mat('#fffaf0')); pages.position.x = 0.015; g.add(pages);
  const marker = markerSprite(); marker.position.y = 0.6; marker.scale.set(0.32, 0.32, 1); g.add(marker);
  scene.add(g);
  return { data: b, g, cover, marker, x: s.x, z: s.z, taken: false, color: c };
});

// ───────────────────────── 상호작용 대상 목록 ─────────────────────────
// 각 대상: 위치/범위, 화면에 띄울 문구, 표시(!) 여부, 눌렀을 때 동작
const interactables = [];
function addI(o) { interactables.push({ radius: 2.4, ...o }); }

addI({ x: librarian.x, z: librarian.z, radius: 3.0, npc: librarian, label: () => '사서 선생님과 대화', marker: () => (state.keys.size === TOTAL_KEYS && state.pickedBook) || !state.started, run: talkLibrarian });
scattered.forEach((b) => addI({ x: b.x, z: b.z, radius: 2.0, obj: b, enabled: () => !b.taken, label: () => `「${b.data.title}」 줍기`, marker: () => false, run: () => pickBook(b) }));
addI({ x: CART.x, z: CART.z, radius: 1.9, label: cartLabelText, marker: () => (state.carried === scattered.length && !state.placed) || (state.placed && !done('sort')), run: useCart, markerObj: { pos: new THREE.Vector3(CART.x, 1.6, CART.z) } });
addI({ x: BOARDGAME_POS.x, z: BOARDGAME_POS.z, radius: 2.0, label: () => '보드게임 이용수칙 보기', marker: () => false, run: () => openPanel((DATA.boardGame || {}).title || '🎲 보드게임 이용수칙', (body) => {
  const ol = document.createElement('ol'); ol.className = 'bg-rules-list';
  for (const r of (DATA.boardGame || { rules: [] }).rules) { const li = document.createElement('li'); li.textContent = r; ol.appendChild(li); }
  const btn = document.createElement('button'); btn.className = 'btn primary'; btn.textContent = '확인';
  btn.onclick = async () => {
    closePanel();
    const qs = (DATA.boardGame || {}).quiz || [];
    if (!qs.length) return;
    await conversation(async () => {
      practiceMode = true;
      try {
        const bonusPer = (DATA.scoring && DATA.scoring.bonusPerBoardGameQuiz) || 0, first = !state.bgQuizDone;
        await say('🎲 보드게임 카트', first ? `보드게임 이용수칙 문제! 한 번에 맞히면 문제마다 가산점 +${bonusPer}점! (틀려도 감점은 없어요)` : '보드게임 이용수칙 문제를 다시 풀어 봐요! (가산점은 처음 한 번만 받을 수 있어요)');
        let got = 0;
        for (const q of qs) {
          practiceWrong = 0;
          await quiz('🎲 보드게임 카트', q);
          if (first && practiceWrong === 0) { got += bonusPer; toast(`🎲 가산점 +${bonusPer}점!`, 1800); }
        }
        if (first) { state.bgQuizDone = true; state.bonus = (state.bonus || 0) + got; }
        await say('🎲 보드게임 카트', first ? `보드게임 이용수칙 문제 완료! 가산점 +${got}점을 받았어요 🎲` : '보드게임 이용수칙 문제 완료! 친구들이랑 보드게임 하러 놀러 와요 🎲');
      } finally { practiceMode = false; }
    });
  };
  body.append(ol, btn);
}) });
addI({ x: TRANSCRIBE.x, z: TRANSCRIBE.z, radius: 1.8, label: () => '필사 코너 살펴보기', marker: () => false, run: () => conversation(async () => { const t = DATA.transcribe || { name: '필사 코너', lines: ['좋아하는 문장을 노트에 따라 써 보는 곳이에요.'] }; for (const l of t.lines) await say(t.name, l); }) });
addI({ x: PC.x, z: PC.z, radius: 2.2, label: () => '도서검색 PC로 책 검색하기', marker: () => !state.callnoStarted && !done('callno'), run: usePC, markerObj: { pos: new THREE.Vector3(PC.x, 2.3, PC.z) } });
shelfSpots.forEach((s) => addI({ rect: s.collider, radius: 1.6, label: () => `${s.code} ${s.name} 서가 살펴보기`, marker: () => false, run: () => checkShelf(s) }));
breakers.forEach((b) => addI({ x: b.npc.x, z: b.npc.z, radius: 2.4, npc: b.npc, enabled: () => !b.npc.leaving && !b.npc.seated, label: () => (state.rulesDone.has(b.data.id) ? `${b.data.name}` : `${b.data.name}에게 말 걸기`), marker: () => !state.rulesDone.has(b.data.id), run: () => talkBreaker(b) }));
addI({ x: senior.x, z: senior.z, radius: 2.6, npc: senior, enabled: () => !senior.leaving && !senior.seated, label: () => `${DATA.senior.name}에게 말 걸기`, marker: () => !done('senior'), run: talkSenior });
addI({ x: BOARD.x, z: BOARD.z, radius: 3.0, label: () => '게시판 살펴보기', marker: () => !done('board'), run: useBoard, markerObj: { pos: new THREE.Vector3(BOARD.x, 3.45, BOARD.z + 0.3) } });
addI({ rect: { minX: ROOM.minX, maxX: ROOM.minX + 0.5, minZ: RECSHELF.z - RECSHELF.d / 2, maxZ: RECSHELF.z + RECSHELF.d / 2 }, radius: 2.2, label: () => '추천도서 책장 살펴보기', marker: () => false,
  run: () => conversation(async () => { const r = DATA.recShelf || { speaker: '추천도서 책장', lines: ['언어·종교 책과 추천도서가 모여 있어요.'] }; for (const l of r.lines) await say(r.speaker, l); }) });
addI({ x: (TDOOR.x0 + TDOOR.x1) / 2, z: ROOM.maxZ, radius: 2.6, label: () => '전용 출입문 열기', marker: () => false, run: useTeacherDoor });
DOORS.forEach((d) => addI({ x: d.x, z: d.z + 0.4, radius: 2.4, enabled: () => !state.doorOpen, label: () => (state.keys.size === TOTAL_KEYS ? '열쇠로 비밀의 방 열기' : '비밀의 방 문 살펴보기'), marker: () => d.main && state.keys.size === TOTAL_KEYS && !state.doorOpen, run: useDoor, markerObj: d.main ? { pos: new THREE.Vector3(d.x, 3.45, d.z + 0.4) } : undefined }));
addI({ x: MSGWALL.x, z: MSGWALL.z, radius: 2.4, label: () => '소원나무의 선배 메시지 읽기', marker: () => state.started && !state.readMessages, run: openMessages, markerObj: { pos: new THREE.Vector3(MSGWALL.x, 3.0, MSGWALL.z) } });
addI({ x: RECBOOKS.x, z: RECBOOKS.z, radius: 2.4, label: () => (state.pickedBook ? '추천도서 다시 고르기' : '추천도서 고르기'), marker: () => state.doorOpen && !state.pickedBook, run: openBooks, markerObj: { pos: new THREE.Vector3(RECBOOKS.x, 1.9, RECBOOKS.z) } });
addI({ x: EVENTS.x, z: EVENTS.z, radius: 2.2, label: () => '도서관 행사 안내 보기', marker: () => false, run: openMessages });

// 의자·소파: 가까이 가서 E를 누르면 앉아요 (다른 물건보다 우선순위는 낮게)
for (const st of seats) addI({ x: st.x, z: st.z, radius: 1.3, seat: true, enabled: () => !st.taken, label: () => `${st.label}에 앉기`, marker: () => false, run: () => sitDown(st) });

// 물체(사람이 아닌 것) 위 ! 표시
for (const it of interactables) if (it.markerObj) { const m = markerSprite(); m.position.copy(it.markerObj.pos); scene.add(m); it.markerObj.sprite = m; }

// ───────────────────────── 소리 (WebAudio 짧은 효과음) ─────────────────────────
let actx = null, muted = false;
function sfx(kind) {
  if (muted) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const seq = { pick: [[660, 0.08], [880, 0.1]], right: [[523, 0.09], [659, 0.09], [784, 0.14]], wrong: [[220, 0.18]], key: [[784, 0.08], [988, 0.08], [1175, 0.08], [1568, 0.22]], door: [[196, 0.25], [262, 0.25], [392, 0.4]], talk: [[520, 0.04]] }[kind] || [];
    let t = actx.currentTime;
    for (const [f, d] of seq) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = kind === 'wrong' ? 'sawtooth' : 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(kind === 'talk' ? 0.03 : 0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + d + 0.02); t += d * 0.9;
    }
  } catch { /* 소리 실패는 무시 */ }
}
$('muteBtn').onclick = () => { muted = !muted; $('muteBtn').textContent = muted ? '🔇' : '🔊'; };

// ───────────────────────── 대화창 ─────────────────────────
const ui = { dialog: $('dialog'), speaker: $('dlgSpeaker'), text: $('dlgText'), choices: $('dlgChoices'), next: $('dlgNext'), feedback: $('dlgFeedback') };
let advanceHandler = null, typer = null, busy = false;
function advance() { if (advanceHandler) advanceHandler(); }
ui.dialog.addEventListener('click', (e) => { if (!e.target.closest('button')) advance(); });

function typeOut(text, onDone) {
  clearInterval(typer);
  const chars = Array.from(text); let i = 0;
  ui.text.textContent = '';
  const finish = () => { clearInterval(typer); typer = null; ui.text.textContent = text; onDone(); };
  typer = setInterval(() => { i += 2; ui.text.textContent = chars.slice(0, i).join(''); if (i % 6 === 0) sfx('talk'); if (i >= chars.length) finish(); }, 28);
  return finish;
}
function say(speaker, text) {
  return new Promise((resolve) => {
    ui.dialog.hidden = false; ui.speaker.textContent = speaker; ui.speaker.hidden = !speaker;
    ui.choices.innerHTML = ''; ui.feedback.hidden = true; ui.next.hidden = true;
    let typed = false;
    const finish = typeOut(text, () => { typed = true; ui.next.hidden = false; });
    advanceHandler = () => { if (!typed) { finish(); return; } advanceHandler = null; resolve(); };
  });
}
// 객관식: 정답을 고를 때까지 반복(틀리면 다시 고르기). choices: [{text, correct, feedback}]
let practiceMode = false, practiceWrong = 0; // 연습 문제(보드게임 이용수칙)는 오답이어도 점수에 영향 없음
function ask(speaker, question, choices) {
  return new Promise((resolve) => {
    ui.dialog.hidden = false; ui.speaker.textContent = speaker; ui.speaker.hidden = !speaker;
    ui.choices.innerHTML = ''; ui.feedback.hidden = true; ui.next.hidden = true;
    advanceHandler = null;
    const showChoices = () => {
      advanceHandler = null;
      choices.forEach((c, i) => {
        const b = document.createElement('button');
        b.innerHTML = `<span class="n">${i + 1}</span><span></span>`; b.lastChild.textContent = c.text;
        b.onclick = () => {
          if (b.disabled || ui.choices.dataset.lock) return;
          if (c.correct) {
            ui.choices.dataset.lock = '1'; b.classList.add('right'); sfx('right');
            setTimeout(() => { delete ui.choices.dataset.lock; resolve(); }, 450);
          } else {
            if (!practiceMode) state.mistakes++; else practiceWrong++; sfx('wrong'); b.disabled = true;
            ui.feedback.hidden = false; ui.feedback.className = 'feedback';
            void ui.feedback.offsetWidth; // 흔들림 애니메이션 다시 재생
            ui.feedback.textContent = '✗ ' + (c.feedback || '다시 골라 볼까요?');
          }
        };
        ui.choices.appendChild(b);
      });
    };
    const finish = typeOut(question, showChoices);
    advanceHandler = () => finish();
  });
}
async function quiz(speaker, q) {
  await ask(speaker, q.q, q.choices.map((t, i) => ({ text: t, correct: i === q.answer })));
  if (q.explain) await say(speaker, '⭕ ' + q.explain);
}
async function conversation(fn) {
  if (busy) return;
  busy = true; input.locked = true; $('prompt').hidden = true;
  try { await fn(); } finally {
    ui.dialog.hidden = true; advanceHandler = null; busy = false; input.locked = false;
    updateHUD();
  }
}

// ───────────────────────── 패널(비밀의 방) / 토스트 ─────────────────────────
function openPanel(title, build) {
  busy = true; input.locked = true; $('prompt').hidden = true;
  $('panelTitle').textContent = title; const body = $('panelBody'); body.innerHTML = '';
  build(body); $('panel').hidden = false;
}
function closePanel() { $('panel').hidden = true; busy = false; input.locked = false; updateHUD(); }
$('panelClose').onclick = closePanel;
$('panel').addEventListener('click', (e) => { if (e.target.id === 'panel') closePanel(); });

let toastTimer;
function toast(msg, ms = 2400) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ───────────────────────── 미션 로직 ─────────────────────────
function giveKey(id) {
  if (state.keys.has(id)) return;
  state.keys.add(id);
  const m = DATA.missions.find((x) => x.id === id);
  sfx('key');
  toast(`🔑 열쇠 획득! ${m ? m.title : ''} (${state.keys.size}/${TOTAL_KEYS})`, 2800);
  keyHoles.forEach((h, i) => { if (i < state.keys.size) { h.material.color.set('#f2b631'); h.material.emissive.set('#d99a10'); h.material.emissiveIntensity = 0.8; } });
  if (state.keys.size === TOTAL_KEYS) setTimeout(() => toast('✨ 열쇠 6개 완성! 신간도서 코너 옆 비밀의 방으로 가 보세요', 3600), 2900);
  updateHUD();
}

async function talkLibrarian() {
  const sp = DATA.intro.speaker;
  if (state.keys.size === TOTAL_KEYS && state.pickedBook) return runEnding();
  await conversation(async () => {
    if (state.keys.size === TOTAL_KEYS && !state.pickedBook) {
      await say(sp, state.doorOpen ? '📚 아직 대출할 책이 없네요! 비밀의 방 추천도서에서 읽고 싶은 책을 가져오세요. 책을 가져와야 대출하고 게임이 끝나요.' : '열쇠를 다 모았네요! 도서관 맨 안쪽, 신간도서 코너 옆의 비밀의 방을 열어 보세요.');
      return;
    }
    await say(sp, fmt(DATA.ending.notReady, { keys: state.keys.size }));
    const next = DATA.missions.find((m) => !done(m.id) && !(m.id === 'sort' && !state.placed));
    if (next) await say(sp, `💡 ${next.title}: ${next.hint}`);
  });
}

function pickBook(b) {
  if (b.taken || busy) return;
  b.taken = true; b.g.visible = false; state.carried++;
  sfx('pick');
  toast(`📚 「${b.data.title}」을(를) 주웠어요 (${state.carried}/${scattered.length})`);
  if (state.carried === scattered.length) setTimeout(() => toast('책을 다 모았어요! 입구 왼쪽 북카트로 가져가요'), 2400);
  updateHUD();
}
function cartLabelText() {
  if (!state.placed) return state.carried ? `북카트에 책 꽂기 (${state.carried}/${scattered.length})` : '북카트 살펴보기';
  return done('sort') ? '북카트 (정리 완료)' : '책 제자리 찾기 시작';
}
function placeCartBooks(n) {
  while (cartBooks.length < n) {
    const i = cartBooks.length, b = scattered[i];
    const m = box(0.06, 0.28, 0.22, CART.x - 0.3 + i * 0.1, 0.78, CART.z + 0.02, b ? b.color : '#888', { shadow: false });
    cartBooks.push(m);
  }
}
async function useCart() {
  if (!state.placed) {
    if (state.carried < scattered.length) {
      await conversation(() => say('북카트', state.carried === 0 ? '열람실 책상 위에 흩어진 책들을 찾아 이곳에 모아 주세요.' : `아직 ${scattered.length - state.carried}권이 더 남았어요. 열람실 책상들을 살펴보세요.`));
      return;
    }
    state.placed = true; placeCartBooks(scattered.length); sfx('pick');
    giveKey('books');
    await conversation(() => say('북카트', '책을 모두 북카트에 꽂았어요! 이제 이 책들을 제자리에 꽂아 볼까요? (북카트에 다시 말 걸기)'));
    return;
  }
  if (done('sort')) { await conversation(() => say('북카트', '모든 책이 제자리를 찾았어요. 깔끔해요!')); return; }
  await conversation(async () => {
    const sq = DATA.sortQuiz;
    await say(sq.speaker, sq.intro);
    for (const b of scattered) {
      const opts = b.data.choices || pickOptions(b.data.answer);
      const choices = opts.map((code) => {
        const s = shelfData.find((x) => x.code === code);
        return { text: `${code} ${s ? s.name : ''}${s ? ` (${s.desc})` : ''}`, correct: code === b.data.answer, feedback: s ? `${code} ${s.name}에는 ${s.desc} 책이 있어요. 다시 골라 볼까요?` : undefined };
      });
      await ask(sq.speaker, fmt(sq.question, { title: b.data.title }), choices);
      if (b.data.explain) await say(sq.speaker, '⭕ ' + b.data.explain);
    }
    await say(sq.speaker, sq.done);
  });
  cartBooks.forEach((m) => (m.visible = false));
  giveKey('sort');
}
function pickOptions(answer) {
  // 정답 + 다른 서가 3개(무작위) → 번호순 정렬
  const others = shelfData.map((s) => s.code).filter((c) => c !== answer).sort(() => Math.random() - 0.5).slice(0, 3);
  return [answer, ...others].sort();
}

// 도서검색 PC 문제: 게임할 때마다 후보 중 1권을 무작위로 골라요
const CN = (() => {
  const c = DATA.callNumber, list = c.books && c.books.length ? c.books : [{ title: c.bookTitle, callNumber: c.callNumber, shelf: c.correctShelf }];
  const b = list[(Math.random() * list.length) | 0], v = { title: b.title, callNumber: b.callNumber, shelf: b.shelf, prefix: b.callNumber.slice(0, 3) };
  return { ...c, ...v, vars: v, correctShelf: b.shelf, lines: c.lines.map((l) => fmt(l, v)), found: fmt(c.found, v) };
})();
async function usePC() {
  const cn = CN;
  await conversation(async () => {
    for (const l of cn.lines) await say(cn.speaker, l);
    if (done('callno')) await say(cn.speaker, '(이미 찾은 책이에요!)');
  });
  if (!done('callno') && !state.callnoStarted) { state.callnoStarted = true; toast(`🔍 청구기호 ${cn.callNumber} → 맞는 서가를 찾아가요`, 3200); updateHUD(); }
}
async function checkShelf(s) {
  const cn = CN;
  await conversation(async () => {
    if (state.callnoStarted && !done('callno')) {
      if (s.code === cn.correctShelf) { sfx('right'); await say(`${s.code} ${s.name} 서가`, cn.found); giveKey('callno'); }
      else { state.mistakes++; sfx('wrong'); await say(`${s.code} ${s.name} 서가`, fmt(cn.wrong, { ...cn.vars, here: `${s.code} ${s.name}` })); }
      return;
    }
    await say(`${s.code} ${s.name} 서가`, `${s.desc} 분야의 책이 꽂혀 있어요.` + (!done('callno') && !state.callnoStarted ? `\n${cn.notYet}` : ''));
  });
}

// 퀴즈를 다 푼 NPC는 비밀의 방 문 앞까지 걸어가서 "뿅" 사라진 뒤, 비밀의 방 의자에 앉아 있어요
// 길찾기: 도서관을 0.4m 칸으로 나눠 가구·벽을 피해 가는 최단 경로(A*)를 한 번 계산해요
function findPath(sx, sz, tx, tz) {
  const C = 0.25, x0 = ROOM.minX, z0 = ROOM.minZ, W = Math.ceil((ROOM.maxX - x0) / C), H = Math.ceil((ROOM.maxZ - z0) / C), R = 0.28;
  const free = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const cx = x0 + (i + 0.5) * C, cz = z0 + (j + 0.5) * C;
    free[j * W + i] = colliders.some((c) => cx + R > c.minX && cx - R < c.maxX && cz + R > c.minZ && cz - R < c.maxZ) ? 0 : 1;
  }
  const idx = (x, z) => { const i = Math.min(W - 1, Math.max(0, Math.floor((x - x0) / C))), j = Math.min(H - 1, Math.max(0, Math.floor((z - z0) / C))); return j * W + i; };
  const nearestFree = (k) => { if (free[k]) return k; for (let r = 1; r < 6; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { const i = (k % W) + di, j = Math.floor(k / W) + dj; if (i >= 0 && j >= 0 && i < W && j < H && free[j * W + i]) return j * W + i; } return k; };
  const start = nearestFree(idx(sx, sz)), goal = nearestFree(idx(tx, tz));
  const g = new Float32Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1), open = [start];
  const hh = (k) => Math.hypot((k % W) - (goal % W), Math.floor(k / W) - Math.floor(goal / W));
  g[start] = 0; const f = new Float32Array(W * H).fill(Infinity); f[start] = hh(start);
  const closed = new Uint8Array(W * H);
  while (open.length) {
    let bi = 0; for (let q = 1; q < open.length; q++) if (f[open[q]] < f[open[bi]]) bi = q;
    const k = open[bi]; open[bi] = open[open.length - 1]; open.pop();
    if (k === goal) break; if (closed[k]) continue; closed[k] = 1;
    const ki = k % W, kj = Math.floor(k / W);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const i = ki + di, j = kj + dj; if (i < 0 || j < 0 || i >= W || j >= H) continue;
      const nk = j * W + i; if (!free[nk] || closed[nk]) continue;
      if (di && dj && (!free[kj * W + i] || !free[j * W + ki])) continue; // 모서리 비비지 않게
      const ng = g[k] + (di && dj ? 1.414 : 1);
      if (ng < g[nk]) { g[nk] = ng; f[nk] = ng + hh(nk); from[nk] = k; open.push(nk); }
    }
  }
  if (from[goal] < 0 && goal !== start) return null;
  const pts = []; for (let k = goal; k >= 0; k = from[k]) { pts.push({ x: x0 + ((k % W) + 0.5) * C, z: z0 + (Math.floor(k / W) + 0.5) * C }); if (k === start) break; }
  pts.reverse();
  // 경로 다듬기: 중간 점을 건너뛰어도 막히지 않으면 건너뜀 (지그재그 없이 자연스럽게)
  const clear = (a, b) => { const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.2); for (let q = 1; q < n; q++) { const x = a.x + ((b.x - a.x) * q) / n, z = a.z + ((b.z - a.z) * q) / n; if (!free[idx(x, z)]) return false; } return true; };
  const out = [pts[0]]; let a = 0;
  while (a < pts.length - 1) { let b = pts.length - 1; while (b > a + 1 && !clear(pts[a], pts[b])) b--; out.push(pts[b]); a = b; }
  out.push({ x: tx, z: tz });
  return out;
}
function npcLeave(n) {
  colliders.splice(colliders.indexOf(n.collider), 1);
  n.label.visible = false;
  // 들고 있던 자세(전화·과자)를 풀고 걷는 자세로
  n.arms.forEach((a, i) => { a.rotation.set(0, 0, 0); a.position.set(i ? 0.36 : -0.36, 1.0, 0); });
  const tx = DOOR.x, tz = DOOR.z + 0.9;
  n.leaving = { path: findPath(n.x, n.z, tx, tz), wp: 1, t: 0, phase: 0, yaw: n.g.rotation.y };
}
function updateLeaving(n, dt, t) {
  const lv = n.leaving; lv.t += dt;
  if (!lv.path) { if (lv.t > 0.6) { poof(n.x, n.z); sitInSecretRoom(n); } return; } // 길이 없으면 그 자리에서 뿅
  const target = lv.path[Math.min(lv.wp, lv.path.length - 1)];
  const dx = target.x - n.x, dz = target.z - n.z, d = Math.hypot(dx, dz), step = 2.0 * dt;
  if (d <= step) { n.x = target.x; n.z = target.z; lv.wp++; }
  else { n.x += (dx / d) * step; n.z += (dz / d) * step; }
  // 부드럽게 방향 돌기
  if (d > 0.01) { let diff = Math.atan2(dx, dz) - lv.yaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff)); lv.yaw += diff * Math.min(1, dt * 8); }
  n.g.position.set(n.x, floorH(n.x, n.z), n.z); n.g.rotation.y = lv.yaw;
  // 걷는 모션: 팔을 앞뒤로 흔들고 몸을 살짝 좌우로 (뛰지 않게)
  lv.phase += dt * 7; const sw = Math.sin(lv.phase);
  n.arms[0].rotation.x = sw * 0.5; n.arms[1].rotation.x = -sw * 0.5;
  n.body.rotation.z = sw * 0.03;
  if (lv.wp >= lv.path.length || lv.t > 60) { poof(n.x, n.z); n.body.rotation.z = 0; n.arms.forEach((a) => (a.rotation.x = 0)); sitInSecretRoom(n); } // 문 앞 도착 → 뿅!
}
// "뿅" 연기 효과
const poofs = [];
const poofTex = canvasTex(128, 128, (ctx) => { for (const [x, y, r] of [[64, 64, 40], [38, 70, 26], [90, 68, 26], [60, 40, 24], [70, 92, 22]]) { const gr = ctx.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); } });
function poof(x, z) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: poofTex, transparent: true, depthWrite: false }));
  sp.position.set(x, 1.0, z); sp.scale.setScalar(0.6); scene.add(sp); poofs.push({ sp, t: 0 }); sfx('pick');
}
function updatePoofs(dt) {
  for (let i = poofs.length - 1; i >= 0; i--) {
    const p = poofs[i]; p.t += dt; const k = p.t / 0.5;
    p.sp.scale.setScalar(0.6 + k * 1.4); p.sp.material.opacity = Math.max(0, 1 - k); p.sp.position.y = 1.0 + k * 0.3;
    if (k >= 1) { scene.remove(p.sp); poofs.splice(i, 1); }
  }
}
const _frustum = new THREE.Frustum(), _m4 = new THREE.Matrix4(), _v3 = new THREE.Vector3();
function inView(n) { // 플레이어 화면에 보이는지 (보이면 아직 순간이동하지 않아요)
  _m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _frustum.setFromProjectionMatrix(_m4);
  return _frustum.containsPoint(_v3.set(n.x, 1.2, n.z)) && Math.hypot(n.x - player.x, n.z - player.z) < 25;
}
function sitInSecretRoom(n) {
  const st = seats.find((s) => !s.taken && s.x > SECRET.minX && s.x < SECRET.maxX && s.z > SECRET.minZ && s.z < SECRET.maxZ);
  n.leaving = null;
  if (!st) { n.g.visible = false; n.gone = true; return; }
  st.taken = true; n.seated = true;
  n.x = st.x; n.z = st.z; n.baseYaw = st.yaw + Math.PI;   // 테이블 쪽을 보고 앉음
  n.g.position.set(st.x, -0.2, st.z); n.g.rotation.y = n.baseYaw;
  n.legs.rotation.x = Math.PI / 2; n.legs.position.set(0, 0.62, 0.28); // 다리를 앞으로 접어 앉은 자세
  n.label.visible = true;
}

async function talkBreaker(b) {
  const d = b.data;
  if (state.rulesDone.has(d.id)) { await conversation(() => say(d.name, '이제 규칙 잘 지키고 있어요! 😊')); return; }
  await conversation(async () => {
    await say(d.name, d.line);
    await ask('나', d.question, d.choices);
    await say(d.name, d.thanks);
  });
  state.rulesDone.add(d.id);
  b.npc.marker.visible = false;
  npcLeave(b.npc);
  if (state.rulesDone.size === breakers.length) giveKey('rules');
  else { toast(`🤫 규칙 지킴이 (${state.rulesDone.size}/${breakers.length})`); updateHUD(); }
}

// 2학년 선배의 우리 학교 문제: 게임할 때마다 후보 중에서 무작위로 골라요
const seniorSchoolQs = [...(DATA.senior.schoolPool || [])].sort(() => Math.random() - 0.5).slice(0, DATA.senior.schoolPoolPerGame || 1);
async function talkSenior() {
  const s = DATA.senior;
  if (done('senior')) { await conversation(() => say(s.name, s.done)); return; }
  await conversation(async () => {
    await say(s.name, s.intro);
    for (const q of [...s.questions, ...seniorSchoolQs]) await quiz(s.name, q);
    await say(s.name, s.done);
  });
  npcLeave(senior);
  giveKey('senior');
}

async function useBoard() {
  const b = DATA.board;
  await conversation(async () => {
    await say(b.name, done('board') ? b.posterLines.map((l) => '• ' + l).join('\n') : b.intro);
    if (done('board')) return;
    await say(b.name, b.posterLines.map((l) => '• ' + l).join('\n'));
    for (const q of b.questions) await quiz(b.name, q);
    await say(b.name, b.done);
  });
  if (!done('board')) giveKey('board');
}

async function useTeacherDoor() {
  const t = DATA.teacherDoor || { speaker: '전용 출입문', lines: ['여기는 사서 선생님과 도서부만 들어갈 수 있는 문이에요.'] };
  sfx('wrong');
  await conversation(async () => { for (const l of t.lines) await say(t.speaker, l); });
}

let doorAnim = 0;
async function useDoor() {
  const sr = DATA.secretRoom;
  if (state.keys.size < TOTAL_KEYS) { await conversation(() => say('비밀의 방', fmt(sr.doorLocked, { keys: state.keys.size }))); return; }
  sfx('door'); state.doorOpen = true; doorAnim = 0.0001;
  for (const d of DOORS) { colliders.splice(colliders.indexOf(d.collider), 1); d.sign.visible = false; }
  await conversation(() => say('비밀의 방', sr.doorOpen));
}

function openMessages() {
  const sr = DATA.secretRoom;
  state.readMessages = true;
  openPanel(sr.messageBoardTitle, (body) => {
    const notes = document.createElement('div'); notes.className = 'notes';
    for (const m of sr.messages) {
      const n = document.createElement('div'); n.className = 'note';
      n.textContent = m.text; const f = document.createElement('span'); f.className = 'from'; f.textContent = '- ' + m.from; n.appendChild(f);
      notes.appendChild(n);
    }
    const ev = document.createElement('div'); ev.className = 'events';
    ev.innerHTML = '<h3></h3><ul></ul>'; ev.querySelector('h3').textContent = sr.eventsTitle;
    for (const e of sr.events) { const li = document.createElement('li'); li.textContent = e; ev.querySelector('ul').appendChild(li); }
    body.append(notes, ev);
  });
}
function openBooks() {
  const sr = DATA.secretRoom;
  openPanel(sr.booksTitle, (body) => {
    const p = document.createElement('p'); p.textContent = sr.booksPrompt; p.style.margin = '0';
    const list = document.createElement('div'); list.className = 'book-list';
    sr.recommendedBooks.forEach((b, i) => {
      const c = document.createElement('button'); c.className = 'book-card';
      c.innerHTML = '<span class="cover"></span><span><b></b><small></small></span>';
      c.querySelector('.cover').style.background = recColors[i % 4];
      c.querySelector('b').textContent = b.title; c.querySelector('small').textContent = `${b.by} · ${b.why}`;
      c.onclick = () => {
        state.pickedBook = b.title; sfx('pick'); closePanel();
        recBookMeshes.forEach((m, j) => (m.visible = j !== i));
        toast(fmt(sr.picked, { title: b.title }), 3600);
      };
      list.appendChild(c);
    });
    body.append(p, list);
  });
}

async function runEnding() {
  const e = DATA.ending;
  await conversation(async () => {
    for (const l of e.lines) await say(e.speaker, fmt(l, { title: state.pickedBook }));
    for (const q of e.questions) await quiz(e.speaker, q);
    for (const l of e.finalLines) await say(e.speaker, fmt(l, { title: state.pickedBook }));
  });
  finishGame();
}

// ───────────────────────── 결과 인증 ─────────────────────────
function fnv1a(str) { let h = 0x811c9dc5; for (const ch of str) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193); } return h >>> 0; }
// 완료 코드: 접두어-월일-점수-걸린시간(분분초초)-확인문자6 (예: BSSM-1116-95-0312-QJLFWP)
// 걸린 시간도 코드에 들어가서, 운영진이 verify.html에서 시간 순위를 매길 수 있어요.
function makeCode(score, secs) {
  const d = new Date(), pad = (n) => String(n).padStart(2, '0');
  const mmdd = pad(d.getMonth() + 1) + pad(d.getDate());
  const mmss = pad(Math.min(99, Math.floor(secs / 60))) + pad(secs % 60);
  const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 글자(O,0,I,1) 제외
  let nonce = ''; for (let i = 0; i < 3; i++) nonce += ABC[(Math.random() * ABC.length) | 0];
  const prefix = DATA.meta.codePrefix || 'LIB';
  const raw = `${prefix}|${score}|${mmdd}|${mmss}|${nonce}`;
  let h = fnv1a(raw), chk = '';
  for (let i = 0; i < 3; i++) { chk += ABC[h % ABC.length]; h = Math.floor(h / ABC.length); }
  return `${prefix}-${mmdd}-${score}-${mmss}-${nonce}${chk}`;
}
// 이 기기 기록 순위: 이 브라우저에만 저장(이름·학번 없이 시간·점수·날짜만). 저장이 막혀 있어도 게임은 정상 진행.
const RANK_KEY = 'libgame_records_v1';
function loadRecords() { try { return JSON.parse(localStorage.getItem(RANK_KEY)) || []; } catch { return []; } }
function saveRecord(rec) {
  const list = loadRecords(); list.push(rec);
  list.sort((a, b) => b.score - a.score || a.secs - b.secs); // 점수 높은 순 → 같으면 빠른 순
  try { localStorage.setItem(RANK_KEY, JSON.stringify(list.slice(0, 100))); } catch { /* 저장 불가 */ }
  return list;
}
const fmtTime = (secs) => `${Math.floor(secs / 60)}분 ${String(secs % 60).padStart(2, '0')}초`;
function showRanking(list, rec) {
  const ol = $('rankList'); ol.innerHTML = '';
  const myRank = list.indexOf(rec) + 1;
  list.slice(0, 5).forEach((r, i) => {
    const li = document.createElement('li'); if (r === rec) li.className = 'me';
    const d = new Date(r.at), when = `${d.getMonth() + 1}/${d.getDate()}`;
    li.innerHTML = '<span class="rk"></span><span class="nm"></span><span class="sc"></span><span class="tm"></span>';
    li.children[0].textContent = `${i + 1}위`; li.children[1].textContent = (r.nick || '익명') + (r === rec ? ' (나)' : '');
    li.children[2].textContent = `${r.score}점`; li.children[3].textContent = fmtTime(r.secs);
    ol.appendChild(li);
  });
  $('rankMsg').textContent = myRank > 5 ? `이번 기록: ${list.length}개 중 ${myRank}위` : `이번 기록: ${list.length}개 중 ${myRank}위!`;
}
function finishGame() {
  if (state.finished) return;
  state.finished = true; state.endTime = performance.now();
  const secs = Math.round((state.endTime - state.startTime) / 1000);
  const sc = DATA.scoring;
  const score = Math.max(sc.minScore, sc.base - state.mistakes * sc.penaltyPerMistake) + (state.bonus || 0); // 보드게임 가산점 포함
  const code = makeCode(score, secs);
  $('hud').hidden = true; $('prompt').hidden = true; $('joy').hidden = true;
  $('resTitle').textContent = DATA.result.title;
  $('resScore').textContent = state.bonus ? `${score} (+${state.bonus})` : score;
  $('resTime').textContent = fmtTime(secs);
  const rec = { secs, score, at: Date.now(), nick: state.nick };
  showRanking(saveRecord(rec).map((r) => (r.at === rec.at && r.secs === secs ? rec : r)), rec);
  $('resMistakes').textContent = `${state.mistakes}회`;
  $('resCode').textContent = code;
  $('resPrivacy').textContent = DATA.result.privacyNote;
  const form = $('formBtn'); form.textContent = DATA.result.formButton;
  let url = DATA.meta.googleFormUrl;
  if (DATA.meta.googleFormCodeEntry) url += (url.includes('?') ? '&' : '?') + `usp=pp_url&${DATA.meta.googleFormCodeEntry}=${encodeURIComponent(`${score}점 ${String(Math.min(99, Math.floor(secs / 60))).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')} / ${state.nick} / ${code}`)}`;
  form.href = url;
  $('result').hidden = false;
  sfx('key');
}
$('copyBtn').onclick = async () => {
  const code = $('resCode').textContent;
  try { await navigator.clipboard.writeText(code); } catch {
    const r = document.createRange(); r.selectNodeContents($('resCode')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand('copy');
  }
  $('copyBtn').textContent = '복사됨 ✓'; setTimeout(() => ($('copyBtn').textContent = '복사'), 1500);
};
$('againBtn').onclick = () => location.reload();

// ───────────────────────── HUD ─────────────────────────
const keysEl = $('keys');
for (let i = 0; i < TOTAL_KEYS; i++) { const s = document.createElement('div'); s.className = 'key-slot'; s.textContent = '🔑'; keysEl.appendChild(s); }
$('missionsToggle').onclick = () => $('missions').classList.toggle('collapsed');
if (innerWidth < 640) $('missions').classList.add('collapsed');

function missionProgress(id) {
  if (id === 'books') return state.placed ? '' : `${state.carried}/${scattered.length}`;
  if (id === 'rules') return `${state.rulesDone.size}/${breakers.length}`;
  return '';
}
function updateHUD() {
  [...keysEl.children].forEach((s, i) => s.classList.toggle('on', i < state.keys.size));
  $('missionCount').textContent = `${state.keys.size}/${TOTAL_KEYS}`;
  const ol = $('missionList'); ol.innerHTML = '';
  for (const m of DATA.missions) {
    const li = document.createElement('li');
    const locked = m.id === 'sort' && !state.placed;
    li.className = done(m.id) ? 'done' : locked ? 'locked' : '';
    li.innerHTML = '<div class="t"><span class="i"></span><span class="n"></span><span class="prog"></span></div><div class="h"></div>';
    li.querySelector('.i').textContent = done(m.id) ? '✅' : locked ? '🔒' : m.icon;
    li.querySelector('.n').textContent = m.title;
    li.querySelector('.prog').textContent = done(m.id) ? '' : missionProgress(m.id);
    li.querySelector('.h').textContent = m.hint;
    ol.appendChild(li);
  }
  if (state.keys.size === TOTAL_KEYS) {
    const li = document.createElement('li'); li.className = 'final';
    const step = !state.doorOpen ? '맨 안쪽 신간도서 코너 옆, 비밀의 방 열기' : !state.pickedBook ? '비밀의 방에서 추천도서 고르기' : '대출·반납대에서 책 대출하기';
    li.innerHTML = '<div class="t"><span>🗝️</span><span class="n"></span></div>'; li.querySelector('.n').textContent = step;
    ol.appendChild(li);
  }
  // NPC 머리 위 ! 갱신
  for (const it of interactables) {
    const on = !!(it.marker && it.marker()) && (!it.enabled || it.enabled());
    if (it.npc) it.npc.marker.visible = on;
    if (it.markerObj) it.markerObj.sprite.visible = on;
  }
  scattered.forEach((b) => (b.marker.visible = !b.taken));
}

// ───────────────────────── 미니맵 ─────────────────────────
const mm = $('minimap'), mctx = mm.getContext('2d');
const MAP = { minX: ROOM.minX - 0.6, maxX: ROOM.maxX + 0.6, minZ: ROOM.minZ - 0.6, maxZ: HALL.maxZ + 0.4 };
function drawMinimap() {
  const W = mm.width, H = mm.height, pad = 8;
  const sx = (W - pad * 2) / (MAP.maxX - MAP.minX), sz = (H - pad * 2) / (MAP.maxZ - MAP.minZ);
  const P = (x, z) => [pad + (x - MAP.minX) * sx, pad + (z - MAP.minZ) * sz];
  mctx.clearRect(0, 0, W, H);
  const rect = (x0, z0, x1, z1, fill) => { const [a, b] = P(x0, z0), [c, d] = P(x1, z1); mctx.fillStyle = fill; mctx.fillRect(a, b, c - a, d - b); };
  rect(HALL.minX, HALL.minZ, HALL.maxX, HALL.maxZ, '#efece4');
  rect(ROOM.minX, ROOM.minZ, ROOM.maxX, ROOM.maxZ, '#ead9bb');
  rect(PLATFORM.minX, PLATFORM.minZ, PLATFORM.maxX, PLATFORM.maxZ, '#e0cba6');
  rect(SECRET.minX, SECRET.minZ, SECRET.maxX, SECRET.maxZ, state.doorOpen ? '#f6dc94' : '#cbbd9f');
  for (const d of DOORS) rect(d.x - d.w / 2, d.z - 0.2, d.x + d.w / 2, d.z + 0.2, state.doorOpen ? '#f6dc94' : '#6e4a2c');
  rect(ROOM.minX, ROOM.maxZ - 0.15, ENTRY.x0, ROOM.maxZ + 0.15, '#8fb3c2'); rect(ENTRY.x1, ROOM.maxZ - 0.15, ROOM.maxX, ROOM.maxZ + 0.15, '#8fb3c2');
  for (const c of colliders) {
    if (c.id === 'wall' || c.id === 'door') continue;
    rect(c.minX, c.minZ, c.maxX, c.maxZ, c.id === 'shelf' ? '#b98a5c' : '#cdb48b');
  }
  // 목표 지점
  const t = performance.now() / 300;
  for (const it of interactables) {
    if (!(it.marker && it.marker()) || (it.enabled && !it.enabled())) continue;
    const [x, y] = P(it.x, it.z);
    mctx.fillStyle = '#f2b631'; mctx.beginPath(); mctx.arc(x, y, 4 + Math.sin(t) * 1.2, 0, 7); mctx.fill();
    mctx.strokeStyle = '#2c2a26'; mctx.lineWidth = 1.2; mctx.stroke();
  }
  for (const b of scattered) if (!b.taken) { const [x, y] = P(b.x, b.z); mctx.fillStyle = '#f2b631'; mctx.beginPath(); mctx.arc(x, y, 3, 0, 7); mctx.fill(); }
  // 플레이어
  const [px, py] = P(player.x, player.z);
  mctx.save(); mctx.translate(px, py); mctx.rotate(-player.yaw);
  mctx.fillStyle = '#d9534f'; mctx.beginPath(); mctx.moveTo(0, -7); mctx.lineTo(5, 5); mctx.lineTo(0, 2.5); mctx.lineTo(-5, 5); mctx.closePath(); mctx.fill();
  mctx.restore();
}

// ───────────────────────── 입력 ─────────────────────────
const input = { keys: new Set(), locked: true, joy: { x: 0, y: 0 } };
addEventListener('keydown', (e) => {
  if (!state.started) return;
  const k = e.key.toLowerCase();
  if (!$('panel').hidden) { if (k === 'escape') closePanel(); return; }
  if (busy) {
    if (!e.repeat && [' ', 'enter', 'e'].includes(k)) { e.preventDefault(); advance(); }
    const n = parseInt(k, 10);
    if (n >= 1 && n <= 9) { const btn = ui.choices.children[n - 1]; if (btn && !btn.disabled) btn.click(); }
    return;
  }
  if (!e.repeat && [' ', 'enter', 'e'].includes(k)) { e.preventDefault(); interact(); return; }
  input.keys.add(e.code);
});
addEventListener('keyup', (e) => input.keys.delete(e.code));
addEventListener('blur', () => input.keys.clear());

// 드래그로 둘러보기
const canvas = renderer.domElement;
let look = null;
canvas.addEventListener('pointerdown', (e) => { if (!state.started || busy) return; look = { id: e.pointerId, x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!look || e.pointerId !== look.id || busy) return;
  const s = e.pointerType === 'touch' ? 0.006 : 0.0045;
  player.yaw -= (e.clientX - look.x) * s; player.pitch -= (e.clientY - look.y) * s;
  player.pitch = Math.max(-1.1, Math.min(1.0, player.pitch));
  look.x = e.clientX; look.y = e.clientY;
});
const endLook = (e) => { if (look && e.pointerId === look.id) look = null; };
canvas.addEventListener('pointerup', endLook); canvas.addEventListener('pointercancel', endLook);

// 터치 조이스틱
const joy = $('joy'), knob = $('joyKnob');
let joyId = null;
joy.addEventListener('pointerdown', (e) => { joyId = e.pointerId; joy.setPointerCapture(e.pointerId); moveJoy(e); });
joy.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) moveJoy(e); });
const endJoy = (e) => { if (e.pointerId !== joyId) return; joyId = null; input.joy.x = input.joy.y = 0; knob.style.transform = ''; };
joy.addEventListener('pointerup', endJoy); joy.addEventListener('pointercancel', endJoy);
function moveJoy(e) {
  const r = joy.getBoundingClientRect(), R = r.width / 2;
  let dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R);
  const len = Math.hypot(dx, dy), max = R - 10;
  if (len > max) { dx *= max / len; dy *= max / len; }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  input.joy.x = dx / max; input.joy.y = dy / max;
}

$('prompt').onclick = () => interact();

// ───────────────────────── 상호작용 판정 ─────────────────────────
let current = null;
function distTo(it) {
  if (it.rect) {
    const cx = Math.max(it.rect.minX, Math.min(player.x, it.rect.maxX)), cz = Math.max(it.rect.minZ, Math.min(player.z, it.rect.maxZ));
    return { d: Math.hypot(player.x - cx, player.z - cz), tx: cx, tz: cz };
  }
  return { d: Math.hypot(player.x - it.x, player.z - it.z), tx: it.x, tz: it.z };
}
function findTarget() {
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  let best = null, bestScore = Infinity;
  for (const it of interactables) {
    if (it.enabled && !it.enabled()) continue;
    const { d, tx, tz } = distTo(it);
    if (d > it.radius) continue;
    const dx = tx - player.x, dz = tz - player.z, len = Math.hypot(dx, dz) || 1;
    const dot = (dx * fx + dz * fz) / len;
    if (dot < 0.35 && d > 0.9) continue;
    const score = d * (1.6 - dot) - (it.npc || it.obj ? 0.4 : 0) + (it.seat ? 0.6 : 0); // 사람·책 우선, 의자는 나중
    if (score < bestScore) { bestScore = score; best = it; }
  }
  return best;
}
// 앉기 / 일어나기
function sitDown(seat) {
  state.sitting = { seat, px: player.x, pz: player.z };
  player.x = seat.x; player.z = seat.z; player.yaw = seat.yaw; player.pitch = -0.05;
  input.keys.clear(); sfx('talk');
}
function lieDown() {
  const st = state.sitting; st.lying = true;
  player.yaw = st.seat.lieYaw; player.pitch = 0.3; // 비스듬히 누워 바깥쪽 천장을 봄
  sfx('talk');
}
function standUp() {
  if (!state.sitting) return;
  player.x = state.sitting.px; player.z = state.sitting.pz; state.sitting = null; sfx('talk');
  player.pitch = -0.05; // 일어나면 시선을 다시 정면으로 (천장을 계속 보지 않게)
}
function interact() {
  if (!state.started || busy || state.finished) return;
  if (state.sitting) { if (state.sitting.seat.canLie && !state.sitting.lying) lieDown(); else standUp(); return; }
  const it = current;
  if (it) it.run();
}
function updatePrompt() {
  const p = $('prompt');
  if (busy || state.finished) { p.hidden = true; current = null; return; }
  current = state.sitting ? { label: () => (state.sitting.seat.canLie && !state.sitting.lying ? '눕기 (이동하면 일어나요)' : '일어나기') } : findTarget();
  if (!current) { p.hidden = true; return; }
  const text = current.label();
  if (p.dataset.text !== text || p.hidden) {
    p.dataset.text = text;
    p.innerHTML = IS_TOUCH ? '' : '<kbd>E</kbd>';
    p.append(document.createTextNode((IS_TOUCH ? '👆 ' : '') + text));
    p.hidden = false;
  }
}

// ───────────────────────── 이동 / 충돌 ─────────────────────────
function blocked(x, z) {
  const r = player.r;
  for (const c of colliders) if (x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ) return true;
  return false;
}
function move(dt) {
  if (input.locked) return;
  const k = input.keys;
  if (state.sitting) { // 앉아 있을 때 이동 키를 누르면 일어나요 (둘러보기는 그대로)
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown'].some((c) => k.has(c)) || Math.hypot(input.joy.x, input.joy.y) > 0.3) standUp();
    return;
  }
  let f = 0, s = 0;
  if (k.has('KeyW') || k.has('ArrowUp')) f += 1;
  if (k.has('KeyS') || k.has('ArrowDown')) f -= 1;
  if (k.has('KeyD')) s += 1;
  if (k.has('KeyA')) s -= 1;
  if (k.has('ArrowLeft')) player.yaw += 2.2 * dt;
  if (k.has('ArrowRight')) player.yaw -= 2.2 * dt;
  f -= input.joy.y; s += input.joy.x;
  const len = Math.hypot(f, s);
  if (len > 1) { f /= len; s /= len; }
  if (len < 0.05) return;
  const speed = (k.has('ShiftLeft') || k.has('ShiftRight') ? 6.2 : 4.2) * dt;
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw), rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
  const dx = (fx * f + rx * s) * speed, dz = (fz * f + rz * s) * speed;
  if (!blocked(player.x + dx, player.z)) player.x += dx;
  if (!blocked(player.x, player.z + dz)) player.z += dz;
  player.bob += Math.min(len, 1) * dt * 9;
}

// ───────────────────────── 메인 루프 ─────────────────────────
let lastT = performance.now(), elapsed = 0;
let hudTick = 0;
function frame() {
  const now = performance.now(); const dt = Math.min((now - lastT) / 1000, 0.05); lastT = now; elapsed += dt; const t = elapsed;
  if (state.started && !state.finished) move(dt);
  player.y += (floorH(player.x, player.z) - player.y) * Math.min(1, dt * 12);
  const eyeTarget = state.sitting ? state.sitting.seat.h + (state.sitting.lying ? 0.22 : 0.75) : 1.6; // 앉으면 낮아지고, 누우면 더 낮아져요
  player.eye = (player.eye ?? 1.6) + (eyeTarget - (player.eye ?? 1.6)) * Math.min(1, dt * 8);
  camera.position.set(player.x, player.eye + player.y + (state.sitting ? 0 : Math.sin(player.bob) * 0.03), player.z);
  if (!state.started) { player.yaw0 ??= player.yaw; player.yaw = player.yaw0 + Math.sin(t * 0.16) * 0.28; } // 시작 전: 천천히 둘러보기
  camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');

  // NPC: 가까우면 플레이어를 바라봄, ! 표시 둥실둥실
  for (const n of npcs) {
    if (n.gone) continue;
    if (n.leaving) { updateLeaving(n, dt, t); continue; }
    const d = Math.hypot(player.x - n.x, player.z - n.z);
    const target = d < 4.5 ? Math.atan2(player.x - n.x, player.z - n.z) : n.baseYaw;
    let diff = target - n.g.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    n.g.rotation.y += diff * Math.min(1, dt * 5);
    n.marker.position.y = 2.6 + Math.sin(t * 3 + n.x) * 0.07;
    n.body.position.y = 0.98 + Math.sin(t * 2 + n.z) * 0.012; // 숨쉬기
  }
  for (const b of scattered) if (!b.taken) { b.cover.material.emissiveIntensity = 0.25 + Math.sin(t * 4) * 0.18; b.marker.position.y = 0.6 + Math.sin(t * 3 + b.x) * 0.06; }
  for (const it of interactables) if (it.markerObj) it.markerObj.sprite.position.y = it.markerObj.pos.y + Math.sin(t * 3 + it.x) * 0.07;

  for (const d of autoDoors) updateAutoDoor(d, dt);
  updatePoofs(dt);
  // 문 열림 애니메이션
  if (doorAnim > 0 && doorAnim < 1) {
    doorAnim = Math.min(1, doorAnim + dt * 0.8);
    const e = 1 - Math.pow(1 - doorAnim, 3);
    for (const d of DOORS) d.group.position.x = d.x + d.slide * (d.w + 0.1) * e;
    if (doorAnim >= 1) keyHoles.forEach((h) => (h.visible = false));
    secretLight.intensity = 22 * e;
    fairy.forEach((f, i) => (f.material.emissiveIntensity = e * (0.6 + 0.4 * Math.sin(t * 3 + i))));
  } else if (state.doorOpen) fairy.forEach((f, i) => (f.material.emissiveIntensity = 0.6 + 0.4 * Math.sin(t * 3 + i)));

  if (state.started) {
    updatePrompt();
    hudTick += dt;
    if (hudTick > 0.1) {
      hudTick = 0; drawMinimap();
      if (!state.finished) { const s = Math.floor((performance.now() - state.startTime) / 1000); $('timer').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
    }
  }
  renderer.render(scene, window.__topCam || camera);
  requestAnimationFrame(frame);
}
updateHUD();
requestAnimationFrame(frame);

// ───────────────────────── 시작 ─────────────────────────
const startBtn = $('startBtn');
startBtn.disabled = false; startBtn.textContent = '다음';
const nickInput = $('nickInput');
try { nickInput.value = localStorage.getItem('libgame_nick') || ''; } catch { /* 저장 불가 */ }
const showStep = (id) => { for (const k of ['stepNick', 'stepHow']) $(k).hidden = k !== id; };
const nickCount = () => { $('nickCount').textContent = nickInput.value.length; };
nickCount(); nickInput.addEventListener('input', () => { nickCount(); nickInput.classList.remove('shake'); });
nickInput.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') startBtn.click(); });
startBtn.onclick = () => {
  const nick = nickInput.value.replace(/[\/\t\n]/g, ' ').trim().slice(0, 10);
  if (!nick) { nickInput.classList.remove('shake'); void nickInput.offsetWidth; nickInput.classList.add('shake'); nickInput.focus(); return; }
  state.nick = nick; nickInput.blur();
  try { localStorage.setItem('libgame_nick', nick); } catch { /* 저장 불가 */ }
  $('howNick').textContent = nick; sfx('pick'); showStep('stepHow');
};
$('nickBack').onclick = () => { showStep('stepNick'); nickInput.focus(); };
setTimeout(() => nickInput.focus(), 50);
$('playBtn').onclick = async () => {
  if (player.yaw0 !== undefined) player.yaw = player.yaw0;
  $('start').hidden = true; $('hud').hidden = false; $('joy').hidden = !IS_TOUCH;
  state.started = true; state.startTime = performance.now();
  sfx('pick');
  await conversation(async () => { for (const l of DATA.intro.lines) await say(DATA.intro.speaker, l); });
  updateHUD();
};

// 테스트·디버그용 (브라우저 콘솔에서 사용 가능)
window.__game = { state, player, interactables, DATA, finishGame, scene, THREE, ROOM, HALL, autoDoors, ZC, XC, colliders, npcs, findPath, DOOR };
