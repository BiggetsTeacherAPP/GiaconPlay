// Giacon Play — Poker online (Texas Hold'em) com salas por código.
// O servidor embaralha, distribui e decide tudo: o navegador de cada jogador
// só recebe as próprias cartas (as dos outros chegam viradas até a abertura).
// Fichas de sala são grátis e ficam só na sala: não viram G3C, dinheiro nem serviços.
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const SB = 50, BB = 100, START = 10000, TURN_MS = 30000, SEATS = 6;
const RN = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const BOT_NAMES = ['Lia', 'Beto', 'Duda', 'Rafa', 'Nina', 'Caio', 'Juca', 'Malu', 'Téo', 'Bia', 'Guga', 'Lara', 'Davi', 'Zeca'];
const SPEED = process.env.POKER_FAST ? 0.01 : 1; // só para testes automáticos
const sleep = ms => new Promise(r => setTimeout(r, ms * SPEED));
const fmt = n => n.toLocaleString('pt-BR');

// ---------- avaliação de mãos (carta = rank*4 + naipe) ----------
function eval5(cs) {
  const rs = cs.map(c => c >> 2).sort((a, b) => b - a);
  const fl = cs.every(c => (c & 3) === (cs[0] & 3));
  let st = -1;
  if (new Set(rs).size === 5) { if (rs[0] - rs[4] === 4) st = rs[0]; else if (rs[0] === 12 && rs[1] === 3) st = 3; }
  const cnt = {}; rs.forEach(r => cnt[r] = (cnt[r] || 0) + 1);
  const g = Object.keys(cnt).map(r => [cnt[r], +r]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  let cat, ks;
  if (st >= 0 && fl) { cat = 8; ks = [st]; }
  else if (g[0][0] === 4) { cat = 7; ks = [g[0][1], g[1][1]]; }
  else if (g[0][0] === 3 && g[1][0] === 2) { cat = 6; ks = [g[0][1], g[1][1]]; }
  else if (fl) { cat = 5; ks = rs; }
  else if (st >= 0) { cat = 4; ks = [st]; }
  else if (g[0][0] === 3) { cat = 3; ks = g.map(x => x[1]); }
  else if (g[0][0] === 2 && g[1][0] === 2) { cat = 2; ks = g.map(x => x[1]); }
  else if (g[0][0] === 2) { cat = 1; ks = g.map(x => x[1]); }
  else { cat = 0; ks = rs; }
  let v = cat; for (let i = 0; i < 5; i++) v = v * 13 + (ks[i] || 0);
  return v;
}
const COMBOS = [];
for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) { const k = []; for (let i = 0; i < 7; i++) if (i !== a && i !== b) k.push(i); COMBOS.push(k); }
function best(cards) {
  if (cards.length === 5) return { v: eval5(cards), five: cards };
  let bv = -1, bf = null; const n = cards.length;
  for (const k of COMBOS) { if (k.some(i => i >= n)) continue; const f = k.map(i => cards[i]); const v = eval5(f); if (v > bv) { bv = v; bf = f; } }
  if (n === 6) for (let s = 0; s < 6; s++) { const f = cards.filter((_, i) => i !== s); const v = eval5(f); if (v > bv) { bv = v; bf = f; } }
  return { v: bv, five: bf };
}
// nome completo da mão: "Par de K", "Dois pares, K e 8", "Trinca de 9"...
function describe(v) {
  const ks = []; let x = v;
  for (let i = 0; i < 5; i++) { ks.unshift(x % 13); x = Math.floor(x / 13); }
  switch (x) {
    case 8: return ks[0] === 12 ? 'Royal flush' : 'Straight flush até ' + RN[ks[0]];
    case 7: return 'Quadra de ' + RN[ks[0]];
    case 6: return 'Full house, ' + RN[ks[0]] + ' com ' + RN[ks[1]];
    case 5: return 'Flush, ' + RN[ks[0]] + ' alto';
    case 4: return 'Sequência até ' + RN[ks[0]];
    case 3: return 'Trinca de ' + RN[ks[0]];
    case 2: return 'Dois pares, ' + RN[ks[0]] + ' e ' + RN[ks[1]];
    case 1: return 'Par de ' + RN[ks[0]];
    default: return RN[ks[0]] + ' alto';
  }
}
function equity(hole, board, nOpp, iters) {
  const used = new Set(hole.concat(board)); const deck = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) deck.push(c);
  const need = nOpp * 2 + (5 - board.length); let win = 0;
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < need; i++) { const j = i + Math.floor(Math.random() * (deck.length - i)); const t = deck[i]; deck[i] = deck[j]; deck[j] = t; }
    const b = board.concat(deck.slice(nOpp * 2, need));
    const my = best(hole.concat(b)).v; let lose = false, tie = 0;
    for (let o = 0; o < nOpp; o++) { const v = best([deck[o * 2], deck[o * 2 + 1]].concat(b)).v; if (v > my) { lose = true; break; } if (v === my) tie++; }
    if (!lose) win += 1 / (tie + 1);
  }
  return win / iters;
}
function shuffled() {
  const d = [...Array(52).keys()];
  for (let i = 51; i > 0; i--) { const j = crypto.randomInt(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

// ---------- salas ----------
const rooms = new Map();
const subRoom = new Map();   // google_sub -> código da sala em que está
// fotos de perfil: guardadas por uma chave aleatória e servidas em /api/foto/:chave
const photos = new Map();
function putPhoto(buf) {
  const key = crypto.randomBytes(9).toString('base64url');
  photos.set(key, buf);
  if (photos.size > 3000) photos.delete(photos.keys().next().value);
  return key;
}
// só aceita JPEG pequeno (o navegador já reduz para 160×160 antes de mandar)
function parsePhoto(data) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 500 || buf.length > 60000 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  return buf;
}
const presence = new Map();  // google_sub -> conexões abertas (online)
const pidToSub = new Map();  // id público curto -> google_sub (nunca mandamos o sub para o navegador)
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (;;) { let c = ''; for (let i = 0; i < 5; i++) c += ALPHA[crypto.randomInt(ALPHA.length)]; if (!rooms.has(c)) return c; }
}
const cleanName = s => String(s || '').replace(/[<>]/g, '').trim().slice(0, 16);

class Room {
  constructor(code, bots) {
    this.code = code; this.bots = !!bots; this.host = null;
    this.seats = Array(SEATS).fill(null); this.players = new Map(); this.waiting = [];
    this.dealer = -1; this.board = []; this.deck = []; this.curBet = 0; this.minRaise = BB;
    this.turn = -1; this.deadline = 0; this.pending = null; this.inHand = false;
    this.winners = new Set(); this.hi = new Set(); this.handInfo = {};
    this.msg = 'Aguardando jogadores'; this.running = false; this.lastSeen = Date.now();
  }
  // -- quem está na mão --
  live() { return this.seats.filter(p => p && p.inHand); }
  alive() { return this.live().filter(p => !p.folded); }
  canAct() { return this.alive().filter(p => !p.allin); }
  potSize() { return this.seats.reduce((a, p) => a + (p ? p.total : 0), 0) + (this.deadMoney || 0); }
  // maior valor que vale a pena colocar: não adianta passar do que os adversários conseguem pagar
  maxRaiseTo(p) {
    const cover = Math.max(0, ...this.alive().filter(o => o !== p).map(o => o.bet + o.chips));
    return Math.min(p.bet + p.chips, cover);
  }
  usedNames() { return new Set(this.seats.filter(Boolean).map(p => p.name)); }
  newBot() {
    const used = this.usedNames(); const free = BOT_NAMES.filter(n => !used.has(n));
    const name = free[crypto.randomInt(free.length || 1)] || 'Bot';
    return { token: 'bot-' + crypto.randomUUID(), name, human: false, chips: START, style: 0.85 + Math.random() * 0.35, hole: [], bet: 0, total: 0 };
  }
  uniqueName(name) {
    const used = this.usedNames(); let n = name || 'Jogador', k = 2;
    while (used.has(n)) n = (name || 'Jogador').slice(0, 13) + ' ' + k++;
    return n;
  }

  // -- entrada de jogadores --
  join(token, name, ws, who = {}) {
    this.lastSeen = Date.now();
    let p = token && this.players.get(token);
    if (p) { p.ws = ws; p.connected = true; p.leaving = false; if (who.sub) Object.assign(p, { sub: who.sub, pid: who.pid, favs: who.favs }); if (who.photo) p.photo = who.photo; return p; }
    const humans = [...this.players.values()].length;
    if (humans >= SEATS) return null;
    p = { token: crypto.randomUUID(), name: this.uniqueName(cleanName(name)), human: true, ws, connected: true, chips: START, hole: [], bet: 0, total: 0, seat: -1, ...who };
    if (p.sub) subRoom.set(p.sub, this.code);
    this.players.set(p.token, p);
    if (!this.host) this.host = p.token;
    const free = this.seats.indexOf(null);
    if (free >= 0) this.sit(p, free);
    else if (!this.inHand) { const b = this.seats.findIndex(s => s && !s.human); if (b >= 0) this.sit(p, b); }
    else this.waiting.push(p);
    if (p.seat < 0) this.msg = p.name + ' entra na próxima mão';
    return p;
  }
  sit(p, i) { this.seats[i] = p; p.seat = i; p.inHand = false; p.folded = true; p.hole = []; p.bet = 0; p.total = 0; p.last = 'Entrou'; }
  removeFromSeat(p) { if (p.seat >= 0 && this.seats[p.seat] === p) this.seats[p.seat] = null; p.seat = -1; }
  leave(p) {
    p.leaving = true; p.connected = false;
    if (this.pending && this.turn === p.seat) this.pending.resolve(null);
    if (!this.inHand) this.dropPlayer(p);
    this.broadcast();
  }
  dropPlayer(p) {
    this.removeFromSeat(p); this.players.delete(p.token);
    if (p.sub && subRoom.get(p.sub) === this.code) subRoom.delete(p.sub);
    this.waiting = this.waiting.filter(w => w !== p);
    if (this.host === p.token) { const next = [...this.players.values()][0]; this.host = next ? next.token : null; }
  }

  // -- envio do estado (cada um vê só as próprias cartas) --
  view(viewer) {
    const act = viewer && this.pending && this.turn === viewer.seat ? (() => {
      const p = viewer, toCall = Math.min(this.curBet - p.bet, p.chips), maxTo = this.maxRaiseTo(p);
      const minTo = Math.min(this.curBet + this.minRaise, maxTo);
      return { toCall, curBet: this.curBet, myBet: p.bet, chips: p.chips, minTo, maxTo, canRaise: maxTo > this.curBet, pot: this.potSize() };
    })() : null;
    return {
      t: 'state', code: this.code, you: viewer ? viewer.seat : -1, host: !!viewer && viewer.token === this.host,
      bots: this.bots, board: this.board, pot: this.potSize(), msg: this.msg, dealer: this.dealer, turn: this.turn,
      left: this.turn >= 0 && this.deadline ? Math.max(0, this.deadline - Date.now()) : 0,
      hi: [...this.hi], act, waiting: !!viewer && viewer.seat < 0,
      rebuy: !!viewer && viewer.seat >= 0 && viewer.chips <= 0 && !viewer.inHand,
      seats: this.seats.map((p, i) => p ? {
        name: p.name, photo: p.photo || null, pid: p.human && p.pid ? p.pid : null, fav: !!(viewer && viewer.favs && p.sub && viewer.favs.has(p.sub)),
        chips: p.chips, bet: p.bet, last: p.last || '', inHand: !!p.inHand, folded: !p.inHand || !!p.folded,
        allin: !!p.allin, bot: !p.human, off: p.human && !p.connected, win: this.winners.has(i), hand: this.handInfo[i] || '',
        hole: p.inHand && p.hole.length ? (p === viewer || p.show ? p.hole : [-1, -1]) : []
      } : null)
    };
  }
  broadcast() {
    for (const p of this.players.values()) {
      if (p.ws && p.ws.readyState === 1) { try { p.ws.send(JSON.stringify(this.view(p))); } catch (e) {} }
    }
  }
  say(t) { this.msg = t; }

  // -- apostas --
  putIn(p, amt) { amt = Math.max(0, Math.min(amt, p.chips)); p.chips -= amt; p.bet += amt; p.total += amt; if (p.chips === 0) p.allin = true; return amt; }
  apply(p, a) {
    const toCall = this.curBet - p.bet;
    const call = () => { this.putIn(p, toCall); p.last = p.allin ? 'All-in ' + fmt(p.bet) : 'Pagou ' + fmt(p.bet); };
    if (!a || a.type === 'fold') {
      if (toCall <= 0 && (!a || a.auto)) { p.last = 'Passou'; } else { p.folded = true; p.last = 'Desistiu'; }
    } else if (a.type === 'check') {
      if (toCall > 0) { p.folded = true; p.last = 'Desistiu'; } else p.last = 'Passou';
    } else if (a.type === 'call') { if (toCall <= 0) p.last = 'Passou'; else call(); }
    else if (a.type === 'raise') {
      const maxTo = this.maxRaiseTo(p);
      let target = Math.floor(Number(a.to) || 0);
      if (target < this.curBet + this.minRaise) target = this.curBet + this.minRaise; // aumento mínimo
      target = Math.min(target, maxTo);
      if (target <= this.curBet) { if (toCall > 0) call(); else p.last = 'Passou'; }
      else {
        const wasBet = this.curBet === 0;
        this.putIn(p, target - p.bet);
        const inc = target - this.curBet; if (inc >= this.minRaise) this.minRaise = inc;
        this.curBet = target;
        this.seats.forEach(o => { if (o && o !== p && o.inHand && !o.folded && !o.allin) o.acted = false; });
        p.last = p.allin ? 'All-in ' + fmt(p.bet) : (wasBet ? 'Apostou ' : 'Aumentou p/ ') + fmt(target);
      }
    }
    p.acted = true;
  }

  // bots: o tamanho da aposta acompanha a força da mão; nada de all-in de 20× o pote
  botDecide(p) {
    const toCall = this.curBet - p.bet, opp = Math.max(1, this.alive().length - 1);
    const eq = equity(p.hole, this.board, opp, this.board.length ? 220 : 160);
    const pot = this.potSize(), odds = toCall / (pot + toCall || 1), r = Math.random(), agg = p.style;
    const strong = (0.15 + 0.9 / (opp + 1)) / agg, monster = 0.25 + 1.1 / (opp + 1);
    const maxTo = this.maxRaiseTo(p), canRaise = maxTo > this.curBet;
    const size = big => {
      const frac = big ? 0.66 + Math.random() * 0.34 : 0.4 + Math.random() * 0.3;
      let t = this.curBet + Math.max(this.minRaise, Math.round((pot + toCall) * frac / 10) * 10);
      if (big && eq > monster + 0.1 && r < 0.2) t = maxTo;
      // se fosse sobrar quase nada, vai all-in de uma vez
      const left = p.chips - (t - p.bet);
      if (left < Math.max(2 * BB, (pot + t) * 0.3)) t = p.bet + p.chips;
      return Math.min(t, maxTo);
    };
    if (toCall === 0) {
      if (canRaise && (eq > strong || r < 0.06 * agg)) return { type: 'raise', to: size(eq > monster) };
      return { type: 'check' };
    }
    if (canRaise && eq > strong + 0.1 && r < 0.5 && p.chips > toCall) return { type: 'raise', to: size(eq > monster) };
    const commit = toCall / (p.chips + p.bet || 1);
    const need = odds + 0.03 + (commit > 0.5 ? 0.12 : commit > 0.25 ? 0.05 : 0);
    if (eq >= need || (toCall <= BB && eq > 0.6 / (opp + 1)) || r < 0.02) return { type: 'call' };
    return { type: 'fold' };
  }

  async getAction(p) {
    if (!p.human) { await sleep(650 + Math.random() * 600); return this.botDecide(p); }
    if (!p.connected) { await sleep(400); return null; }
    this.deadline = Date.now() + TURN_MS;
    const a = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(null), TURN_MS);
      this.pending = { resolve: v => { clearTimeout(timer); resolve(v); } };
      this.broadcast();
    });
    this.pending = null; this.deadline = 0;
    return a ? a : { type: 'fold', auto: true }; // tempo esgotado: passa se puder, senão desiste
  }
  act(p, msg) {
    if (!this.pending || p.seat !== this.turn) return;
    const type = ['fold', 'check', 'call', 'raise'].includes(msg.type) ? msg.type : 'fold';
    this.pending.resolve({ type, to: msg.to });
  }

  async bettingRound(start) {
    this.seats.forEach(p => { if (p) p.acted = false; });
    let i = start;
    for (let guard = 0; guard < 400; guard++) {
      if (this.alive().length <= 1) break;
      const need = this.alive().filter(p => !p.allin && (!p.acted || p.bet < this.curBet));
      if (need.length === 0) break;
      const ca = this.canAct();
      if (ca.length === 1 && ca[0].bet >= this.curBet) break;
      const p = this.seats[((i % SEATS) + SEATS) % SEATS]; i++;
      if (!p || !p.inHand || p.folded || p.allin) continue;
      if (p.acted && p.bet >= this.curBet) continue;
      this.turn = p.seat; this.say('Vez de ' + p.name); this.broadcast();
      const a = await this.getAction(p);
      if (!p.inHand) continue;
      this.apply(p, a); this.turn = -1; this.say(p.name + ': ' + p.last); this.broadcast();
    }
    this.turn = -1;
  }
  collect() { this.seats.forEach(p => { if (p) p.bet = 0; }); this.curBet = 0; this.minRaise = BB; }
  nextIn(from) { for (let k = 1; k <= SEATS; k++) { const j = (from + k) % SEATS; const p = this.seats[j]; if (p && p.inHand) return j; } return from; }

  showdown() {
    const al = this.alive();
    this.seats.forEach(p => { if (p) p.bet = 0; });
    const everyone = this.seats.filter(p => p && p.total > 0).concat(this.ghosts || []);
    if (al.length === 1) {
      const w = al[0], pot = this.potSize(); w.chips += pot; this.winners = new Set([w.seat]);
      this.say(w.name + ' leva ' + fmt(pot)); return;
    }
    al.forEach(p => { p.show = true; const b = best(p.hole.concat(this.board)); p.val = b.v; p.five = b.five; this.handInfo[p.seat] = describe(b.v); });
    const levels = [...new Set(al.map(p => p.total))].sort((a, b) => a - b);
    let prev = 0; const won = {};
    for (const lv of levels) {
      let part = 0; everyone.forEach(p => { part += Math.max(0, Math.min(p.total, lv) - prev); });
      const el = al.filter(p => p.total >= lv);
      const top = Math.max(...el.map(p => p.val)); const ws = el.filter(p => p.val === top);
      const share = Math.floor(part / ws.length / 10) * 10; let rest = part - share * ws.length;
      ws.forEach(w => { w.chips += share; won[w.seat] = (won[w.seat] || 0) + share; });
      for (let k = 1; k <= SEATS && rest > 0; k++) { const j = (this.dealer + k) % SEATS; const w = ws.find(x => x.seat === j); if (w) { w.chips += rest; won[j] += rest; rest = 0; } }
      prev = lv;
    }
    let extra = 0; everyone.forEach(p => { extra += Math.max(0, p.total - prev); });
    if (extra > 0) { const t = Math.max(...al.map(p => p.val)); const w = al.find(p => p.val === t); w.chips += extra; won[w.seat] = (won[w.seat] || 0) + extra; }
    this.winners = new Set(Object.keys(won).map(Number));
    const wl = [...this.winners].map(i => this.seats[i]);
    wl.forEach(w => w.five.forEach(c => this.hi.add(c)));
    const total = Object.values(won).reduce((a, b) => a + b, 0);
    this.say(wl.map(w => w.name).join(' e ') + (wl.length > 1 ? ' dividem com ' : ' ganha com ') + describe(wl[0].val) + ' · ' + fmt(total));
  }

  // arruma a mesa antes de cada mão
  prepare() {
    for (const p of [...this.players.values()]) if (p.leaving || !p.connected && Date.now() - (p.offSince || 0) > 60000) this.dropPlayer(p);
    this.seats.forEach((p, i) => { if (p && !p.human && p.chips <= 0) this.seats[i] = this.newBot(); });
    while (this.waiting.length) {
      const free = this.seats.indexOf(null) >= 0 ? this.seats.indexOf(null) : this.seats.findIndex(s => s && !s.human);
      if (free < 0) break;
      this.sit(this.waiting.shift(), free);
    }
    const humans = this.seats.filter(p => p && p.human).length;
    for (let i = 0; i < SEATS; i++) {
      if (this.bots && humans > 0 && !this.seats[i]) this.seats[i] = this.newBot();
      if ((!this.bots || humans === 0) && this.seats[i] && !this.seats[i].human) this.seats[i] = null;
    }
    this.seats.forEach((p, i) => { if (p) p.seat = i; });
    return this.seats.filter(p => p && p.chips > 0 && (!p.human || p.connected));
  }

  async playHand() {
    const ready = this.prepare();
    this.board = []; this.winners = new Set(); this.hi = new Set(); this.handInfo = {}; this.ghosts = []; this.deadMoney = 0;
    this.seats.forEach(p => { if (p) { p.bet = 0; p.total = 0; p.hole = []; p.folded = false; p.allin = false; p.show = false; p.last = ''; p.inHand = false; } });
    if (ready.length < 2 || !this.seats.some(p => p && p.human && p.connected)) {
      this.inHand = false; this.say(this.players.size ? 'Aguardando mais jogadores… mande o código da sala' : 'Sala vazia'); this.broadcast();
      return false;
    }
    ready.forEach(p => { p.inHand = true; });
    this.inHand = true;
    this.dealer = this.nextIn(this.dealer < 0 ? crypto.randomInt(SEATS) : this.dealer);
    this.deck = shuffled();
    for (let r = 0; r < 2; r++) for (let k = 1; k <= SEATS; k++) { const p = this.seats[(this.dealer + k) % SEATS]; if (p && p.inHand) p.hole.push(this.deck.pop()); }
    // com 2 jogadores, o dealer é o small blind
    const sb = ready.length === 2 ? this.dealer : this.nextIn(this.dealer), bb = this.nextIn(sb);
    this.putIn(this.seats[sb], SB); this.seats[sb].last = 'Small blind';
    this.putIn(this.seats[bb], BB); this.seats[bb].last = 'Big blind';
    this.curBet = BB; this.minRaise = BB; this.say('Nova mão'); this.broadcast();
    await sleep(600);
    await this.bettingRound(bb + 1);
    for (const n of [3, 1, 1]) {
      if (this.alive().length <= 1) break;
      this.collect(); this.deck.pop(); for (let k = 0; k < n; k++) this.board.push(this.deck.pop());
      this.seats.forEach(p => { if (p && p.inHand && !p.folded && !p.allin) p.last = ''; });
      this.broadcast(); await sleep(this.canAct().length < 2 ? 1000 : 500);
      if (this.canAct().length >= 2) await this.bettingRound(this.dealer + 1);
    }
    this.showdown(); this.turn = -1; this.inHand = false;
    this.seats.forEach(p => { if (p) p.total = 0; });
    this.broadcast();
    await sleep(8800); // tempo para ver o resultado da mão
    return true;
  }
  async run() {
    if (this.running) return; this.running = true;
    try { while (await this.playHand()) {} } catch (e) { console.error('poker', this.code, e); }
    finally { this.running = false; this.inHand = false; this.turn = -1; this.broadcast(); }
  }
  rebuy(p) { if (p.seat >= 0 && p.chips <= 0 && !p.inHand) { p.chips = START; p.last = 'Pegou fichas'; this.broadcast(); this.run(); } }
}

