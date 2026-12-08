// Giacon Poker — mesa 3D em primeira pessoa (Three.js).
// Recebe o mesmo estado da mesa 2D e só desenha: nenhuma regra do jogo mora aqui.
import * as THREE from '/vendor/three/three.module.min.js';

const RK = '23456789TJQKA', SU = ['♠', '♥', '♦', '♣'];
const fmt = n => Number(n || 0).toLocaleString('pt-BR');
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const A = 3.1, B = 1.85;                 // raios do feltro (elipse)
const ANG = [90, 150, 210, 270, 330, 30]; // lugar 0 = você, de frente para a câmera
const COLORS = [0x2f6fd6, 0xd6492f, 0x8a3fd6, 0x2fa86b, 0xd69a2f, 0xd63f8a];
const CW = 0.36, CH = 0.5;                // tamanho da carta

let renderer, scene, camera, root, holder, lastS = null, yaw = 0, pitch = 0, raf = 0;
const seats = [], board = [], texCache = new Map();
let potStack, potLabel, dealerBtn, myCards = [], tagLayer;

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
// fichas disponíveis: torres por valor (1.000 preta, 500 roxa, 100 azul, 10 vermelha); cada torre mostra até 15 fichas
const DENOMS = [[1000, 0x1d1d1d], [500, 0x7b3fd6], [100, 0x2f6fd6], [10, 0xe0464e]];
const towerMats = DENOMS.map(([, c]) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, metalness: 0.15 }));
const edgeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
const towerChip = new THREE.CylinderGeometry(0.06, 0.06, 0.02, 24), towerEdge = new THREE.CylinderGeometry(0.061, 0.061, 0.006, 24);
function setTowers(g, amount) {
  const key = Math.round(amount / 10); if (g.userData.key === key) return; g.userData.key = key;
  while (g.children.length) g.remove(g.children[0]);
  let left = amount, x = 0;
  DENOMS.forEach(([v], d) => {
    let n = Math.floor(left / v); left -= n * v; n = Math.min(n, 15);
    if (!n) return;
    for (let i = 0; i < n; i++) {
      const c = new THREE.Mesh(towerChip, towerMats[d]); c.position.set(x, 0.01 + i * 0.021, 0); c.castShadow = true; g.add(c);
      if (i % 2 === 0) { const e = new THREE.Mesh(towerEdge, edgeMat); e.position.set(x, 0.01 + i * 0.021, 0); g.add(e); }
    }
    x += 0.135;
  });
  g.children.forEach(c => { c.position.x -= (x - 0.135) / 2; });
}
function seatPos(k, r) { const a = ANG[k] * Math.PI / 180; return new THREE.Vector3(Math.cos(a) * A * r, 0, Math.sin(a) * B * r); }

