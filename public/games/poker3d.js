// Giacon Poker — mesa 3D em primeira pessoa (Three.js).
// Recebe o mesmo estado da mesa 2D e só desenha: nenhuma regra do jogo mora aqui.
import * as THREE from '/vendor/three/three.module.min.js';

const RK = '23456789TJQKA', SU = ['♠', '♥', '♦', '♣'];
const fmt = n => Number(n || 0).toLocaleString('pt-BR');
const A = 3.1, B = 1.85;                 // raios do feltro (elipse)
const ANG = [90, 150, 210, 270, 330, 30]; // lugar 0 = você, de frente para a câmera
const COLORS = [0x2f6fd6, 0xd6492f, 0x8a3fd6, 0x2fa86b, 0xd69a2f, 0xd63f8a];
const CW = 0.36, CH = 0.5;                // tamanho da carta

let renderer, scene, camera, root, holder, lastS = null, yaw = 0, pitch = 0, raf = 0;
const seats = [], board = [], texCache = new Map();
let potStack, potLabel, dealerBtn, myCards = [];

// ---------- texturas ----------
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function cardTex(c) {
  const key = c < 0 ? 'back' : 'c' + c;
  if (texCache.has(key)) return texCache.get(key);
  const t = canvasTex(256, 356, (g, w, h) => {
    if (c < 0) {
      g.fillStyle = '#fff'; rr(g, 0, 0, w, h, 22); g.fill();
      g.fillStyle = '#7a1d2a'; rr(g, 12, 12, w - 24, h - 24, 14); g.fill();
      g.strokeStyle = '#a8384a'; g.lineWidth = 6;
      for (let i = -h; i < w + h; i += 22) { g.beginPath(); g.moveTo(i, 12); g.lineTo(i + h, h); g.stroke(); }
      g.fillStyle = '#f5c518'; g.font = 'bold 64px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('G', w / 2, h / 2);
      return;
    }
    const s = c & 3, red = s === 1 || s === 2, r = RK[c >> 2] === 'T' ? '10' : RK[c >> 2];
    g.fillStyle = '#fbfbf7'; rr(g, 0, 0, w, h, 22); g.fill();
    g.fillStyle = red ? '#d11a2a' : '#111';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 92px sans-serif'; g.fillText(r, 66, 70);
    g.font = '78px sans-serif'; g.fillText(SU[s], 66, 156);
    g.font = '170px sans-serif'; g.fillText(SU[s], w / 2 + 22, h / 2 + 60);
  });
  texCache.set(key, t); return t;
}
function labelTex(lines, mode) {
  return canvasTex(512, 200, (g, w, h) => {
    const border = mode === 'turn' ? '#f5c518' : mode === 'win' ? '#2ecc71' : '#2a3550';
    g.fillStyle = mode === 'fold' ? 'rgba(14,20,36,.55)' : 'rgba(14,20,36,.92)'; rr(g, 6, 6, w - 12, h - 12, 36); g.fill();
    g.lineWidth = 10; g.strokeStyle = border; rr(g, 6, 6, w - 12, h - 12, 36); g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = mode === 'fold' ? '#8890a6' : '#eef2fb'; g.font = 'bold 50px sans-serif'; g.fillText(lines[0], w / 2, 52);
    g.fillStyle = mode === 'fold' ? '#8a7a45' : '#f5c518'; g.font = 'bold 54px sans-serif'; g.fillText(lines[1], w / 2, 108);
    g.fillStyle = '#9fd3ff'; g.font = 'bold 36px sans-serif'; g.fillText(lines[2] || '', w / 2, 160);
  });
}
function textSprite(scale) {
  const m = new THREE.SpriteMaterial({ transparent: true, depthWrite: false });
  const s = new THREE.Sprite(m); s.scale.set(scale * 2.56, scale, 1); s.renderOrder = 5; return s;
}
function setSprite(s, tex) { if (s.material.map) s.material.map.dispose(); s.material.map = tex; s.material.needsUpdate = true; }

