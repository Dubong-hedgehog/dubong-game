/* 두봉이 키우기 — 컴퓨터(AI) 플레이어
   기대값으로 주사위 개수·구매·성장을 판단하는 휴리스틱 봇.
   decide(room, botId) → { label, run(room) } 또는 null (할 일이 없음) */
(function (root) {
  'use strict';
  const R = (typeof module !== 'undefined' && module.exports) ? require('./rules.js') : root.DubongRules;
  const C = R.CARDS;

  const P1 = d => (d >= 1 && d <= 6) ? 1 / 6 : 0;
  const P2 = d => (d >= 2 && d <= 12) ? (6 - Math.abs(d - 7)) / 36 : 0;
  const P = (mode, d) => mode === 2 ? P2(d) : P1(d);

  const owned = (cards, id) => cards[id] || 0;
  const tagN = (cards, tag) => Object.keys(cards).reduce((a, id) => a + (C[id] && C[id].tags.includes(tag) ? cards[id] : 0), 0);
  const allTag = (room, tag) => room.order.reduce((a, s) => a + R.tagCount(room.sides[s], tag), 0);

  function oppMode(side) {
    return Object.keys(side.cards).some(id => C[id] && C[id].type !== 'purple' && Math.max(...C[id].dice) > 6) ? 2 : 1;
  }

  // 카드 1장이 한 번 발동할 때 받는 양
  function payout(room, cards, id) {
    const c = C[id];
    if (c.perCard) return c.mult * owned(cards, c.perCard);
    if (c.perTag) return c.mult * tagN(cards, c.perTag);
    if (c.perTagAll) return c.mult * (allTag(room, c.perTagAll) + (c.tags.includes(c.perTagAll) ? 0 : 0));
    return c.gain || 0;
  }

  // 한 라운드 기대 수입 (내 차례 + 상대 차례들)
  function roundEV(room, sid, cards, mode) {
    const me = room.sides[sid];
    const opps = room.order.filter(s => s !== sid);
    let ev = 0;
    for (const id of Object.keys(cards)) {
      const c = C[id];
      if (!c || !cards[id]) continue;
      const n = cards[id];
      if (c.type === 'blue' || c.type === 'green') {
        const pay = payout(room, cards, id);
        ev += n * pay * c.dice.reduce((a, d) => a + P(mode, d), 0);
        if (c.type === 'blue') for (const o of opps) ev += n * pay * c.dice.reduce((a, d) => a + P(oppMode(room.sides[o]), d), 0);
      } else if (c.type === 'red') {
        for (const o of opps) {
          const os = room.sides[o];
          let per = c.steal || 0;
          if (c.richSteal) per = os.coins >= c.richMin ? c.richSteal : c.steal;
          if (c.foxSteal) per = os.stage > me.stage ? c.foxSteal : c.steal;
          if (c.stealPerTag) per = Math.min(c.stealMax, R.tagCount(os, c.stealPerTag));
          if (c.seal) per = 1.5;
          ev += n * Math.min(per, Math.max(1, os.coins)) * c.dice.reduce((a, d) => a + P(oppMode(os), d), 0);
        }
      } else if (c.type === 'purple') {
        const p6 = P(mode, 6);
        const val = { festival: opps.length === 1 ? 5 : 2 * opps.length, letter: 3, gift: 4, move: 3, shower: 3 }[id] || 2;
        ev += p6 * val;
      }
    }
    return ev;
  }

  function bestMode(room, sid, cards) {
    const e1 = roundEV(room, sid, cards, 1), e2 = roundEV(room, sid, cards, 2);
    const dbl = R.has(room.sides[sid], 'doubles') ? 0.3 : 0;
    return e2 + dbl > e1 ? { mode: 2, ev: e2 } : { mode: 1, ev: e1 };
  }

  // 내 차례에 굴릴 때 기대 수입 (주사위 개수 정할 때)
  function ownTurnEV(room, sid, cards, mode) {
    let ev = 0;
    for (const id of Object.keys(cards)) {
      const c = C[id];
      if (!c || (c.type !== 'blue' && c.type !== 'green')) continue;
      ev += cards[id] * payout(room, cards, id) * c.dice.reduce((a, d) => a + P(mode, d), 0);
    }
    if (room.sides[sid].special && P(mode, 6)) ev += P(mode, 6) * 3;
    return ev;
  }

  function cardValue(room, sid, id) {
    const side = room.sides[sid];
    const base = bestMode(room, sid, side.cards).ev;
    const plus = Object.assign({}, side.cards);
    plus[id] = (plus[id] || 0) + 1;
    return bestMode(room, sid, plus).ev - base;
  }

  const ABILITY_PRIORITY = ['sprout', 'raid', 'focus', 'doubles', 'reroll', 'dgift', 'sniper', 'rest', 'share'];
  function pickAbility(room, sid) {
    const side = room.sides[sid];
    const ok = R.abilityChoices(room, side).filter(x => x.ok).map(x => x.id);
    const others = room.order.filter(s => s !== sid).map(s => room.sides[s].coins);
    const avg = others.reduce((a, b) => a + b, 0) / Math.max(1, others.length);
    if (ok.includes('share') && avg - side.coins >= 8) return 'share';
    const mode = bestMode(room, sid, side.cards).mode;
    for (const a of ABILITY_PRIORITY) {
      if (!ok.includes(a)) continue;
      if (a === 'doubles' && mode !== 2) continue;
      if (a === 'share') continue;
      return a;
    }
    return ok[0];
  }
  function bestFocusTag(side) {
    let best = R.FOCUS_TAGS[0], n = -1;
    for (const t of R.FOCUS_TAGS) { const k = R.tagCount(side, t); if (k > n) { n = k; best = t; } }
    return best;
  }

  const MISSION_PRIORITY = ['forest', 'snack', 'collector', 'water', 'play', 'prankking', 'bigshot', 'doubles'];

  function cardWorth(room, sid, id) { return C[id].cost + (C[id].type === 'green' ? 1 : 0); }

  function decide(room, b) {
    if (!room || room.status !== 'playing' || !room.turn || !room.players[b]) return null;
    const pl = room.players[b];
    const sid = R.sideOf(room, b);
    if (!sid || !room.order.includes(sid)) return null;
    const side = room.sides[sid];
    const ph = room.turn.phase;
    const humansOnSide = side.members.some(u => room.players[u] && !room.players[u].bot);
    const firstBotOnSide = side.members.find(u => room.players[u] && room.players[u].bot) === b;

    if (ph === 'first') {
      const fr = room.firstRoll;
      if (!pl.mission) {
        const pick = MISSION_PRIORITY.find(m => pl.missionOffer.includes(m)) || pl.missionOffer[0];
        return { label: '미션 고르기', run: r => R.chooseMission(r, b, pick) };
      }
      if (fr.contenders.includes(b) && !fr.rolls[b]) return { label: '순서 주사위', run: r => R.rollFirst(r, b) };
      return null;
    }

    // 상대 차례에도 대답해야 하는 경우 (팀에 사람이 있으면 사람에게 맡김)
    const pend = room.turn.pending;
    if (ph === 'gift' && pend && pend.target === sid && !humansOnSide && firstBotOnSide) {
      const giveable = Object.keys(side.cards).filter(id => C[id] && C[id].type !== 'purple' && R.ownedCount(side, id) > 0);
      giveable.sort((x, y) => cardWorth(room, sid, x) - cardWorth(room, sid, y));
      const cheap = giveable[0];
      const half = Math.floor(side.coins / 2);
      if (!pend.cardOnly && side.coins >= 10 && (!cheap || half <= C[cheap].cost)) return { label: '선물 주기', run: r => R.respondGift(r, b, { kind: 'coins' }) };
      return { label: '선물 주기', run: r => R.respondGift(r, b, { kind: 'card', id: cheap }) };
    }
    if (ph === 'mole' && pend && pend.owner === sid && !humansOnSide && firstBotOnSide) {
      const t = room.sides[R.currentSid(room)];
      const pool = [];
      R.sealableCards(t).forEach(id => { for (let i = 0; i < R.activeCount(t, id); i++) pool.push(id); });
      pool.sort((x, y) => C[y].cost - C[x].cost);
      const need = Math.min(pend.count, pool.length);
      return { label: '두더지 봉인', run: r => R.respondMole(r, b, pool.slice(0, need)) };
    }

    if (R.currentUid(room) !== b) return null;
    const opps = room.order.filter(s => s !== sid);

    if (ph === 'roll') {
      if (pl.persona === 'smart' && !pl.predict && opps.length) {
        const t = opps[0];
        const num = oppMode(room.sides[t]) === 2 ? 7 : 4;
        return { label: '예측', run: r => R.predict(r, b, t, num) };
      }
      const e1 = ownTurnEV(room, sid, side.cards, 1), e2 = ownTurnEV(room, sid, side.cards, 2);
      const n = e2 + (R.has(side, 'doubles') ? 0.3 : 0) > e1 ? 2 : 1;
      return { label: `주사위 ${n}개`, run: r => R.roll(r, b, n) };
    }
    if (ph === 'rerollAsk') {
      const lr = room.lastRoll;
      const got = lr && lr.deltas ? (lr.deltas[sid] || 0) : 0;
      const exp = ownTurnEV(room, sid, side.cards, room.turn.dice ? room.turn.dice.length : 1);
      return got < exp * 0.6 ? { label: '다시 굴리기', run: r => R.reroll(r, b) } : { label: '이대로', run: r => R.keepRoll(r, b) };
    }
    if (ph === 'letter') {
      const t = opps.filter(o => R.sealableCards(room.sides[o]).length).sort((x, y) => bestMode(room, y, room.sides[y].cards).ev - bestMode(room, x, room.sides[x].cards).ev)[0];
      const ts = room.sides[t];
      const pool = [];
      R.sealableCards(ts).forEach(id => { for (let i = 0; i < R.activeCount(ts, id); i++) pool.push(id); });
      pool.sort((x, y) => C[y].cost - C[x].cost);
      return { label: '비밀 편지', run: r => R.chooseLetter(r, b, t, pool.slice(0, Math.min(2, pool.length))) };
    }
    if (ph === 'giftTarget') {
      const co = pend && pend.cardOnly;
      const t = opps.filter(o => (co ? R.canGiveCard : R.canGive)(room.sides[o])).sort((x, y) => room.sides[y].coins - room.sides[x].coins)[0];
      return { label: '선물 상대', run: r => R.chooseGiftTarget(r, b, t) };
    }
    if (ph === 'move') {
      const mine = R.tradable(side).sort((x, y) => C[x].cost - C[y].cost)[0];
      let best = null;
      for (const o of opps) for (const id of R.tradable(room.sides[o])) if (!best || C[id].cost > C[best.id].cost) best = { o, id };
      return { label: '이사', run: r => R.chooseMove(r, b, best.o, best.id, mine) };
    }
    if (ph === 'shower') {
      if (R.tagCount(side, '물가') >= 2) return { label: '소나기 물가', run: r => R.chooseShower(r, b, 'water') };
      const t = opps.slice().sort((x, y) => R.tagCount(room.sides[y], '숲') - R.tagCount(room.sides[x], '숲'))[0];
      return { label: '소나기 숲', run: r => R.chooseShower(r, b, 'dry', t) };
    }
    if (ph === 'raid') {
      const t = opps.slice().sort((x, y) => room.sides[y].coins - room.sides[x].coins).slice(0, 2);
      return { label: '가시 습격', run: r => R.chooseRaid(r, b, t) };
    }
    if (ph === 'buy') {
      // 1) 성장 가능하면 성장
      if (!R.canLevelUp(room, b)) {
        const last = side.stage + 1 >= 5;
        const ab = last ? null : pickAbility(room, sid);
        const tag = ab === 'focus' ? bestFocusTag(side) : undefined;
        return { label: '성장', run: r => R.levelUp(r, b, ab, tag) };
      }
      // 2) 살 카드 고르기 (기대 수입 대비 가격)
      const nextCost = R.levelCost(side, side.stage + 1, room);
      const income = Math.max(0.5, bestMode(room, sid, side.cards).ev);
      const late = side.stage >= 3 || side.coins >= nextCost * 0.6;
      let best = null;
      const ids = new Set(room.market.slots.filter(Boolean));
      R.CARD_ORDER.filter(id => C[id].type === 'purple').forEach(id => ids.add(id));
      for (const id of ids) {
        if (R.canBuy(room, b, id)) continue;
        const price = R.priceOf(side, id);
        const v = cardValue(room, sid, id);
        if (v <= 0) continue;
        const payback = price / v;
        const limit = late ? 3.5 : 9;
        if (payback > limit) continue;
        // 성장 직전이면 돈을 아낌: 사고 나면 성장이 2라운드 이상 늦어지면 패스
        if (late && (nextCost - (side.coins - price)) / income - (nextCost - side.coins) / income > 2) continue;
        if (!best || payback < best.payback) best = { id, payback };
      }
      if (R.has(side, 'rest') && !side.restedLast && (!best || best.payback > 3)) return { label: '휴식', run: r => R.pass(r, b) };
      if (best) {
        const slot = room.market.slots.indexOf(best.id);
        return { label: '구매 ' + C[best.id].name, run: r => R.buy(r, b, best.id, slot >= 0 ? slot : undefined) };
      }
      return { label: '넘기기', run: r => R.pass(r, b) };
    }
    return null;
  }

  const api = { decide, roundEV, cardValue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DubongBot = api;
})(typeof window !== 'undefined' ? window : globalThis);