// ---------- bonecos ----------
// Cada nome gera sempre o mesmo visual: tom de pele, cabelo, roupa e acessórios.
const SKINS = [0xf1c9a5, 0xe0ac84, 0xc68a5c, 0xa0683f, 0x7a4b2a, 0x5a3520];
const HAIRS = [0x1d140e, 0x3b2414, 0x6b4223, 0xa8743a, 0xd8b36a, 0x8c8c8c, 0xb2452c];
const SHIRTS = [0x2f6fd6, 0xd6492f, 0x8a3fd6, 0x2fa86b, 0xd69a2f, 0xd63f8a, 0x263248, 0xf2f2f2, 0x146b6b];
function hashStr(t) { let h = 2166136261; for (const ch of String(t)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function lookFor(name) {
  const h = hashStr(name), pick = (arr, sh) => arr[(h >>> sh) % arr.length];
  return { skin: pick(SKINS, 0), hair: pick(HAIRS, 3), shirt: pick(SHIRTS, 6), style: (h >>> 10) % 6, hat: (h >>> 24) % 7, glasses: ((h >>> 14) % 4) === 0, beard: ((h >>> 17) % 4) === 0, jacket: ((h >>> 20) % 3) === 0 };
}
function std(color, rough = 0.6, extra = {}) { return new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra }); }
function avatar(name) {
  const L = lookFor(name), g = new THREE.Group(), mats = [];
  const M = (c, r, e) => { const m = std(c, r, e); mats.push(m); return m; };
  const skin = M(L.skin, 0.65), hairM = M(L.hair, 0.85), shirt = M(L.shirt, 0.7), dark = M(0x1a1a1a, 0.4), white = M(0xffffff, 0.3), lip = M(0x8a3a3a, 0.5);
  const add = (geo, mat, x, y, z, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  // cadeira atrás
  const chairM = M(0x3a1410, 0.7);
  add(new THREE.BoxGeometry(0.72, 0.95, 0.1), chairM, 0, 0.2, -0.34);
  // tronco (respira) e ombros
  const torso = new THREE.Group(); torso.position.y = 0.05; g.add(torso);
  const body = add(new THREE.CapsuleGeometry(0.25, 0.36, 8, 20), shirt, 0, 0.2, 0, torso); body.scale.set(1.08, 1, 0.78);
  if (L.jacket) { const jk = add(new THREE.CapsuleGeometry(0.262, 0.34, 8, 20, ), M(0x1c2230, 0.75), 0, 0.2, -0.01, torso); jk.scale.set(1.1, 1, 0.8); const shirtFront = add(new THREE.BoxGeometry(0.14, 0.34, 0.02), shirt, 0, 0.3, 0.205, torso); shirtFront.rotation.x = -0.12; }
  add(new THREE.CylinderGeometry(0.075, 0.085, 0.12, 16), skin, 0, 0.55, 0, torso);
  // braços apoiados na mesa (levantam quando ganha)
  const arms = [];
  for (const sd of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(0.27 * sd, 0.43, 0); torso.add(sh);
    const upper = add(new THREE.CapsuleGeometry(0.075, 0.24, 6, 12), shirt, 0, -0.13, 0.08, sh); upper.rotation.x = -0.5;
    const fore = add(new THREE.CapsuleGeometry(0.065, 0.24, 6, 12), shirt, -0.05 * sd, -0.26, 0.27, sh); fore.rotation.set(1.45, 0, 0.35 * sd);
    add(new THREE.SphereGeometry(0.07, 14, 10), skin, -0.12 * sd, -0.27, 0.44, sh);
    sh.userData.base = 0; arms.push(sh);
  }
  // cabeça
  const head = new THREE.Group(); head.position.y = 0.8; g.add(head);
  const skull = add(new THREE.SphereGeometry(0.19, 32, 24), skin, 0, 0, 0, head); skull.scale.set(1, 1.1, 0.98);
  add(new THREE.SphereGeometry(0.045, 12, 10), skin, -0.185, -0.01, 0, head); add(new THREE.SphereGeometry(0.045, 12, 10), skin, 0.185, -0.01, 0, head);
  const nose = add(new THREE.SphereGeometry(0.03, 12, 10), M(L.skin, 0.6, { color: new THREE.Color(L.skin).multiplyScalar(0.9) }), 0, -0.02, 0.185, head); nose.scale.set(0.9, 1.1, 1.2);
  const eyes = [];
  for (const sd of [-1, 1]) {
    const e = new THREE.Group(); e.position.set(0.068 * sd, 0.03, 0.158); head.add(e);
    const w = add(new THREE.SphereGeometry(0.038, 16, 12), white, 0, 0, 0, e); w.scale.z = 0.6;
    const pupil = add(new THREE.SphereGeometry(0.02, 12, 10), dark, 0, 0, 0.02, e);
    add(new THREE.SphereGeometry(0.007, 6, 6), white, 0.007, 0.008, 0.038, e);
    const brow = add(new THREE.BoxGeometry(0.07, 0.014, 0.02), hairM, 0, 0.055, 0.01, e); brow.rotation.z = -0.12 * sd;
    e.userData.pupil = pupil; eyes.push(e);
  }
  const mouth = add(new THREE.TorusGeometry(0.04, 0.009, 8, 20, Math.PI), lip, 0, -0.085, 0.172, head); mouth.rotation.z = Math.PI; mouth.rotation.x = -0.25;
  // cabeça coberta: todo mundo de chapéu ou boné (só a nuca de cabelo aparece)
  const nape = add(new THREE.SphereGeometry(0.195, 24, 12, 0, Math.PI * 2, Math.PI / 2.6, Math.PI / 3), hairM, 0, 0.02, -0.02, head); nape.scale.set(1.04, 1.1, 1.04);
  const hatColors = [0x1b1b1b, 0x3a2a1a, 0x6b4a2a, 0xc9b38a, 0x26324a, 0x7a1d2a, 0xf2f2f2];
  const hatM = M(hatColors[L.hat % hatColors.length], 0.7), bandM = M(L.style % 2 ? 0xd9a93a : 0x111111, 0.5);
  switch (L.style % 3) {
    case 0: { // chapéu de aba (fedora)
      const brim = add(new THREE.CylinderGeometry(0.31, 0.31, 0.018, 40), hatM, 0, 0.1, 0, head); brim.rotation.x = -0.06;
      const crown = add(new THREE.CylinderGeometry(0.17, 0.2, 0.18, 32), hatM, 0, 0.2, -0.005, head);
      add(new THREE.CylinderGeometry(0.201, 0.201, 0.04, 32), bandM, 0, 0.135, -0.005, head);
      const dent = add(new THREE.SphereGeometry(0.17, 24, 8, 0, Math.PI * 2, 0, Math.PI / 4), hatM, 0, 0.23, -0.005, head); dent.scale.y = 0.35;
      crown.castShadow = true; break;
    }
    case 1: { // chapéu de cowboy
      const brim = add(new THREE.TorusGeometry(0.25, 0.06, 10, 40), hatM, 0, 0.11, 0, head); brim.rotation.x = Math.PI / 2; brim.scale.set(1.15, 0.95, 0.35);
      add(new THREE.CircleGeometry(0.25, 32), hatM, 0, 0.105, 0, head).rotation.x = -Math.PI / 2;
      const crown = add(new THREE.SphereGeometry(0.19, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), hatM, 0, 0.12, 0, head); crown.scale.set(1, 0.95, 1.12);
      add(new THREE.CylinderGeometry(0.192, 0.192, 0.03, 32), bandM, 0, 0.14, 0, head); break;
    }
    default: { // boné
      const cap = M(L.shirt, 0.6);
      const c = add(new THREE.SphereGeometry(0.205, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2.05), cap, 0, 0.03, 0, head); c.scale.set(1.04, 1.08, 1.04);
      const aba = add(new THREE.CylinderGeometry(0.15, 0.15, 0.018, 24, 1, false, -Math.PI / 2, Math.PI), cap, 0, 0.07, 0.15, head); aba.scale.z = 1.1; aba.rotation.x = 0.12;
      add(new THREE.SphereGeometry(0.02, 8, 8), cap, 0, 0.245, 0, head);
    }
  }
  if (L.beard) { const b = add(new THREE.SphereGeometry(0.17, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2.4), hairM, 0, -0.03, 0.03, head); b.scale.set(1.02, 0.85, 1); }
  if (L.glasses) {
    const fr = M(0x111111, 0.3, { metalness: 0.4 });
    for (const sd of [-1, 1]) add(new THREE.TorusGeometry(0.045, 0.007, 8, 24), fr, 0.068 * sd, 0.03, 0.2, head);
    add(new THREE.BoxGeometry(0.04, 0.008, 0.008), fr, 0, 0.035, 0.205, head);
  }
  g.userData = { mats, head, torso, arms, eyes, mouth, blinkAt: 1000 + Math.random() * 3000, seed: Math.random() * 10 };
  return g;
}
// foto de perfil no lugar do boneco: medalhão redondo com moldura dourada (estilo 8 Ball Pool)
const photoLoader = new THREE.TextureLoader();
function medallion(key) {
  const g = new THREE.Group(), mats = [];
  const M = m => { mats.push(m); return m; };
  const chair = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.95, 0.1), M(std(0x3a1410, 0.7))); chair.position.set(0, 0.2, -0.34); g.add(chair);
  const disc = new THREE.Group(); disc.position.set(0, 0.8, 0); disc.scale.setScalar(1.25); g.add(disc);
  const back = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.04, 48), M(std(0x0e1424, 0.5))); back.rotation.x = Math.PI / 2; back.position.z = -0.025; disc.add(back);
  const tex = photoLoader.load('/api/foto/' + encodeURIComponent(key)); tex.colorSpace = THREE.SRGBColorSpace;
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.27, 48), M(new THREE.MeshBasicMaterial({ map: tex }))); face.position.z = 0.0; disc.add(face);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.025, 12, 64), M(std(0xd9a93a, 0.25, { metalness: 0.85 }))); disc.add(ring);
  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.55, 12), M(std(0xd9a93a, 0.3, { metalness: 0.8 }))); stand.position.set(0, 0.25, -0.03); g.add(stand);
  disc.traverse(o => { if (o.isMesh) o.castShadow = true; });
  g.userData = { mats, medal: disc, seed: Math.random() * 10 };
  return g;
}
function animateMedal(av, t, mood) {
  const u = av.userData;
  u.medal.position.y = 0.8 + Math.sin(t * 0.002 + u.seed) * 0.01 + (mood === 'win' ? Math.abs(Math.sin(t * 0.012)) * 0.08 : 0);
  // a foto sempre vira para você, como no 8 Ball Pool
  u.medal.lookAt(camera.position);
  if (mood === 'win') u.medal.rotateZ(Math.sin(t * 0.01) * 0.12);
  const sc = 1.25 * (mood === 'turn' ? 1.08 + Math.sin(t * 0.008) * 0.03 : 1); u.medal.scale.setScalar(sc);
  av.position.y = av.userData.baseY;
}
// anima respiração, piscar, olhar e reações
function animateAvatar(av, t, mood, lookAt) {
  const u = av.userData, ph = u.seed;
  u.torso.scale.y = 1 + Math.sin(t * 0.002 + ph) * 0.012;
  // piscar
  const blink = (t % 4200 + ph * 400) % 4200 < 120;
  u.eyes.forEach(e => { e.scale.y = blink ? 0.12 : 1; });
  // olhar para quem está jogando (ou para o centro)
  const local = av.worldToLocal(lookAt.clone()); const yawT = Math.atan2(local.x, local.z), dist = Math.hypot(local.x, local.z);
  const pitchT = Math.atan2(local.y - 0.55, dist);
  const hy = Math.max(-0.9, Math.min(0.9, yawT)), hp = Math.max(-0.5, Math.min(0.3, -pitchT));
  u.head.rotation.y += (hy - u.head.rotation.y) * 0.06;
  u.head.rotation.x += ((mood === 'fold' ? 0.35 : hp * 0.6) - u.head.rotation.x) * 0.06;
  u.eyes.forEach(e => { e.userData.pupil.position.x = Math.max(-0.012, Math.min(0.012, (yawT - u.head.rotation.y) * 0.03)); });
  // reações
  const win = mood === 'win';
  u.arms.forEach((a, i) => { const target = win ? -2.3 + Math.sin(t * 0.01 + i) * 0.25 : (mood === 'turn' && i === 1 ? -0.15 + Math.sin(t * 0.006) * 0.08 : 0); a.rotation.x += (target - a.rotation.x) * 0.1; });
  u.torso.rotation.x += ((mood === 'fold' ? -0.18 : win ? 0.05 : 0) - u.torso.rotation.x) * 0.08;
  u.mouth.scale.set(win ? 1.4 : 1, win ? 1.6 : mood === 'fold' ? -0.6 : 1, 1);
  av.position.y = av.userData.baseY + (win ? Math.abs(Math.sin(t * 0.012)) * 0.06 : 0);
}