// ---------- peças ----------
const cardGeo = new THREE.PlaneGeometry(CW, CH);
function cardMesh() {
  const m = new THREE.Mesh(cardGeo, new THREE.MeshStandardMaterial({ map: cardTex(-1), roughness: 0.55, side: THREE.DoubleSide }));
  m.rotation.x = -Math.PI / 2; m.castShadow = true; return m;
}
function setCard(m, c, hi) {
  m.material.map = cardTex(c); m.material.emissive = new THREE.Color(hi ? 0x1f9e55 : 0x000000);
  m.material.emissiveIntensity = hi ? 0.55 : 0; m.material.needsUpdate = true;
}
const chipGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.024, 24);
const chipMats = [0xe0464e, 0x2f6fd6, 0x2fa86b, 0x222222, 0xf5c518].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0.1 }));
function chipStack() { const g = new THREE.Group(); g.userData.n = -1; return g; }
function setStack(g, amount) {
  const n = amount > 0 ? Math.min(14, Math.max(1, Math.round(Math.log10(amount) * 3.2 - 4))) : 0;
  if (g.userData.n === n) return; g.userData.n = n;
  while (g.children.length) g.remove(g.children[0]);
  for (let i = 0; i < n; i++) {
    const c = new THREE.Mesh(chipGeo, chipMats[(i + (amount % 5)) % chipMats.length]);
    c.position.set((i % 3 === 2 ? 0.09 : 0) + (Math.random() - .5) * 0.01, 0.012 + 0.025 * (i % 3 === 2 ? 0 : i - Math.floor(i / 3)), (Math.random() - .5) * 0.01);
    c.castShadow = true; g.add(c);
  }
}
function seatPos(k, r) { const a = ANG[k] * Math.PI / 180; return new THREE.Vector3(Math.cos(a) * A * r, 0, Math.sin(a) * B * r); }

function avatar(color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xe7b98f, roughness: 0.7 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.45, 6, 16), mat); body.position.y = 0.2; body.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 16), skin); head.position.y = 0.82; head.castShadow = true;
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.21, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2.2), new THREE.MeshStandardMaterial({ color: 0x2b1d14, roughness: 0.8 }));
  hair.position.y = 0.86;
  const chair = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.12), new THREE.MeshStandardMaterial({ color: 0x3a1410, roughness: 0.8 }));
  chair.position.set(0, 0.15, 0.32);
  g.add(chair, body, head, hair); g.userData.mats = [mat, skin]; return g;
}

