/* 두봉이 키우기 — 규칙 엔진 (화면·Firebase와 분리된 순수 함수)
   모든 행동은 apply*(room, ...) 형태로, 방 상태를 직접 고친 뒤 돌려준다.
   규칙 위반이면 RuleError를 던진다 → 트랜잭션이 취소됨. */
(function (root) {
  'use strict';

  const CARDS = {
    leaf:     { name: '낙엽 더미',   type: 'blue',   dice: [1],      cost: 1,  tags: ['숲'],   gain: 1, text: '누구 차례든 밀웜 1' },
    worm:     { name: '지렁이 굴',   type: 'blue',   dice: [2],      cost: 1,  tags: ['숲'],   gain: 1, text: '누구 차례든 밀웜 1' },
    moss:     { name: '이끼 바위',   type: 'blue',   dice: [5],      cost: 3,  tags: ['물가'], gain: 1, text: '누구 차례든 밀웜 1' },
    stream:   { name: '개울가',      type: 'blue',   dice: [9],      cost: 6,  tags: ['물가'], gain: 5, text: '누구 차례든 밀웜 5' },
    berry:    { name: '딸기 덤불',   type: 'blue',   dice: [10],     cost: 3,  tags: ['숲'],   gain: 3, text: '누구 차례든 밀웜 3' },
    basket:   { name: '간식 바구니', type: 'green',  dice: [2, 3],   cost: 1,  tags: ['간식'], gain: 1, text: '내 차례에 밀웜 1' },
    ball:     { name: '장난감 공',   type: 'green',  dice: [4],      cost: 2,  tags: [],       gain: 2, text: '내 차례에 밀웜 2' },
    farm:     { name: '밀웜 농장',   type: 'green',  dice: [7],      cost: 5,  tags: [],       perCard: 'worm', mult: 3, text: '내 지렁이 굴 1장당 밀웜 3' },
    bath:     { name: '목욕통',      type: 'green',  dice: [8],      cost: 3,  tags: [],       perTag: '물가',  mult: 3, text: '내 #물가 카드 1장당 밀웜 3' },
    pantry:   { name: '열매 저장고', type: 'green',  dice: [11, 12], cost: 2,  tags: [],       perTag: '숲',    mult: 2, text: '내 #숲 카드 1장당 밀웜 2' },
    raccoon:  { name: '너구리 친구', type: 'red',    dice: [3],      cost: 2,  tags: ['간식'], steal: 1, text: '굴린 사람에게서 밀웜 1' },
    magpie:   { name: '까치 도둑',   type: 'red',    dice: [9, 10],  cost: 3,  tags: ['간식'], steal: 2, text: '굴린 사람에게서 밀웜 2' },
    festival: { name: '두봉 축제',   type: 'purple', dice: [6],      cost: 8,  tags: [], text: '2인: 상대에게서 밀웜 5 · 3~4인: 모두에게서 2씩' },
    letter:   { name: '비밀 편지',   type: 'purple', dice: [6],      cost: 12, tags: [], text: '상대 카드 2장을 상대 차례 2번 동안 봉인' },
    gift:     { name: '선물',        type: 'purple', dice: [6],      cost: 15, tags: [], text: '상대가 카드 1장 또는 밀웜 절반(10개 이상일 때)을 골라서 줌' }
  };
  const CARD_ORDER = ['leaf', 'worm', 'basket', 'raccoon', 'ball', 'moss', 'festival', 'letter', 'gift', 'farm', 'bath', 'stream', 'magpie', 'berry', 'pantry'];
  const STAGES = [
    null,
    { name: '아기 두봉', cost: 0,  ability: '' },
    { name: '꼬마 두봉', cost: 10, ability: '주사위 1개 또는 2개 선택' },
    { name: '씩씩 두봉', cost: 16, ability: '#간식 카드 수입 +1' },
    { name: '반짝 두봉', cost: 25, ability: '더블이 나오면 한 턴 더' },
    { name: '대장 두봉', cost: 32, ability: '승리!' }
  ];
  const START_COINS = 3;
  const START_CARDS = { leaf: 1, basket: 1 };
  const SUPPLY_BY_PLAYERS = { 2: 4, 3: 5, 4: 6 };          // 일반 카드 종류별 수량
  const SPECIAL_BY_PLAYERS = { 2: 1, 3: 2, 4: 2 };         // 특수 카드 종류별 수량
  const SEAL_TURNS = 2;
  const MAX_PLAYERS = 4;
  const LOG_KEEP = 30;

  class RuleError extends Error {}
  const fail = (msg) => { throw new RuleError(msg); };

  /* ---------- 상태 보정 (Firebase는 빈 배열·0을 지워버리므로 읽을 때마다 채운다) ---------- */
  function normalize(room) {
    if (!room) return room;
    room.players = room.players || {};
    room.order = room.order || [];
    room.market = room.market || {};
    room.log = room.log || [];
    for (const uid of Object.keys(room.players)) {
      const p = room.players[uid];
      p.cards = p.cards || {};
      p.seals = p.seals || [];
      p.coins = p.coins || 0;
      p.stage = p.stage || 1;
      p.special = p.special || null;
    }
    if (room.turn) room.turn.dice = room.turn.dice || null;
    return room;
  }

  /* ---------- 조회 도우미 ---------- */
  const others = (room, uid) => room.order.filter(u => u !== uid);
  const sealedCount = (p, id) => p.seals.filter(s => s.id === id).length;
  const ownedCount = (p, id) => p.cards[id] || 0;
  const activeCount = (p, id) => Math.max(0, ownedCount(p, id) - sealedCount(p, id));
  const tagCount = (p, tag) => Object.keys(p.cards).reduce((n, id) => n + (CARDS[id] && CARDS[id].tags.includes(tag) ? ownedCount(p, id) : 0), 0);
  const snackBonus = (p, id) => (p.stage >= 3 && CARDS[id].tags.includes('간식')) ? 1 : 0;
  const currentUid = (room) => room.turn ? room.order[room.turn.idx] : null;

  function addLog(room, text, kind) {
    room.seq = (room.seq || 0) + 1;
    room.log.push({ n: room.seq, text, kind: kind || 'info' });
    if (room.log.length > LOG_KEEP) room.log = room.log.slice(-LOG_KEEP);
  }
  const nameOf = (room, uid) => (room.players[uid] && room.players[uid].name) || '?';

  function transfer(room, fromUid, toUid, amount) {
    const from = room.players[fromUid];
    const paid = Math.min(from.coins, amount);
    from.coins -= paid;
    room.players[toUid].coins += paid;
    return paid;
  }

  /* ---------- 방 만들기 / 참가 / 시작 ---------- */
  function createRoom(code, uid, name, color, now) {
    const room = { code, hostUid: uid, status: 'lobby', createdAt: now, updatedAt: now, players: {}, order: [], market: {}, log: [], seq: 0, round: 0, winner: null, turn: null, lastRoll: null };
    joinRoom(room, uid, name, color, now);
    return room;
  }

  function joinRoom(room, uid, name, color, now) {
    normalize(room);
    if (room.players[uid]) { room.players[uid].name = name; room.players[uid].color = color; room.players[uid].online = true; return room; }
    if (room.status !== 'lobby') fail('이미 게임이 시작된 방이에요.');
    if (room.order.length >= MAX_PLAYERS) fail('방이 가득 찼어요. (최대 4명)');
    room.players[uid] = { name, color, joinedAt: now, online: true, coins: 0, stage: 1, cards: {}, seals: [], special: null };
    room.order.push(uid);
    return room;
  }

  function leaveRoom(room, uid) {
    normalize(room);
    if (room.status === 'playing') fail('게임 중에는 나갈 수 없어요.');
    delete room.players[uid];
    room.order = room.order.filter(u => u !== uid);
    if (room.hostUid === uid) room.hostUid = room.order[0] || null;
    return room;
  }

  function startGame(room, uid, rng) {
    normalize(room);
    if (room.hostUid !== uid) fail('방장만 시작할 수 있어요.');
    if (room.status === 'playing') fail('이미 진행 중이에요.');
    if (room.order.length < 2) fail('2명 이상 모여야 시작할 수 있어요.');
    const n = room.order.length;
    for (const u of room.order) {
      const p = room.players[u];
      p.coins = START_COINS; p.stage = 1; p.cards = Object.assign({}, START_CARDS); p.seals = []; p.special = null;
    }
    room.market = {};
    for (const id of CARD_ORDER) room.market[id] = CARDS[id].type === 'purple' ? SPECIAL_BY_PLAYERS[n] : SUPPLY_BY_PLAYERS[n];
    // 3) 선 정하기: 모두 주사위 1개, 가장 높은 사람이 먼저 (동점이면 그 사람들끼리 다시)
    const r = rng || Math.random;
    const rounds = [];
    let tied = room.order.slice();
    while (tied.length > 1 && rounds.length < 10) { // 10번 연속 동점이면 그중 첫 사람
      const roll = {};
      tied.forEach(u => { roll[u] = 1 + Math.floor(r() * 6); });
      rounds.push(roll);
      const top = Math.max(...tied.map(u => roll[u]));
      tied = tied.filter(u => roll[u] === top);
    }
    const first = room.order.indexOf(tied[0]);
    room.firstRoll = { rounds, first: tied[0], n: Date.now() };
    room.status = 'playing';
    room.winner = null;
    room.round = 1;
    room.log = [];
    room.lastRoll = null;
    room.turn = { idx: first, phase: 'roll', dice: null, extra: false, pending: null };
    rounds.forEach((roll, i) => addLog(room, `${i ? '동점! 다시 굴려서 ' : '선 정하기 '}주사위: ` + Object.keys(roll).map(u => `${nameOf(room, u)} ${roll[u]}`).join(', '), 'system'));
    addLog(room, `게임 시작! ${nameOf(room, room.order[first])}부터 시작해요.`, 'system');
    room.endReason = null;
    room.left = null;
    return room;
  }

  function backToLobby(room, uid) {
    normalize(room);
    if (room.hostUid !== uid) fail('방장만 할 수 있어요.');
    if (room.status === 'playing') fail('게임이 진행 중이에요.');
    room.status = 'lobby'; room.turn = null; room.winner = null; room.lastRoll = null; room.log = []; room.endReason = null; room.firstRoll = null;
    (room.left || []).forEach(u => { delete room.players[u]; });
    room.left = null;
    return room;
  }

  /* ---------- 주사위 + 정산 ---------- */
  function requireTurn(room, uid, phase) {
    normalize(room);
    if (room.status !== 'playing') fail('진행 중인 게임이 아니에요.');
    if (currentUid(room) !== uid) fail('내 차례가 아니에요.');
    if (phase && room.turn.phase !== phase) fail('지금은 할 수 없는 행동이에요.');
  }

  function roll(room, uid, numDice, rng) {
    requireTurn(room, uid, 'roll');
    const me = room.players[uid];
    const count = (numDice === 2 && me.stage >= 2) ? 2 : 1;
    const r = rng || Math.random;
    const dice = [];
    for (let i = 0; i < count; i++) dice.push(1 + Math.floor(r() * 6));
    return resolveRoll(room, uid, dice);
  }

  /* 주사위 눈이 정해진 뒤 정산 (테스트에서 눈을 지정할 수 있게 분리) */
  function resolveRoll(room, uid, dice) {
    requireTurn(room, uid, 'roll');
    const sum = dice.reduce((a, b) => a + b, 0);
    const deltas = {};
    room.order.forEach(u => { deltas[u] = 0; });
    const lines = [];
    const add = (u, v) => { deltas[u] += v; };
    room.turn.dice = dice;
    addLog(room, `${nameOf(room, uid)} 주사위 ${dice.join(' + ')}${dice.length > 1 ? ' = ' + sum : ''}`, 'roll');

    // 1) 장난: 굴린 사람 바로 앞 사람부터 거꾸로
    const n = room.order.length;
    const myIdx = room.order.indexOf(uid);
    for (let k = 1; k < n; k++) {
      const ou = room.order[(myIdx - k + n) % n];
      const op = room.players[ou];
      for (const id of Object.keys(op.cards)) {
        const c = CARDS[id];
        if (!c || c.type !== 'red' || !c.dice.includes(sum)) continue;
        const cnt = activeCount(op, id);
        if (!cnt) continue;
        const want = cnt * (c.steal + snackBonus(op, id));
        const paid = transfer(room, uid, ou, want);
        add(ou, paid); add(uid, -paid);
        if (paid > 0) lines.push(`${op.name}의 ${c.name}: ${nameOf(room, uid)}에게서 밀웜 ${paid}`);
        else lines.push(`${op.name}의 ${c.name} 발동, 하지만 가져올 밀웜이 없어요`);
      }
    }

    // 2) 채집(모두) + 돌봄(굴린 사람)
    for (const u of room.order) {
      const p = room.players[u];
      for (const id of Object.keys(p.cards)) {
        const c = CARDS[id];
        if (!c || !c.dice.includes(sum)) continue;
        if (c.type === 'blue' || (c.type === 'green' && u === uid)) {
          const cnt = activeCount(p, id);
          const sealed = ownedCount(p, id) - cnt;
          if (sealed > 0) lines.push(`${p.name}의 ${c.name} ${sealed}장은 봉인 중`);
          if (!cnt) continue;
          let each;
          if (c.perCard) each = c.mult * ownedCount(p, c.perCard);
          else if (c.perTag) each = c.mult * tagCount(p, c.perTag);
          else each = c.gain + snackBonus(p, id);
          const got = each * cnt;
          if (got > 0) { p.coins += got; add(u, got); lines.push(`${p.name}의 ${c.name}${cnt > 1 ? ' ×' + cnt : ''}: 밀웜 +${got}`); }
        }
      }
    }

    // 3) 특수 (6, 내 차례)
    let pending = null;
    const me = room.players[uid];
    if (sum === 6 && me.special) {
      const sp = me.special;
      const opps = others(room, uid);
      if (sp === 'festival') {
        if (opps.length === 1) {
          const paid = transfer(room, opps[0], uid, 5); add(opps[0], -paid); add(uid, paid);
          lines.push(`두봉 축제: ${nameOf(room, opps[0])}에게서 밀웜 ${paid}`);
        } else {
          for (const o of opps) { const paid = transfer(room, o, uid, 2); add(o, -paid); add(uid, paid); }
          lines.push('두봉 축제: 모두에게서 밀웜 2씩');
        }
      } else if (sp === 'letter') {
        const anyTarget = opps.some(o => sealableCards(room.players[o]).length > 0);
        if (anyTarget) { pending = { type: 'letter' }; lines.push('비밀 편지 발동! 봉인할 카드를 골라요'); }
        else lines.push('비밀 편지 발동, 하지만 봉인할 카드가 없어요');
      } else if (sp === 'gift') {
        const giftable = opps.filter(o => canGive(room.players[o]));
        if (giftable.length === 0) lines.push('선물 발동, 하지만 줄 수 있는 사람이 없어요');
        else if (opps.length === 1) { pending = { type: 'gift', target: opps[0] }; lines.push(`선물 발동! ${nameOf(room, opps[0])}이(가) 줄 것을 골라요`); }
        else { pending = { type: 'giftTarget' }; lines.push('선물 발동! 선물 받을 상대를 골라요'); }
      }
    }

    lines.forEach(t => addLog(room, t, 'gain'));
    if (!lines.length) addLog(room, '아무 카드도 발동하지 않았어요', 'gain');
    room.lastRoll = { uid, dice, sum, deltas, n: room.seq };
    room.turn.pending = pending;
    room.turn.phase = pending ? pending.type : 'buy';
    return room;
  }

  /* ---------- 특수카드 후속 처리 ---------- */
  function sealableCards(p) {
    // 특수 제외, 아직 봉인 안 된 장이 남은 카드
    return Object.keys(p.cards).filter(id => CARDS[id] && CARDS[id].type !== 'purple' && activeCount(p, id) > 0);
  }
  function canGive(p) {
    return p.coins >= 10 || Object.keys(p.cards).some(id => CARDS[id] && CARDS[id].type !== 'purple' && ownedCount(p, id) > 0);
  }

  function chooseLetter(room, uid, targetUid, cardIds) {
    requireTurn(room, uid, 'letter');
    if (targetUid === uid || !room.players[targetUid]) fail('봉인할 상대를 골라주세요.');
    const t = room.players[targetUid];
    const avail = {};
    sealableCards(t).forEach(id => { avail[id] = activeCount(t, id); });
    const totalAvail = Object.values(avail).reduce((a, b) => a + b, 0);
    const need = Math.min(2, totalAvail);
    if (!Array.isArray(cardIds) || cardIds.length !== need) fail(`카드 ${need}장을 골라주세요.`);
    for (const id of cardIds) {
      if (!avail[id]) fail('봉인할 수 없는 카드예요.');
      avail[id]--;
    }
    cardIds.forEach(id => t.seals.push({ id, left: SEAL_TURNS }));
    addLog(room, `${nameOf(room, uid)}의 비밀 편지: ${t.name}의 ${cardIds.map(id => CARDS[id].name).join(', ')} 봉인 (상대 차례 2번)`, 'special');
    room.turn.pending = null;
    room.turn.phase = 'buy';
    return room;
  }

  function chooseGiftTarget(room, uid, targetUid) {
    requireTurn(room, uid, 'giftTarget');
    if (targetUid === uid || !room.players[targetUid]) fail('상대를 골라주세요.');
    if (!canGive(room.players[targetUid])) fail('그 사람은 줄 수 있는 게 없어요.');
    room.turn.pending = { type: 'gift', target: targetUid };
    room.turn.phase = 'gift';
    addLog(room, `${nameOf(room, targetUid)}이(가) 선물을 골라요`, 'special');
    return room;
  }

  function respondGift(room, uid, choice) {
    normalize(room);
    if (room.status !== 'playing' || !room.turn || room.turn.phase !== 'gift') fail('지금은 선물할 차례가 아니에요.');
    const pend = room.turn.pending;
    if (!pend || pend.target !== uid) fail('선물을 고를 사람이 아니에요.');
    const giver = room.players[uid];
    const toUid = currentUid(room);
    const to = room.players[toUid];
    if (choice && choice.kind === 'coins') {
      if (giver.coins < 10) fail('밀웜이 10개 이상일 때만 밀웜으로 줄 수 있어요.');
      const amt = Math.floor(giver.coins / 2);
      giver.coins -= amt; to.coins += amt;
      addLog(room, `${giver.name}이(가) ${to.name}에게 밀웜 ${amt}개를 선물했어요`, 'special');
    } else if (choice && choice.kind === 'card') {
      const id = choice.id;
      if (!CARDS[id] || CARDS[id].type === 'purple' || ownedCount(giver, id) < 1) fail('줄 수 없는 카드예요.');
      giver.cards[id] -= 1;
      if (giver.cards[id] <= 0) delete giver.cards[id];
      // 봉인된 장만 남아 있었다면 그 봉인도 함께 넘어가지 않고 사라짐
      if (sealedCount(giver, id) > ownedCount(giver, id)) {
        const i = giver.seals.findIndex(s => s.id === id);
        if (i >= 0) giver.seals.splice(i, 1);
      }
      to.cards[id] = (to.cards[id] || 0) + 1;
      addLog(room, `${giver.name}이(가) ${to.name}에게 ${CARDS[id].name}을(를) 선물했어요`, 'special');
    } else fail('줄 것을 골라주세요.');
    room.turn.pending = null;
    room.turn.phase = 'buy';
    return room;
  }

  /* 선물할 사람이 자리를 비웠을 때 자동으로: 가장 싼 카드, 카드가 없으면 밀웜 */
  function autoGift(p) {
    const ids = Object.keys(p.cards).filter(id => CARDS[id] && CARDS[id].type !== 'purple' && ownedCount(p, id) > 0);
    if (ids.length) { ids.sort((a, b) => CARDS[a].cost - CARDS[b].cost); return { kind: 'card', id: ids[0] }; }
    return { kind: 'coins' };
  }

  /* ---------- 구매 / 레벨업 / 턴 종료 ---------- */
  function canBuy(room, uid, id) {
    const p = room.players[uid];
    const c = CARDS[id];
    if (!c) return '없는 카드예요.';
    if ((room.market[id] || 0) <= 0) return '다 팔렸어요.';
    if (p.coins < c.cost) return '밀웜이 부족해요.';
    if (c.type === 'purple' && p.special) return '특수 카드는 한 게임에 1장만 가질 수 있어요.';
    return null;
  }

  function buy(room, uid, id) {
    requireTurn(room, uid, 'buy');
    const why = canBuy(room, uid, id);
    if (why) fail(why);
    const p = room.players[uid];
    const c = CARDS[id];
    p.coins -= c.cost;
    p.cards[id] = (p.cards[id] || 0) + 1;
    room.market[id] -= 1;
    if (c.type === 'purple') p.special = id;
    addLog(room, `${p.name}이(가) ${c.name}을(를) 들였어요 (밀웜 -${c.cost})`, 'buy');
    return endTurn(room);
  }

  function canLevelUp(room, uid) {
    const p = room.players[uid];
    if (p.stage >= 5) return '이미 대장 두봉이에요.';
    if (p.coins < STAGES[p.stage + 1].cost) return '밀웜이 부족해요.';
    return null;
  }

  function levelUp(room, uid) {
    requireTurn(room, uid, 'buy');
    const why = canLevelUp(room, uid);
    if (why) fail(why);
    const p = room.players[uid];
    const next = STAGES[p.stage + 1];
    p.coins -= next.cost;
    p.stage += 1;
    room.lastLevelUp = { uid, stage: p.stage, n: (room.seq || 0) + 1 };
    addLog(room, `${p.name}의 두봉이가 ${next.name}(으)로 자랐어요! (밀웜 -${next.cost})`, 'level');
    if (p.stage >= 5) {
      room.status = 'ended';
      room.winner = uid;
      room.turn.phase = 'done';
      addLog(room, `${p.name} 승리! 대장 두봉 탄생`, 'system');
      return room;
    }
    return endTurn(room);
  }

  function pass(room, uid) {
    requireTurn(room, uid, 'buy');
    addLog(room, `${nameOf(room, uid)}은(는) 아무것도 사지 않았어요`, 'info');
    return endTurn(room);
  }

  function endTurn(room) {
    const uid = currentUid(room);
    const p = room.players[uid];
    // 이번 차례를 마친 사람의 봉인 1턴 감소
    p.seals = p.seals.map(s => ({ id: s.id, left: s.left - 1 })).filter(s => s.left > 0);
    const dice = room.turn.dice || [];
    const doubles = dice.length === 2 && dice[0] === dice[1];
    if (doubles && p.stage >= 4) {
      addLog(room, `더블! ${p.name}이(가) 한 번 더 해요`, 'system');
      room.turn = { idx: room.turn.idx, phase: 'roll', dice: null, extra: true, pending: null };
      return room;
    }
    const nextIdx = (room.turn.idx + 1) % room.order.length;
    if (nextIdx === 0) room.round = (room.round || 1) + 1;
    room.turn = { idx: nextIdx, phase: 'roll', dice: null, extra: false, pending: null };
    return room;
  }

  /* 자리 비운 사람 대신 진행 (다른 참가자가 누름) */
  function skipAway(room, byUid) {
    normalize(room);
    if (room.status !== 'playing') fail('진행 중인 게임이 아니에요.');
    if (!room.players[byUid]) fail('참가자가 아니에요.');
    const ph = room.turn.phase;
    if (ph === 'gift') {
      const t = room.turn.pending.target;
      return respondGift(room, t, autoGift(room.players[t]));
    }
    const cur = currentUid(room);
    if (ph === 'letter' || ph === 'giftTarget') {
      addLog(room, `${nameOf(room, cur)}이(가) 자리를 비워 특수 카드를 건너뛰었어요`, 'system');
      room.turn.pending = null; room.turn.phase = 'buy';
    }
    addLog(room, `${nameOf(room, cur)}의 차례를 건너뛰었어요`, 'system');
    return endTurn(room);
  }

  /* 연결이 끊긴 사람을 게임에서 제외. 1명만 남으면 그 사람이 승리 */
  function forfeit(room, byUid, goneUid) {
    normalize(room);
    if (room.status !== 'playing') fail('진행 중인 게임이 아니에요.');
    if (!room.order.includes(goneUid) || byUid === goneUid) fail('제외할 수 없어요.');
    const gone = room.players[goneUid];
    if (gone.online !== false) fail('다시 연결됐어요.');
    const cur = currentUid(room);
    const goneIdx = room.order.indexOf(goneUid);
    room.order = room.order.filter(u => u !== goneUid);
    room.left = (room.left || []).concat(goneUid);
    addLog(room, `${gone.name}의 연결이 끊겨 게임에서 빠졌어요`, 'system');
    if (room.order.length === 1) {
      room.status = 'ended';
      room.winner = room.order[0];
      room.endReason = 'disconnect';
      room.turn.phase = 'done';
      addLog(room, `${nameOf(room, room.winner)} 승리! (상대 연결 끊김)`, 'system');
      return room;
    }
    if (cur === goneUid) {
      room.turn = { idx: goneIdx % room.order.length, phase: 'roll', dice: null, extra: false, pending: null };
    } else {
      room.turn.idx = room.order.indexOf(cur);
      if (room.turn.phase === 'gift' && room.turn.pending && room.turn.pending.target === goneUid) { room.turn.pending = null; room.turn.phase = 'buy'; }
    }
    return room;
  }

  const api = {
    CARDS, CARD_ORDER, STAGES, START_COINS, START_CARDS, SUPPLY_BY_PLAYERS, SPECIAL_BY_PLAYERS, MAX_PLAYERS, RuleError, forfeit,
    normalize, createRoom, joinRoom, leaveRoom, startGame, backToLobby,
    roll, resolveRoll, chooseLetter, chooseGiftTarget, respondGift, autoGift,
    buy, canBuy, levelUp, canLevelUp, pass, skipAway,
    activeCount, ownedCount, sealedCount, sealableCards, canGive, currentUid
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DubongRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