// ---------- cena ----------
function build(el) {
  holder = el;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  el.appendChild(renderer.domElement);
  // etiquetas dos jogadores em HTML: ficam sempre na tela (quem está fora de vista aparece na borda com seta)
  tagLayer = document.createElement('div'); tagLayer.className = 'tags3d'; el.appendChild(tagLayer);
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x12081c, 7, 16);
  camera = new THREE.PerspectiveCamera(58, 1, 0.05, 50);

  scene.add(new THREE.HemisphereLight(0xffd9f0, 0x160822, 0.55));
  const lamp = new THREE.SpotLight(0xfff1d6, 60, 14, 0.75, 0.45, 1.6);
  lamp.position.set(0, 5.2, 0); lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.bias = -0.0005;
  scene.add(lamp, lamp.target);
  // luz suave vinda do seu lugar, para iluminar o rosto dos outros jogadores
  const fill = new THREE.DirectionalLight(0xfff0e0, 1.1); fill.position.set(0, 2.2, B + 3); fill.target.position.set(0, 0.5, -1); scene.add(fill, fill.target);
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
    s.avatar = null; s.avatarName = null; s.mood = '';
    s.label = textSprite(0.5); const lp = seatPos(k, k === 0 ? 0.9 : 1.32); s.label.position.set(lp.x, k === 0 ? 0.08 : 1.35, lp.z);
    if (k === 0) { s.label.scale.set(0.9, 0.35, 1); s.label.position.y = 0.32; }
    if (k !== 0) { s.label.visible = false; s.tag = document.createElement('div'); s.tag.className = 'tag3d'; tagLayer.appendChild(s.tag); }
    root.add(s.label);
    s.cards = [cardMesh(), cardMesh()];
    s.cards.forEach((c, i) => {
      if (k === 0) return; const p = seatPos(k, 0.8); c.position.set(p.x + (i - 0.5) * 0.2, 0.004 + i * 0.002, p.z); c.rotation.z = -(ANG[k] - 90) * Math.PI / 180 + (i - 0.5) * 0.15; c.scale.setScalar(0.85); root.add(c);
    });
    s.towers = new THREE.Group(); s.towers.userData.key = -1;
    { const tp = seatPos(k, k === 0 ? 0.84 : 0.88), side = seatPos((k + 1) % 6, 0.9).sub(tp).setY(0).normalize().multiplyScalar(k === 0 ? 0.75 : 0.6);
      s.towers.position.set(tp.x + side.x, 0, tp.z + side.z); s.towers.lookAt(0, 0, 0); }
    root.add(s.towers);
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
  // bonecos olham para quem está jogando; na sua vez, olham para você
  let focus = new THREE.Vector3(0, 0.3, 0);
  if (lastS && lastS.turn >= 0) { const tk = (lastS.turn - Math.max(0, lastS.you) + 6) % 6; focus = tk === 0 ? camera.position.clone() : seatPos(tk, 1.3).setY(0.6); }
  seats.forEach(s => { if (!s.avatar || !s.avatar.visible) return; if (s.avatar.userData.medal) animateMedal(s.avatar, t, s.mood); else animateAvatar(s.avatar, t, s.mood, s.mood === 'turn' ? new THREE.Vector3(0, 0.1, 0) : focus); });
  placeTags();
  renderer.render(scene, camera);
}
const _v = new THREE.Vector3(), _c = new THREE.Vector3();
// etiquetas nos cantos (como você marcou): os de trás em cima, os da frente embaixo; o do meio fica sobre o boneco
const CORNER = { 2: 'tl', 4: 'tr', 1: 'bl', 5: 'br' };
function placeTags() {
  const w = holder.clientWidth, h = holder.clientHeight, m = 8, list = [];
  seats.forEach(s => {
    if (!s.tag) return;
    const tw = s.tag.offsetWidth || 90, th = s.tag.offsetHeight || 50, c = CORNER[s.k];
    // ponto logo acima da cabeça do jogador
    const sp = seatPos(s.k, 1.3); _v.set(sp.x, 1.3, sp.z);
    _c.copy(_v).applyMatrix4(camera.matrixWorldInverse);
    _v.project(camera);
    const hx = (_v.x + 1) / 2 * w, hy = (1 - _v.y) / 2 * h;
    const onScreen = _c.z < -0.1 && hx > tw * 0.35 && hx < w - tw * 0.35 && hy > -th && hy < h * 0.75;
    let x, y, edge = '';
    if (!onScreen && !c) {
      // jogador do meio fora da tela: na lateral, logo abaixo da etiqueta do canto
      const left = _c.z > -0.1 ? _c.x < 0 : hx < w / 2;
      x = left ? m : w - tw - m; y = m + th + 6; edge = left ? 'l' : 'r';
    } else if (onScreen) {
      // jogador visível: nome em cima da cabeça
      x = Math.max(m, Math.min(w - tw - m, hx - tw / 2));
      y = Math.max(44, Math.min(h * 0.6, hy - th));
    } else {
      // fora da tela: fica no canto dele, com seta
      x = c[1] === 'l' ? m : w - tw - m; y = c[0] === 't' ? m : h - th - m; edge = c[1];
    }
    list.push({ s, x, y, tw, th, edge, bottom: !!(c && !onScreen && c[0] === 'b') });
  });
  // etiquetas sobre a cabeça não ficam uma em cima da outra
  list.sort((a, b) => a.y - b.y);
  for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) {
    const a = list[j], b = list[i];
    if (b.bottom || a.bottom) continue;
    if (Math.abs(a.x - b.x) < (a.tw + b.tw) / 2 && b.y - a.y < a.th + 4) b.y = a.y + a.th + 4;
  }
  list.forEach(({ s, x, y, edge }) => {
    s.tag.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
    s.tag.dataset.edge = edge;
  });
}