// ---------- cena ----------
function build(el) {
  holder = el;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  el.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x12081c, 7, 16);
  camera = new THREE.PerspectiveCamera(58, 1, 0.05, 50);

  scene.add(new THREE.HemisphereLight(0xffd9f0, 0x160822, 0.55));
  const lamp = new THREE.SpotLight(0xfff1d6, 60, 14, 0.75, 0.45, 1.6);
  lamp.position.set(0, 5.2, 0); lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.bias = -0.0005;
  scene.add(lamp, lamp.target);
  [[0xff2fa0, -6, 2.5, -5], [0x38c6ff, 6, 2.5, -5], [0xffd54a, 0, 3, -7]].forEach(([c, x, y, z]) => { const p = new THREE.PointLight(c, 8, 12); p.position.set(x, y, z); scene.add(p); });

  root = new THREE.Group(); scene.add(root);
  // chão e fundo de cassino
  const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 48), new THREE.MeshStandardMaterial({ color: 0x2a0d24, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.95; floor.receiveShadow = true; root.add(floor);
  const bulbs = new THREE.Group();
  for (let i = 0; i < 46; i++) {
    const a = Math.PI * (0.15 + 0.7 * (i / 45)) + Math.PI, r = 9 + (i % 3);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.06 + (i % 4) * 0.02, 8, 8), new THREE.MeshBasicMaterial({ color: [0xff2fa0, 0xffd54a, 0x38c6ff, 0xc86bff][i % 4] }));
    b.position.set(Math.cos(a) * r, 0.5 + (i * 37 % 30) / 10, Math.sin(a) * r); b.userData.ph = i; bulbs.add(b);
  }
  root.add(bulbs); root.userData.bulbs = bulbs;

  // mesa: madeira, borda dourada, feltro
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.86, 0.9, 64), new THREE.MeshStandardMaterial({ color: 0x24100a, roughness: 0.7 }));
  base.scale.set(A + 0.38, 1, B + 0.38); base.position.y = -0.47; base.castShadow = true; base.receiveShadow = true; root.add(base);
  // borda: tubo seguindo a elipse (espessura constante, sem esticar)
  class Ellipse extends THREE.Curve { constructor(a, b, y) { super(); this.a = a; this.b = b; this.y = y; } getPoint(t, o = new THREE.Vector3()) { const q = t * Math.PI * 2; return o.set(Math.cos(q) * this.a, this.y, Math.sin(q) * this.b); } }
  const rail = new THREE.Mesh(new THREE.TubeGeometry(new Ellipse(A + 0.16, B + 0.16, 0.05), 160, 0.17, 16, true), new THREE.MeshStandardMaterial({ color: 0x4a1d10, roughness: 0.45 }));
  rail.castShadow = true; rail.receiveShadow = true; root.add(rail);
  const brass = new THREE.Mesh(new THREE.TubeGeometry(new Ellipse(A - 0.01, B - 0.01, 0.012), 160, 0.022, 8, true), new THREE.MeshStandardMaterial({ color: 0xd9a93a, metalness: 0.8, roughness: 0.3 }));
  root.add(brass);
  const feltTex = canvasTex(1024, 640, (g, w, h) => {
    const grd = g.createRadialGradient(w / 2, h * 0.42, 40, w / 2, h / 2, w * 0.6);
    grd.addColorStop(0, '#2fa25e'); grd.addColorStop(0.55, '#177040'); grd.addColorStop(1, '#0b3d22');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,215,120,.22)'; g.lineWidth = 6; g.beginPath(); g.ellipse(w / 2, h / 2, w * 0.43, h * 0.4, 0, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(255,225,150,.18)'; g.font = 'bold 44px sans-serif'; g.textAlign = 'center'; g.fillText('♠ GIACON PLAY ♥', w / 2, h * 0.8);
  });
  const felt = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshStandardMaterial({ map: feltTex, roughness: 0.95 }));
  felt.rotation.x = -Math.PI / 2; felt.scale.set(A, B, 1); felt.receiveShadow = true; root.add(felt);

  // lugares
  for (let k = 0; k < 6; k++) {
    const s = { k };
    s.avatar = k === 0 ? null : avatar(COLORS[k]);
    if (s.avatar) { const p = seatPos(k, 1.3); s.avatar.position.set(p.x, -0.25, p.z); s.avatar.lookAt(0, -0.25, 0); root.add(s.avatar); }
    s.label = textSprite(0.5); const lp = seatPos(k, k === 0 ? 0.9 : 1.32); s.label.position.set(lp.x, k === 0 ? 0.08 : 1.35, lp.z);
    if (k === 0) { s.label.scale.set(0.9, 0.35, 1); s.label.position.y = 0.32; }
    root.add(s.label);
    s.cards = [cardMesh(), cardMesh()];
    s.cards.forEach((c, i) => {
      if (k === 0) return; const p = seatPos(k, 0.8); c.position.set(p.x + (i - 0.5) * 0.2, 0.004 + i * 0.002, p.z); c.rotation.z = -(ANG[k] - 90) * Math.PI / 180 + (i - 0.5) * 0.15; c.scale.setScalar(0.85); root.add(c);
    });
    s.bet = chipStack(); const bp = seatPos(k, 0.58); s.bet.position.set(bp.x, 0, bp.z); root.add(s.bet);
    s.ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 40), new THREE.MeshBasicMaterial({ color: 0xf5c518, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
    s.ring.rotation.x = -Math.PI / 2; const rp = seatPos(k, 1.3); s.ring.position.set(rp.x, -0.93, rp.z); s.ring.visible = false; root.add(s.ring);
    seats.push(s);
  }
  // suas cartas: levantadas na sua frente, viradas para você
  myCards = [cardMesh(), cardMesh()];
  myCards.forEach(c => { c.scale.setScalar(0.78); c.renderOrder = 10; c.material.depthTest = false; root.add(c); });
  // cartas da mesa um pouco acima do feltro, para a carta inclinada não entrar nele
  for (let i = 0; i < 5; i++) { const c = cardMesh(); c.scale.setScalar(1.45); c.position.set((i - 2) * (CW * 1.45 + 0.07), 0.17, -0.2); c.rotation.x = -Math.PI / 2 + 0.42; c.visible = false; root.add(c); board.push(c); }
  potStack = chipStack(); potStack.position.set(0, 0, 0.62); root.add(potStack);
  potLabel = textSprite(0.28); potLabel.position.set(0, 0.62, -0.75); root.add(potLabel);
  dealerBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.03, 28), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 }));
  dealerBtn.castShadow = true; root.add(dealerBtn);
  const dTex = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#111'; g.font = 'bold 90px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('D', w / 2, h / 2 + 6); });
  dealerBtn.material = [new THREE.MeshStandardMaterial({ color: 0xdddddd }), new THREE.MeshStandardMaterial({ map: dTex }), new THREE.MeshStandardMaterial({ color: 0xdddddd })];

  // olhar em volta arrastando o dedo / mouse
  let drag = null;
  el.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, yaw, pitch }; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', e => { if (!drag) return; yaw = Math.max(-0.9, Math.min(0.9, drag.yaw - (e.clientX - drag.x) * 0.005)); pitch = Math.max(-0.25, Math.min(0.35, drag.pitch - (e.clientY - drag.y) * 0.004)); });
  const end = () => { drag = null; }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('dblclick', () => { yaw = 0; pitch = 0; });
  new ResizeObserver(resize).observe(el); resize();
}
function resize() { if (!renderer) return; const w = holder.clientWidth, h = holder.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w / h < 0.9 ? 84 : 56; camera.updateProjectionMatrix(); }