// ---------- WebSocket ----------
function attach(server, { getSub, pool, secret = 'troque-isto' } = {}) {
  const wss = new WebSocketServer({ server, path: '/ws/poker', maxPayload: 96 * 1024 });
  const pidOf = sub => { const pid = crypto.createHmac('sha256', secret).update('pid:' + sub).digest('base64url').slice(0, 12); pidToSub.set(pid, sub); return pid; };

  // a foto salva no banco ganha uma chave fixa enquanto não mudar
  const subPhoto = new Map();
  function photoKeyFor(sub, buf) {
    const h = crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 12);
    const cur = subPhoto.get(sub);
    if (cur && cur.h === h && photos.has(cur.key)) return cur.key;
    const key = putPhoto(buf); subPhoto.set(sub, { h, key }); return key;
  }
  // amigos (favoritos): só para quem entrou com o Google
  async function loadFavs(sub) {
    if (!pool || !sub) return new Set();
    const q = await pool.query('select amigo from amigos where dono=$1', [sub]);
    return new Set(q.rows.map(r => r.amigo));
  }
  async function friendsList(sub) {
    if (!pool || !sub) return [];
    const q = await pool.query('select a.amigo, u.nome, u.foto from amigos a join usuarios u on u.google_sub=a.amigo where a.dono=$1 order by u.nome', [sub]);
    return q.rows.map(r => {
      const code = subRoom.get(r.amigo), online = presence.has(r.amigo);
      return { pid: pidOf(r.amigo), photo: r.foto ? photoKeyFor(r.amigo, r.foto) : null, name: (r.nome || 'Amigo').split(' ').slice(0, 2).join(' '), online, room: online && code && rooms.has(code) ? code : null };
    }).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
  }

  wss.on('connection', async (ws, req) => {
    ws.alive = true; ws.on('pong', () => { ws.alive = true; });
    let room = null, me = null, googleName = '', sub = null, pid = null, favs = new Set(), myPhoto = null;
    const send = o => { try { if (ws.readyState === 1) ws.send(JSON.stringify(o)); } catch (e) {} };
    // registra as mensagens antes de qualquer espera, para não perder nada
    const queue = []; let ready = false;
    ws.on('message', raw => { if (!ready) queue.push(raw); else handle(raw); });
    try {
      sub = getSub ? getSub(req) : null;
      if (sub && pool) {
        const q = await pool.query('select nome, foto from usuarios where google_sub=$1', [sub]);
        if (q.rows[0]) { googleName = (q.rows[0].nome || '').split(' ')[0]; if (q.rows[0].foto) myPhoto = photoKeyFor(sub, q.rows[0].foto); }
        else sub = null;
      } else sub = null;
      if (sub) {
        pid = pidOf(sub); favs = await loadFavs(sub);
        if (!presence.has(sub)) presence.set(sub, new Set());
        presence.get(sub).add(ws);
      }
    } catch (e) { console.error('poker auth', e.message); }
    send({ t: 'hello', logged: !!sub, name: googleName, pid, photo: myPhoto });
    const who = () => Object.assign(sub ? { sub, pid, favs } : {}, { photo: myPhoto });

    let count = 0; const resetAt = setInterval(() => { count = 0; }, 5000);
    async function handle(raw) {
      if (++count > 60) return; // limite simples contra spam
      let m; try { m = JSON.parse(raw); } catch (e) { return; }
      try {
        if (m.t === 'create' && !room) {
          if (rooms.size > 500) return send({ t: 'error', msg: 'Muitas salas abertas, tente daqui a pouco' });
          room = new Room(newCode(), m.bots !== false); rooms.set(room.code, room);
          me = room.join(null, cleanName(m.name) || googleName, ws, who());
          send({ t: 'joined', code: room.code, token: me.token });
          room.broadcast(); room.run();
        } else if (m.t === 'join' && !room) {
          const r = rooms.get(String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
          if (!r) return send({ t: 'error', msg: 'Sala não encontrada. Confira o código.' });
          const p = r.join(String(m.token || ''), cleanName(m.name) || googleName, ws, who());
          if (!p) return send({ t: 'error', msg: 'Sala cheia (6 jogadores).' });
          room = r; me = p;
          send({ t: 'joined', code: room.code, token: me.token });
          room.broadcast(); room.run();
        } else if (m.t === 'photo') {
          // foto de perfil: aparece na mesa no lugar do boneco
          if (m.data === null) myPhoto = null;
          else { const buf = parsePhoto(m.data); if (!buf) return send({ t: 'error', msg: 'Não deu para usar essa foto. Tente outra.' }); myPhoto = sub ? photoKeyFor(sub, buf) : putPhoto(buf);
            if (sub && pool) await pool.query('update usuarios set foto=$1 where google_sub=$2', [buf, sub]); }
          if (m.data === null && sub && pool) { await pool.query('update usuarios set foto=null where google_sub=$1', [sub]); subPhoto.delete(sub); }
          if (me) me.photo = myPhoto;
          send({ t: 'photo', photo: myPhoto });
          if (room) room.broadcast();
        } else if (m.t === 'friends') {
          if (!sub) return send({ t: 'friends', list: [], logged: false });
          send({ t: 'friends', list: await friendsList(sub), logged: true });
        } else if (m.t === 'fav' && sub) {
          const other = pidToSub.get(String(m.pid || ''));
          if (!other || other === sub || !pool) return;
          if (m.on) { await pool.query('insert into amigos(dono, amigo) values($1,$2) on conflict do nothing', [sub, other]); favs.add(other); }
          else { await pool.query('delete from amigos where dono=$1 and amigo=$2', [sub, other]); favs.delete(other); }
          send({ t: 'friends', list: await friendsList(sub), logged: true });
          if (room) room.broadcast();
        } else if (m.t === 'invite' && sub && room) {
          const other = pidToSub.get(String(m.pid || ''));
          const conns = other && presence.get(other);
          if (!conns || !favs.has(other)) return send({ t: 'error', msg: 'Esse amigo não está online agora.' });
          conns.forEach(c => { try { c.send(JSON.stringify({ t: 'invite', from: me ? me.name : googleName, code: room.code })); } catch (e) {} });
          send({ t: 'info', msg: 'Convite enviado' });
        } else if (room && me) {
          if (m.t === 'act') room.act(me, m);
          else if (m.t === 'rebuy') room.rebuy(me);
          else if (m.t === 'bots' && me.token === room.host) { room.bots = !!m.on; room.say(room.bots ? 'Bots completam a mesa na próxima mão' : 'Bots saem na próxima mão'); room.broadcast(); room.run(); }
          else if (m.t === 'leave') { room.leave(me); room = null; me = null; send({ t: 'left' }); }
        }
      } catch (e) { console.error('poker msg', e.message); }
    }
    ready = true; queue.splice(0).forEach(handle);

    ws.on('close', () => {
      clearInterval(resetAt);
      if (sub && presence.has(sub)) { const s = presence.get(sub); s.delete(ws); if (!s.size) presence.delete(sub); }
      if (room && me && me.ws === ws) {
        me.connected = false; me.offSince = Date.now();
        if (room.pending && room.turn === me.seat) room.pending.resolve(null);
        if (!room.inHand) room.broadcast();
      }
    });
  });
  // mantém conexões vivas e limpa salas abandonadas
  setInterval(() => {
    wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; try { ws.ping(); } catch (e) {} });
    for (const [code, r] of rooms) {
      const anyone = [...r.players.values()].some(p => p.connected);
      if (anyone) r.lastSeen = Date.now();
      else if (Date.now() - r.lastSeen > 10 * 60 * 1000) { r.players.forEach(p => { if (p.sub && subRoom.get(p.sub) === code) subRoom.delete(p.sub); }); rooms.delete(code); }
    }
  }, 25000);
  return wss;
}

module.exports = { attach, getPhoto: key => photos.get(String(key)), _test: { Room, best, describe, eval5 } };