// ---------- atualiza com o estado do jogo ----------
function update(S) {
  if (!renderer || !S) return; lastS = S;
  const off = Math.max(0, S.you), hi = new Set(S.hi || []);
  for (let k = 0; k < 6; k++) {
    const i = (k + off) % 6, p = S.seats[i], s = seats[k];
    const mode = !p ? 'fold' : p.win ? 'win' : S.turn === i ? 'turn' : p.folded ? 'fold' : '';
    const key = p ? [p.name, p.chips, p.last, p.hand, mode, p.fav].join('|') : 'empty';
    if (s.tag && s.labelKey !== key) {
      s.labelKey = key;
      s.tag.className = 'tag3d' + (mode ? ' ' + mode : '') + (p ? '' : ' empty');
      s.tag.innerHTML = p ? (p.photo ? '<img src="/api/foto/' + encodeURIComponent(p.photo) + '" alt="">' : '') + '<b>' + (p.fav ? '★ ' : '') + esc(p.name) + (p.off ? ' (saiu)' : '') + '</b><i>' + fmt(p.chips) + '</i><small>' + esc(p.hand || p.last || '') + '</small><u></u>' : '<b>Lugar livre</b>';
    }
    if (false && s.labelKey !== key) {
      setSprite(s.label, labelTex(p ? [(p.fav ? '★ ' : '') + (i === S.you ? 'Você' : p.name) + (p.off ? ' (saiu)' : ''), fmt(p.chips), p.hand || p.last] : ['Lugar livre', '', ''], mode));
    }
    if (k !== 0) {
      const want = p ? (p.photo ? 'foto:' + p.photo : 'boneco:' + p.name) : null;
      if (p && s.avatarName !== want) {
        if (s.avatar) { root.remove(s.avatar); s.avatar.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.map && o.material.map.image instanceof HTMLImageElement) o.material.map.dispose(); }); s.avatar.userData.mats.forEach(m => m.dispose()); }
        s.avatar = p.photo ? medallion(p.photo) : avatar(p.name); s.avatarName = want;
        const sp = seatPos(k, 1.3); s.avatar.position.set(sp.x, -0.18, sp.z); s.avatar.userData.baseY = -0.18; s.avatar.lookAt(0, -0.18, 0); root.add(s.avatar);
      }
      if (s.avatar) {
        s.avatar.visible = !!p;
        const ghost = p && p.folded && !p.win;
        s.avatar.userData.mats.forEach(m => { m.transparent = ghost; m.opacity = ghost ? 0.45 : 1; });
      }
      s.mood = !p ? '' : p.win ? 'win' : p.folded ? 'fold' : S.turn === i ? 'turn' : '';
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
    s.towers.visible = !!p; if (p) setTowers(s.towers, p.chips);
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