function frame(t) {
  raf = requestAnimationFrame(frame);
  // câmera na altura dos olhos, sentado no seu lugar
  const portrait = camera.aspect < 0.9;
  const eye = portrait ? new THREE.Vector3(0, 2.15, B + 2.35) : new THREE.Vector3(0, 1.55, B + 1.55);
  camera.position.copy(eye);
  const look = new THREE.Vector3(Math.sin(yaw) * 3.5, (portrait ? -0.55 : -0.35) + pitch * 3, eye.z - Math.cos(yaw) * 4);
  camera.lookAt(look);
  // suas cartas ficam "na sua mão", logo abaixo da câmera, viradas para você
  const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  camera.getWorldDirection(fwd); right.crossVectors(fwd, camera.up).normalize(); up.crossVectors(right, fwd).normalize();
  myCards.forEach((c, i) => {
    // encaixa as cartas na parte de baixo da tela, inteiras, em qualquer formato de tela
    const d = portrait ? 1.25 : 1.45;
    const halfH = d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const cardHalf = CH * c.scale.y * 0.5;
    c.position.copy(eye).addScaledVector(fwd, d).addScaledVector(up, -(halfH - cardHalf - halfH * 0.06)).addScaledVector(right, (i - 0.5) * 0.26 + (portrait ? 0 : 0.0));
    c.quaternion.copy(camera.quaternion);
    c.rotateX(-0.55); c.rotateZ((i - 0.5) * -0.2);
  });
  const bulbs = root.userData.bulbs.children;
  for (const b of bulbs) b.material.color.setHSL(((b.userData.ph * 0.13) + t * 0.00005) % 1, 0.9, 0.45 + 0.25 * Math.sin(t * 0.003 + b.userData.ph));
  seats.forEach(s => { if (s.ring.visible) s.ring.material.opacity = 0.55 + 0.4 * Math.sin(t * 0.008); });
  renderer.render(scene, camera);
}

// ---------- atualiza com o estado do jogo ----------
function update(S) {
  if (!renderer || !S) return; lastS = S;
  const off = Math.max(0, S.you), hi = new Set(S.hi || []);
  for (let k = 0; k < 6; k++) {
    const i = (k + off) % 6, p = S.seats[i], s = seats[k];
    const mode = !p ? 'fold' : p.win ? 'win' : S.turn === i ? 'turn' : p.folded ? 'fold' : '';
    const key = p ? [p.name, p.chips, p.last, p.hand, mode, p.fav].join('|') : 'empty';
    if (s.labelKey !== key) {
      s.labelKey = key;
      setSprite(s.label, labelTex(p ? [(p.fav ? '★ ' : '') + (i === S.you ? 'Você' : p.name) + (p.off ? ' (saiu)' : ''), fmt(p.chips), p.hand || p.last] : ['Lugar livre', '', ''], mode));
    }
    if (s.avatar) {
      s.avatar.visible = !!p;
      s.avatar.userData.mats.forEach(m => { m.transparent = true; m.opacity = p && p.folded ? 0.35 : 1; });
    }
    s.ring.visible = S.turn === i && k !== 0;
    if (k === 0) s.label.visible = false;
    if (k === 0) {
      const mine = p && p.hole ? p.hole : [];
      myCards.forEach((c, j) => { c.visible = mine.length === 2; if (mine[j] !== undefined) setCard(c, mine[j], hi.has(mine[j])); });
    } else {
      const h = p && p.inHand && !p.folded ? p.hole : [];
      s.cards.forEach((c, j) => {
        c.visible = h.length === 2; if (!c.visible) return;
        setCard(c, h[j], hi.has(h[j]));
        // na abertura as cartas viram para cima, de frente para você
        c.rotation.x = -Math.PI / 2; c.position.y = 0.004 + j * 0.002;
      });
    }
    setStack(s.bet, p ? p.bet : 0);
  }
  board.forEach((c, j) => { const v = S.board[j]; c.visible = v !== undefined; if (c.visible) setCard(c, v, hi.has(v)); });
  const betSum = S.seats.reduce((a, p) => a + (p ? p.bet : 0), 0);
  setStack(potStack, S.pot - betSum);
  setSprite(potLabel, canvasTex(512, 200, (g, w, h) => { g.fillStyle = 'rgba(0,0,0,.55)'; rr(g, 30, 40, w - 60, 120, 60); g.fill(); g.fillStyle = '#f5c518'; g.font = 'bold 72px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Pote ' + fmt(S.pot), w / 2, 102); }));
  const dk = (S.dealer - off + 6) % 6;
  if (S.dealer >= 0) { const p = seatPos(dk, 0.74), q = seatPos((dk + 1) % 6, 0.74); dealerBtn.position.set(p.x * 0.75 + q.x * 0.25, 0.016, p.z * 0.75 + q.z * 0.25); dealerBtn.visible = true; } else dealerBtn.visible = false;
}

function supported() { try { const c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl'))); } catch (e) { return false; } }

window.Poker3D = {
  supported,
  start(el) { if (!renderer) build(el); if (!raf) raf = requestAnimationFrame(frame); resize(); if (lastS) update(lastS); },
  stop() { if (raf) cancelAnimationFrame(raf); raf = 0; },
  update,
  reset() { yaw = 0; pitch = 0; }
};
window.dispatchEvent(new Event('poker3d-ready'));
