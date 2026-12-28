/* 두봉이 키우기 — 규칙 엔진 (화면·Firebase와 분리된 순수 함수)
   players: 사람(이름·색·주사위 색·팀·접속)   sides: 보드판(밀웜·카드·성장)
   개인전이면 사람 1명 = 보드 1개, 팀전이면 팀원이 보드 1개를 같이 쓰고 주사위는 번갈아 굴림.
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
    oven:     { name: '쿠키 오븐',   type: 'green',  dice: [8],      cost: 5,  tags: [],       perTag: '간식',  mult: 3, text: '내 #간식 카드 1장당 밀웜 3' },
    mouse:    { name: '꼬마 들쥐',   type: 'red',    dice: [2],      cost: 1,  tags: ['장난'], steal: 1, text: '굴린 사람에게서 밀웜 1' },
    crow:     { name: '까마귀',      type: 'red',    dice: [4],      cost: 3,  tags: ['장난'], steal: 1, richSteal: 3, richMin: 10, text: '굴린 사람의 밀웜이 10개 이상이면 3, 아니면 1' },
    squirrel: { name: '청설모 패거리', type: 'red',  dice: [8],      cost: 3,  tags: ['장난'], steal: 2, text: '굴린 사람에게서 밀웜 2' },
    raccoon:  { name: '너구리 친구', type: 'red',    dice: [3],      cost: 2,  tags: ['장난'], steal: 1, text: '굴린 사람에게서 밀웜 1' },
    magpie:   { name: '까치 도둑',   type: 'red',    dice: [9, 10],  cost: 3,  tags: ['장난'], steal: 2, text: '굴린 사람에게서 밀웜 2' },
    festival: { name: '두봉 축제',   type: 'purple', dice: [6],      cost: 8,  tags: [], text: '2인: 상대에게서 밀웜 5 · 3~4인: 모두에게서 2씩' },
    letter:   { name: '비밀 편지',   type: 'purple', dice: [6],      cost: 12, tags: [], text: '상대 카드 2장을 상대 차례 2번 동안 봉인' },
    gift:     { name: '선물',        type: 'purple', dice: [6],      cost: 15, tags: [], text: '상대가 카드 1장 또는 밀웜 절반(10개 이상일 때)을 골라서 줌' }
  };
  const CARD_ORDER = ['leaf', 'worm', 'mouse', 'basket', 'raccoon', 'crow', 'ball', 'moss', 'festival', 'letter', 'gift', 'farm', 'oven', 'bath', 'squirrel', 'stream', 'magpie', 'berry', 'pantry'];
  const STAGES = [
    null,
    { name: '아기 두봉', cost: 0,  ability: '' },
    { name: '꼬마 두봉', cost: 10, ability: '능력 1개 선택' },
    { name: '씩씩 두봉', cost: 16, ability: '능력 1개 선택' },
    { name: '반짝 두봉', cost: 25, ability: '능력 1개 선택' },
    { name: '대장 두봉', cost: 32, ability: '승리!' }
  ];
  // 성장할 때 하나씩 고르는 능력 (같은 능력은 한 번만)
  // 기본 규칙: 누구나 주사위 1개/2개 선택, 내 차례 시작에 밀웜 0개면 1개 받기(비상금)
  const ABILITIES = {
    sprout:  { name: '쑥쑥 성장',   icon: '🌱', text: '앞으로의 성장 비용이 3씩 줄어요 (16→13, 25→22, 32→29)', note: '첫 성장 때만 고를 수 있어요' },
    doubles: { name: '더블 보너스', icon: '✨', text: '주사위 2개가 같은 숫자면 한 턴 더' },
    dgift:   { name: '더블 선물',   icon: '🎁', text: '주사위 2개가 같은 숫자면 상대 1명이 카드 1장을 골라서 줘요 (특수 카드 제외)' },
    share:   { name: '나눔 잔치',   icon: '🥣', text: '고르는 즉시 모두의 밀웜을 모아 똑같이 나눠요. 모자라면 은행이 채워줘요 (1회)' },
    reroll:  { name: '다시 굴리기', icon: '🔄', text: '굴린 뒤 다시 굴릴 수 있어요. 쓰면 내 차례 3번 뒤에 다시 쓸 수 있어요' },
    raid:    { name: '가시 습격',   icon: '🦔', text: '내 차례 3번마다 시작할 때 상대 밀웜을 뺏어요. 상대 단계 1→1, 2→2, 3·4→3개 (3~4인은 최대 2명 지정)' },
    focus:   { name: '전문 분야',   icon: '🏷️', text: '#숲·#물가·#간식 중 하나를 정하면 그 태그 카드 수입이 1장당 +1' },
    sniper:  { name: '1등 저격',    icon: '🎯', text: '밀웜이 가장 많은 사람이 내 장난 카드에 걸리면 1장당 +1 더 뺏어요', note: '3인 이상 게임에서만' },
    rest:    { name: '휴식하는 두봉', icon: '💤', text: '카드를 사지도, 성장하지도 않고 넘기면 밀웜 +3 (연속 턴은 안 돼요)' }
  };
  const ABILITY_ORDER = ['sprout', 'doubles', 'dgift', 'share', 'reroll', 'raid', 'focus', 'sniper', 'rest'];
  const FOCUS_TAGS = ['숲', '물가', '간식'];
  const REROLL_COOLDOWN = 3;   // 쓴 턴 포함 3턴: 3번째에 썼으면 6번째부터 다시
  const RAID_EVERY = 3;
  const SPROUT_DISCOUNT = 3;
  const TEAMS = { A: { name: '주황팀', color: '#C4501F' }, B: { name: '파랑팀', color: '#2F6FDB' } };
  const START_COINS = 3;
  const START_CARDS = { leaf: 1, basket: 1 };
  const SUPPLY_BY_SIDES = { 2: 3, 3: 4, 4: 5 };      // 일반 카드 종류별 수량 (보드 수 기준)
  const SPECIAL_BY_SIDES = { 2: 1, 3: 2, 4: 2 };     // 특수 카드 종류별 수량
  const SEAL_TURNS = 2;
  const MAX_PLAYERS = 4;
  const LOG_KEEP = 30;

  class RuleError extends Error {}
  const fail = (msg) => { throw new RuleError(msg); };

  /* ---------- 상태 보정 (Firebase는 빈 배열·0을 지워버리므로 읽을 때마다 채운다) ---------- */
  function normalize(room) {
    if (!room) return room;
    room.players = room.players || {};
    room.joinOrder = room.joinOrder || [];
    room.sides = room.sides || {};
    room.order = room.order || [];
    room.market = room.market || {};
    room.log = room.log || [];
    room.mode = room.mode || 'solo';
    for (const sid of Object.keys(room.sides)) {
      const s = room.sides[sid];
      s.members = s.members || [];
      s.cards = s.cards || {};
      s.seals = s.seals || [];
      s.coins = s.coins || 0;
      s.stage = s.stage || 1;
      s.special = s.special || null;
      s.next = s.next || 0;
      s.abilities = s.abilities || [];
      s.rerollCd = s.rerollCd || 0;
      s.raidCount = s.raidCount || 0;
      s.focusTag = s.focusTag || null;
      s.restedLast = !!s.restedLast;
    }
    if (room.firstRoll) {
      room.firstRoll.contenders = room.firstRoll.contenders || [];
      room.firstRoll.rolls = room.firstRoll.rolls || {};
      room.firstRoll.history = room.firstRoll.history || [];
    }
    if (room.turn) room.turn.dice = room.turn.dice || null;
    return room;
  }

  /* ---------- 조회 도우미 ---------- */
  const sealedCount = (s, id) => s.seals.filter(x => x.id === id).length;
  const ownedCount = (s, id) => s.cards[id] || 0;
  const activeCount = (s, id) => Math.max(0, ownedCount(s, id) - sealedCount(s, id));
  const tagCount = (s, tag) => Object.keys(s.cards).reduce((n, id) => n + (CARDS[id] && CARDS[id].tags.includes(tag) ? ownedCount(s, id) : 0), 0);
  const has = (s, ab) => !!(s && s.abilities && s.abilities.includes(ab));
  const focusBonus = (s, id) => (has(s, 'focus') && s.focusTag && CARDS[id].tags.includes(s.focusTag)) ? 1 : 0;
  const canReroll = (s) => has(s, 'reroll') && !s.rerollCd;
  const priceOf = (s, id) => CARDS[id].cost;
  const levelCost = (s, stage) => Math.max(0, STAGES[stage].cost - (stage > 2 && has(s, 'sprout') ? SPROUT_DISCOUNT : 0));
  const raidAmount = (s) => Math.min(s.stage, 3);
  // 이번 성장에서 고를 수 있는 능력 목록 [{id, ok, why}]
  function abilityChoices(room, s) {
    return ABILITY_ORDER.map(id => {
      let why = null;
      if (has(s, id)) why = '보유 중';
      else if (id === 'sprout' && s.stage !== 1) why = '첫 성장 때만';
      else if (id === 'sniper' && room.order.length < 3) why = '3인 이상 게임만';
      return { id, ok: !why, why };
    }).filter(x => !(x.id === 'sniper' && room.order.length < 3));
  }
  const currentSid = (room) => room.turn ? room.order[room.turn.idx] : null;
  const currentUid = (room) => room.turn ? room.turn.roller : null;
  const sideOf = (room, uid) => Object.keys(room.sides).find(sid => room.sides[sid].members.includes(uid)) || null;
  const otherSides = (room, sid) => room.order.filter(x => x !== sid);
  const sideName = (room, sid) => (room.sides[sid] && room.sides[sid].name) || '?';
  const nameOf = (room, uid) => (room.players[uid] && room.players[uid].name) || '?';

  function addLog(room, text, kind) {
    room.seq = (room.seq || 0) + 1;
    room.log.push({ n: room.seq, text, kind: kind || 'info' });
    if (room.log.length > LOG_KEEP) room.log = room.log.slice(-LOG_KEEP);
  }

  function transfer(room, fromSid, toSid, amount) {
    const from = room.sides[fromSid];
    const paid = Math.max(0, Math.min(from.coins, amount));
    from.coins -= paid;
    room.sides[toSid].coins += paid;
    return paid;
  }

  /* ---------- 방 만들기 / 참가 / 설정 ---------- */
  function createRoom(code, uid, name, color, now, dice) {
    const room = { code, hostUid: uid, status: 'lobby', mode: 'solo', createdAt: now, updatedAt: now, players: {}, joinOrder: [], sides: {}, order: [], market: {}, log: [], seq: 0, round: 0, winner: null, turn: null, lastRoll: null };
    joinRoom(room, uid, name, color, now, dice);
    return room;
  }

  function joinRoom(room, uid, name, color, now, dice) {
    normalize(room);
    const p = room.players[uid];
    if (p) { p.name = name; p.color = color || p.color; p.dice = dice || p.dice; p.online = true; return room; }
    if (room.status !== 'lobby') fail('이미 게임이 시작된 방이에요.');
    if (room.joinOrder.length >= MAX_PLAYERS) fail('방이 가득 찼어요. (최대 4명)');
    const countA = room.joinOrder.filter(u => room.players[u].team === 'A').length;
    const countB = room.joinOrder.length - countA;
    room.players[uid] = { name, color: color || '#8A5A3B', dice: dice || '#FFFFFF', joinedAt: now, online: true, team: countA <= countB ? 'A' : 'B' };
    room.joinOrder.push(uid);
    return room;
  }

  function leaveRoom(room, uid) {
    normalize(room);
    if (room.status === 'playing') fail('게임 중에는 나갈 수 없어요.');
    delete room.players[uid];
    room.joinOrder = room.joinOrder.filter(u => u !== uid);
    if (room.hostUid === uid) room.hostUid = room.joinOrder[0] || null;
    return room;
  }

  function setMode(room, uid, mode) {
    normalize(room);
    if (room.hostUid !== uid) fail('방장만 바꿀 수 있어요.');
    if (room.status !== 'lobby') fail('대기실에서만 바꿀 수 있어요.');
    room.mode = mode === 'team' ? 'team' : 'solo';
    return room;
  }

  function setProfile(room, uid, patch) {
    normalize(room);
    const p = room.players[uid];
    if (!p) fail('참가자가 아니에요.');
    if (room.status !== 'lobby') fail('대기실에서만 바꿀 수 있어요.');
    if (patch.team === 'A' || patch.team === 'B') p.team = patch.team;
    if (patch.dice) p.dice = patch.dice;
    if (patch.color) p.color = patch.color;
    return room;
  }

  function teamCheck(room) {
    const a = room.joinOrder.filter(u => room.players[u].team === 'A').length;
    const b = room.joinOrder.length - a;
    if (room.joinOrder.length < 3) return '팀전은 3명 이상일 때 할 수 있어요.';
    if (!a || !b) return '두 팀 모두 1명 이상 있어야 해요.';
    return null;
  }

  /* ---------- 게임 시작 → 선 정하기(각자 직접 굴림) ---------- */
  function startGame(room, uid) {
    normalize(room);
    if (room.hostUid !== uid) fail('방장만 시작할 수 있어요.');
    if (room.status === 'playing') fail('이미 진행 중이에요.');
    if (room.joinOrder.length < 2) fail('2명 이상 모여야 시작할 수 있어요.');
    if (room.mode === 'team') { const why = teamCheck(room); if (why) fail(why); }

    room.sides = {};
    if (room.mode === 'team') {
      for (const t of ['A', 'B']) {
        room.sides[t] = { name: TEAMS[t].name, color: TEAMS[t].color, members: room.joinOrder.filter(u => room.players[u].team === t), next: 0 };
      }
    } else {
      for (const u of room.joinOrder) room.sides[u] = { name: room.players[u].name, color: room.players[u].color, members: [u], next: 0 };
    }
    for (const sid of Object.keys(room.sides)) Object.assign(room.sides[sid], { coins: START_COINS, stage: 1, cards: Object.assign({}, START_CARDS), seals: [], special: null, abilities: [], rerollCd: 0, raidCount: 0, focusTag: null });
    room.order = Object.keys(room.sides);
    const n = room.order.length;
    room.market = {};
    for (const id of CARD_ORDER) room.market[id] = CARDS[id].type === 'purple' ? SPECIAL_BY_SIDES[n] : SUPPLY_BY_SIDES[n];
    room.status = 'playing';
    room.winner = null; room.endReason = null; room.left = null;
    room.round = 1;
    room.log = [];
    room.lastRoll = null; room.lastLevelUp = null;
    room.startedAt = Date.now();
    room.firstRoll = { round: 1, contenders: room.joinOrder.slice(), rolls: {}, history: [], decided: null };
    room.turn = { idx: 0, roller: null, phase: 'first', dice: null, extra: false, pending: null };
    addLog(room, `게임 시작! (${room.mode === 'team' ? '팀전' : '개인전'}) 모두 주사위를 굴려 순서를 정해요.`, 'system');
    return room;
  }

  function rollFirst(room, uid, rng) {
    normalize(room);
    if (room.status !== 'playing' || room.turn.phase !== 'first') fail('지금은 순서를 정하는 때가 아니에요.');
    const fr = room.firstRoll;
    if (!fr.contenders.includes(uid)) fail('이번에는 굴리지 않아요.');
    if (fr.rolls[uid]) fail('이미 굴렸어요.');
    const v = 1 + Math.floor((rng || Math.random)() * 6);
    fr.rolls[uid] = v;
    room.lastRoll = { uid, dice: [v], sum: v, deltas: {}, lines: [], first: true, n: (room.seq || 0) + 1 };
    addLog(room, `${nameOf(room, uid)} 순서 주사위 ${v}`, 'roll');
    return settleFirst(room);
  }

  function settleFirst(room) {
    const fr = room.firstRoll;
    if (!fr.contenders.length || !fr.contenders.every(u => fr.rolls[u])) return room;
    const top = Math.max(...fr.contenders.map(u => fr.rolls[u]));
    const best = fr.contenders.filter(u => fr.rolls[u] === top);
    fr.history.push(Object.assign({}, fr.rolls));
    if (best.length > 1 && fr.round < 10) {
      fr.round += 1; fr.contenders = best; fr.rolls = {};
      addLog(room, `동점! ${best.map(u => nameOf(room, u)).join(', ')} 다시 굴려요`, 'system');
      return room;
    }
    const firstUid = best[0];
    const sid = sideOf(room, firstUid);
    const side = room.sides[sid];
    fr.decided = firstUid;
    side.next = (side.members.indexOf(firstUid) + 1) % side.members.length;
    room.turn = { idx: room.order.indexOf(sid), roller: firstUid, phase: 'roll', dice: null, extra: false, pending: null };
    addLog(room, `${nameOf(room, firstUid)}${room.mode === 'team' ? '(' + side.name + ')' : ''}부터 시작해요!`, 'system');
    return room;
  }

  function backToLobby(room, uid) {
    normalize(room);
    if (room.hostUid !== uid) fail('방장만 할 수 있어요.');
    if (room.status === 'playing') fail('게임이 진행 중이에요.');
    (room.left || []).forEach(u => { delete room.players[u]; room.joinOrder = room.joinOrder.filter(x => x !== u); });
    room.status = 'lobby'; room.turn = null; room.winner = null; room.lastRoll = null; room.lastLevelUp = null;
    room.log = []; room.endReason = null; room.firstRoll = null; room.left = null; room.sides = {}; room.order = [];
    return room;
  }

  /* ---------- 주사위 + 정산 ---------- */
  function requireTurn(room, uid, phase) {
    normalize(room);
    if (room.status !== 'playing') fail('진행 중인 게임이 아니에요.');
    if (room.turn.phase === 'first') fail('먼저 순서를 정해야 해요.');
    if (currentUid(room) !== uid) fail(room.mode === 'team' && sideOf(room, uid) === currentSid(room) ? '이번 주사위는 팀원 차례예요.' : '내 차례가 아니에요.');
    if (phase && room.turn.phase !== phase) fail('지금은 할 수 없는 행동이에요.');
  }

  function rollDice(count, rng) {
    const r = rng || Math.random, dice = [];
    for (let i = 0; i < count; i++) dice.push(1 + Math.floor(r() * 6));
    return dice;
  }

  function roll(room, uid, numDice, rng) {
    requireTurn(room, uid, 'roll');
    const sid = currentSid(room);
    const me = room.sides[sid];
    if (me.coins === 0 && !room.turn.savingsGiven) { me.coins = 1; room.turn.savingsGiven = true; addLog(room, `${me.name}의 비상금: 밀웜이 0개라 1개 받았어요`, 'gain'); }
    const count = numDice === 2 ? 2 : 1;
    const dice = rollDice(count, rng);
    if (canReroll(me) && !room.turn.rerolled) {
      // 결과를 보여주고 '다시 굴리기 / 이대로' 를 고르게 함
      room.turn.dice = dice;
      room.turn.phase = 'rerollAsk';
      room.lastRoll = { uid, sid, dice, sum: dice.reduce((a, b) => a + b, 0), deltas: {}, lines: ['다시 굴릴지 고르는 중…'], preview: true, n: (room.seq || 0) + 1 };
      addLog(room, `${nameOf(room, uid)} 주사위 ${dice.join(' + ')} (다시 굴리기 가능)`, 'roll');
      return room;
    }
    return resolveRoll(room, uid, dice);
  }

  function keepRoll(room, uid) {
    requireTurn(room, uid, 'rerollAsk');
    room.turn.phase = 'roll';
    room.turn.rerolled = true;
    return resolveRoll(room, uid, room.turn.dice, true);
  }

  function reroll(room, uid, rng) {
    requireTurn(room, uid, 'rerollAsk');
    const dice = rollDice(room.turn.dice.length, rng);
    room.turn.phase = 'roll';
    room.turn.rerolled = true;
    room.sides[currentSid(room)].rerollCd = REROLL_COOLDOWN;
    addLog(room, `${nameOf(room, uid)}이(가) 다시 굴려요!`, 'system');
    return resolveRoll(room, uid, dice);
  }

  /* 주사위 눈이 정해진 뒤 정산 (테스트에서 눈을 지정할 수 있게 분리) */
  function resolveRoll(room, uid, dice, kept) {
    requireTurn(room, uid, 'roll');
    const sum = dice.reduce((a, b) => a + b, 0);
    const mySid = currentSid(room);
    const me = room.sides[mySid];
    const deltas = {};
    room.order.forEach(s => { deltas[s] = 0; });
    const lines = [];
    const add = (s, v) => { deltas[s] += v; };
    room.turn.dice = dice;
    addLog(room, `${nameOf(room, uid)} 주사위 ${dice.join(' + ')}${dice.length > 1 ? ' = ' + sum : ''}`, 'roll');

    // 1) 장난: 굴린 보드 바로 앞 보드부터 거꾸로. 굴린 쪽 밀웜이 바닥나면 더 못 가져감
    const n = room.order.length;
    const myIdx = room.order.indexOf(mySid);
    const richest = Math.max(...room.order.map(x => room.sides[x].coins));
    const iAmRichest = n >= 3 && me.coins > 0 && me.coins === richest;
    for (let k = 1; k < n; k++) {
      const os = room.order[(myIdx - k + n) % n];
      const op = room.sides[os];
      for (const id of Object.keys(op.cards)) {
        const c = CARDS[id];
        if (!c || c.type !== 'red' || !c.dice.includes(sum)) continue;
        const cnt = activeCount(op, id);
        if (!cnt) continue;
        const extra = (iAmRichest && has(op, 'sniper')) ? cnt : 0;
        const per = (c.richSteal && me.coins >= c.richMin) ? c.richSteal : c.steal;
        const paid = transfer(room, mySid, os, cnt * per + extra);
        add(os, paid); add(mySid, -paid);
        const note = extra ? ` (1등 저격 +${extra})` : '';
        lines.push(paid > 0 ? `${op.name}의 ${c.name}: ${me.name}에게서 밀웜 ${paid}${note}` : `${op.name}의 ${c.name} 발동 → ${me.name}의 밀웜이 0이라 못 가져감`);
      }
    }

    // 2) 채집(모든 보드) + 돌봄(굴린 보드)
    for (const s of room.order) {
      const p = room.sides[s];
      for (const id of Object.keys(p.cards)) {
        const c = CARDS[id];
        if (!c || !c.dice.includes(sum)) continue;
        if (c.type === 'blue' || (c.type === 'green' && s === mySid)) {
          const cnt = activeCount(p, id);
          const sealed = ownedCount(p, id) - cnt;
          if (sealed > 0) lines.push(`${p.name}의 ${c.name} ${sealed}장은 봉인 중`);
          if (!cnt) continue;
          let each;
          if (c.perCard) each = c.mult * ownedCount(p, c.perCard);
          else if (c.perTag) each = c.mult * tagCount(p, c.perTag);
          else each = c.gain;
          each += focusBonus(p, id);
          const got = each * cnt;
          if (got > 0) { p.coins += got; add(s, got); lines.push(`${p.name}의 ${c.name}${cnt > 1 ? ' ×' + cnt : ''}: 은행에서 밀웜 +${got}`); }
        }
      }
    }

    // 3) 특수 (6, 굴린 보드)
    let pending = null;
    if (sum === 6 && me.special) {
      const sp = me.special;
      const opps = otherSides(room, mySid);
      if (sp === 'festival') {
        if (opps.length === 1) {
          const paid = transfer(room, opps[0], mySid, 5); add(opps[0], -paid); add(mySid, paid);
          lines.push(`두봉 축제: ${sideName(room, opps[0])}에게서 밀웜 ${paid}`);
        } else {
          for (const o of opps) { const paid = transfer(room, o, mySid, 2); add(o, -paid); add(mySid, paid); }
          lines.push('두봉 축제: 모두에게서 밀웜 2씩');
        }
      } else if (sp === 'letter') {
        if (opps.some(o => sealableCards(room.sides[o]).length > 0)) { pending = { type: 'letter' }; lines.push('비밀 편지 발동! 봉인할 카드를 골라요'); }
        else lines.push('비밀 편지 발동, 하지만 봉인할 카드가 없어요');
      } else if (sp === 'gift') {
        const giftable = opps.filter(o => canGive(room.sides[o]));
        if (giftable.length === 0) lines.push('선물 발동, 하지만 줄 수 있는 상대가 없어요');
        else if (opps.length === 1) { pending = { type: 'gift', target: opps[0] }; lines.push(`선물 발동! ${sideName(room, opps[0])}이(가) 줄 것을 골라요`); }
        else { pending = { type: 'giftTarget' }; lines.push('선물 발동! 선물 받을 상대를 골라요'); }
      }
    }

    lines.forEach(t => addLog(room, t, 'gain'));
    if (!lines.length) addLog(room, '아무 카드도 발동하지 않았어요', 'gain');
    room.lastRoll = { uid, sid: mySid, dice, sum, deltas, lines: lines.length ? lines : ['아무 카드도 발동하지 않았어요'], kept: !!kept, n: room.seq };
    const dbl = dice.length === 2 && dice[0] === dice[1];
    room.turn.dgift = !!(dbl && has(me, 'dgift'));
    room.turn.pending = pending;
    room.turn.phase = pending ? pending.type : 'buy';
    if (!pending) afterSpecial(room);
    return room;
  }

  /* 특수카드 처리가 끝난 뒤: 더블 선물 */
  function afterSpecial(room) {
    room.turn.pending = null;
    room.turn.phase = 'buy';
    if (!room.turn.dgift) return room;
    room.turn.dgift = false;
    const mySid = currentSid(room);
    const opps = otherSides(room, mySid).filter(o => canGiveCard(room.sides[o]));
    if (!opps.length) { addLog(room, '더블 선물 발동, 하지만 카드를 줄 수 있는 상대가 없어요', 'special'); return room; }
    if (otherSides(room, mySid).length === 1) {
      room.turn.pending = { type: 'gift', target: opps[0], cardOnly: true };
      room.turn.phase = 'gift';
      addLog(room, `더블 선물! ${sideName(room, opps[0])}이(가) 줄 카드를 골라요`, 'special');
    } else {
      room.turn.pending = { type: 'giftTarget', cardOnly: true };
      room.turn.phase = 'giftTarget';
      addLog(room, '더블 선물! 카드를 받을 상대를 골라요', 'special');
    }
    return room;
  }

  /* ---------- 특수카드 후속 처리 ---------- */
  function sealableCards(s) {
    return Object.keys(s.cards).filter(id => CARDS[id] && CARDS[id].type !== 'purple' && activeCount(s, id) > 0);
  }
  function canGiveCard(s) {
    return Object.keys(s.cards).some(id => CARDS[id] && CARDS[id].type !== 'purple' && ownedCount(s, id) > 0);
  }
  function canGive(s) {
    return s.coins >= 10 || Object.keys(s.cards).some(id => CARDS[id] && CARDS[id].type !== 'purple' && ownedCount(s, id) > 0);
  }

  function chooseLetter(room, uid, targetSid, cardIds) {
    requireTurn(room, uid, 'letter');
    if (targetSid === currentSid(room) || !room.sides[targetSid] || !room.order.includes(targetSid)) fail('봉인할 상대를 골라주세요.');
    const t = room.sides[targetSid];
    const avail = {};
    sealableCards(t).forEach(id => { avail[id] = activeCount(t, id); });
    const totalAvail = Object.values(avail).reduce((a, b) => a + b, 0);
    const need = Math.min(2, totalAvail);
    if (!Array.isArray(cardIds) || cardIds.length !== need) fail(`카드 ${need}장을 골라주세요.`);
    for (const id of cardIds) { if (!avail[id]) fail('봉인할 수 없는 카드예요.'); avail[id]--; }
    cardIds.forEach(id => t.seals.push({ id, left: SEAL_TURNS }));
    addLog(room, `${nameOf(room, uid)}의 비밀 편지: ${t.name}의 ${cardIds.map(id => CARDS[id].name).join(', ')} 봉인 (상대 차례 2번)`, 'special');
    return afterSpecial(room);
  }

  function chooseGiftTarget(room, uid, targetSid) {
    requireTurn(room, uid, 'giftTarget');
    if (targetSid === currentSid(room) || !room.order.includes(targetSid)) fail('상대를 골라주세요.');
    const cardOnly = !!(room.turn.pending && room.turn.pending.cardOnly);
    if (!(cardOnly ? canGiveCard : canGive)(room.sides[targetSid])) fail('그쪽은 줄 수 있는 게 없어요.');
    room.turn.pending = { type: 'gift', target: targetSid, cardOnly };
    room.turn.phase = 'gift';
    addLog(room, `${sideName(room, targetSid)}이(가) 선물을 골라요`, 'special');
    return room;
  }

  function respondGift(room, uid, choice) {
    normalize(room);
    if (room.status !== 'playing' || !room.turn || room.turn.phase !== 'gift') fail('지금은 선물할 차례가 아니에요.');
    const pend = room.turn.pending;
    if (!pend || sideOf(room, uid) !== pend.target) fail('선물을 고를 사람이 아니에요.');
    return giveGift(room, pend.target, choice, nameOf(room, uid));
  }

  function giveGift(room, giverSid, choice, who) {
    const giver = room.sides[giverSid];
    const toSid = currentSid(room);
    const to = room.sides[toSid];
    const label = room.mode === 'team' ? `${giver.name}(${who})` : giver.name;
    const cardOnly = !!(room.turn.pending && room.turn.pending.cardOnly);
    if (choice && choice.kind === 'coins') {
      if (cardOnly) fail('더블 선물은 카드로만 줄 수 있어요.');
      if (giver.coins < 10) fail('밀웜이 10개 이상일 때만 밀웜으로 줄 수 있어요.');
      const amt = Math.floor(giver.coins / 2);
      giver.coins -= amt; to.coins += amt;
      addLog(room, `${label}이(가) ${to.name}에게 밀웜 ${amt}개를 선물했어요`, 'special');
    } else if (choice && choice.kind === 'card') {
      const id = choice.id;
      if (!CARDS[id] || CARDS[id].type === 'purple' || ownedCount(giver, id) < 1) fail('줄 수 없는 카드예요.');
      giver.cards[id] -= 1;
      if (giver.cards[id] <= 0) delete giver.cards[id];
      if (sealedCount(giver, id) > ownedCount(giver, id)) {
        const i = giver.seals.findIndex(s => s.id === id);
        if (i >= 0) giver.seals.splice(i, 1);
      }
      to.cards[id] = (to.cards[id] || 0) + 1;
      addLog(room, `${label}이(가) ${to.name}에게 ${CARDS[id].name}을(를) 선물했어요`, 'special');
    } else fail('줄 것을 골라주세요.');
    return afterSpecial(room);
  }

  function autoGift(s) {
    const ids = Object.keys(s.cards).filter(id => CARDS[id] && CARDS[id].type !== 'purple' && ownedCount(s, id) > 0);
    if (ids.length) { ids.sort((a, b) => CARDS[a].cost - CARDS[b].cost); return { kind: 'card', id: ids[0] }; }
    return { kind: 'coins' };
  }

  /* ---------- 구매 / 레벨업 / 턴 종료 ---------- */
  function canBuy(room, uid, id) {
    const sid = sideOf(room, uid);
    const p = room.sides[sid];
    const c = CARDS[id];
    if (!p) return '참가자가 아니에요.';
    if (!c) return '없는 카드예요.';
    if ((room.market[id] || 0) <= 0) return '다 팔렸어요.';
    if (p.coins < priceOf(p, id)) return '밀웜이 부족해요.';
    if (c.type === 'purple' && p.special) return '특수 카드는 한 게임에 1장만 가질 수 있어요.';
    return null;
  }

  function buy(room, uid, id) {
    requireTurn(room, uid, 'buy');
    const why = canBuy(room, uid, id);
    if (why) fail(why);
    const p = room.sides[currentSid(room)];
    const c = CARDS[id];
    const price = priceOf(p, id);
    p.coins -= price;
    p.cards[id] = (p.cards[id] || 0) + 1;
    room.market[id] -= 1;
    if (c.type === 'purple') p.special = id;
    addLog(room, `${nameOf(room, uid)}${room.mode === 'team' ? '(' + p.name + ')' : ''}이(가) ${c.name}을(를) 들였어요 (밀웜 -${price}${price < c.cost ? ', 할인' : ''})`, 'buy');
    return endTurn(room);
  }

  function canLevelUp(room, uid) {
    const p = room.sides[sideOf(room, uid)];
    if (!p) return '참가자가 아니에요.';
    if (p.stage >= 5) return '이미 대장 두봉이에요.';
    if (p.coins < levelCost(p, p.stage + 1)) return '밀웜이 부족해요.';
    return null;
  }

  function levelUp(room, uid, ability, opt) {
    requireTurn(room, uid, 'buy');
    const why = canLevelUp(room, uid);
    if (why) fail(why);
    const sid = currentSid(room);
    const p = room.sides[sid];
    const next = STAGES[p.stage + 1];
    const needPick = p.stage + 1 < 5;
    if (needPick) {
      if (!ABILITIES[ability]) fail('성장할 때 얻을 능력을 골라주세요.');
      const ch = abilityChoices(room, p).find(x => x.id === ability);
      if (!ch || !ch.ok) fail(ch && ch.why === '보유 중' ? '이미 가진 능력이에요.' : '지금은 고를 수 없는 능력이에요.');
      if (ability === 'focus' && !FOCUS_TAGS.includes(opt)) fail('전문 분야 태그를 골라주세요.');
    }
    const cost = levelCost(p, p.stage + 1);
    p.coins -= cost;
    p.stage += 1;
    if (needPick) p.abilities.push(ability);
    addLog(room, `${p.name}의 두봉이가 ${next.name}(으)로 자랐어요!${needPick ? ` 새 능력: ${ABILITIES[ability].name}${ability === 'focus' ? ' #' + opt : ''}` : ''} (밀웜 -${cost})`, 'level');
    room.lastLevelUp = { sid, uid, stage: p.stage, ability: needPick ? ability : null, n: room.seq };
    if (needPick && ability === 'focus') p.focusTag = opt;
    if (needPick && ability === 'raid') p.raidCount = 1;   // 성장한 턴이 1번째
    if (needPick && ability === 'share') {
      const total = room.order.reduce((a, x) => a + room.sides[x].coins, 0);
      const each = Math.ceil(total / room.order.length);
      room.order.forEach(x => { room.sides[x].coins = each; });
      addLog(room, `나눔 잔치! 모두의 밀웜 ${total}개를 모아 ${room.order.length}명에게 ${each}개씩${each * room.order.length > total ? ` (은행이 ${each * room.order.length - total}개 보탬)` : ''}`, 'special');
      room.lastShare = { sid, total, each, n: room.seq };
    }
    if (p.stage >= 5) {
      room.status = 'ended';
      room.winner = sid;
      room.endReason = 'grow';
      room.turn.phase = 'done';
      addLog(room, `${p.name} 승리! 대장 두봉 탄생`, 'system');
      return room;
    }
    return endTurn(room);
  }

  function pass(room, uid) {
    requireTurn(room, uid, 'buy');
    const p = room.sides[currentSid(room)];
    if (has(p, 'rest') && !p.restedLast) { p.coins += 3; room.turn.rested = true; addLog(room, `${nameOf(room, uid)}의 두봉이가 쉬었어요. 휴식하는 두봉: 밀웜 +3`, 'gain'); }
    else if (has(p, 'rest')) addLog(room, `${nameOf(room, uid)}은(는) 아무것도 사지 않았어요 (휴식은 연속으로 못 받아요)`, 'info');
    else addLog(room, `${nameOf(room, uid)}은(는) 아무것도 사지 않았어요`, 'info');
    return endTurn(room);
  }

  // 팀전: 그 팀의 다음 주사위 담당 (접속 중인 사람 우선)
  function nextRoller(room, sid) {
    const s = room.sides[sid];
    const m = s.members;
    for (let k = 0; k < m.length; k++) {
      const i = (s.next + k) % m.length;
      const u = m[i];
      if (!room.players[u] || room.players[u].online !== false || k === m.length - 1) { s.next = (i + 1) % m.length; return u; }
    }
    return m[0];
  }

  function endTurn(room) {
    const sid = currentSid(room);
    const p = room.sides[sid];
    p.seals = p.seals.map(s => ({ id: s.id, left: s.left - 1 })).filter(s => s.left > 0);
    if (p.rerollCd > 0 && !room.turn.extra) p.rerollCd -= 1;
    p.restedLast = !!room.turn.rested;
    const dice = room.turn.dice || [];
    const doubles = dice.length === 2 && dice[0] === dice[1];
    if (doubles && has(p, 'doubles')) {
      addLog(room, `더블! ${nameOf(room, room.turn.roller)}이(가) 한 번 더 해요`, 'system');
      room.turn = { idx: room.turn.idx, roller: room.turn.roller, phase: 'roll', dice: null, extra: true, pending: null, rerolled: false };
      return room;
    }
    const nextIdx = (room.turn.idx + 1) % room.order.length;
    if (nextIdx === 0) room.round = (room.round || 1) + 1;
    room.turn = { idx: nextIdx, roller: nextRoller(room, room.order[nextIdx]), phase: 'roll', dice: null, extra: false, pending: null };
    return startTurn(room);
  }

  /* 차례 시작: 가시 습격 카운트 */
  function startTurn(room) {
    const sid = currentSid(room);
    const p = room.sides[sid];
    if (!has(p, 'raid')) return room;
    p.raidCount += 1;
    if (p.raidCount < RAID_EVERY) return room;
    p.raidCount = 0;
    const opps = otherSides(room, sid);
    if (opps.length <= 2) return doRaid(room, opps);
    room.turn.phase = 'raid';
    addLog(room, `${p.name}의 가시 습격! 밀웜을 뺏을 상대를 최대 2명 골라요`, 'special');
    return room;
  }

  function doRaid(room, targets) {
    const sid = currentSid(room);
    const p = room.sides[sid];
    const parts = targets.map(o => {
      const t = room.sides[o];
      const paid = transfer(room, o, sid, raidAmount(t));
      return paid > 0 ? `${t.name}에게서 ${paid}` : `${t.name}은(는) 밀웜이 없어 못 가져감`;
    });
    addLog(room, `${p.name}의 가시 습격: ${parts.join(', ')}`, 'special');
    room.lastRaid = { sid, text: parts.join(', '), n: room.seq };
    room.turn.phase = 'roll';
    return room;
  }

  function chooseRaid(room, uid, targets) {
    requireTurn(room, uid, 'raid');
    const sid = currentSid(room);
    if (!Array.isArray(targets) || targets.length < 1 || targets.length > 2) fail('상대를 1~2명 골라주세요.');
    if (new Set(targets).size !== targets.length || targets.some(t => t === sid || !room.order.includes(t))) fail('상대를 다시 골라주세요.');
    return doRaid(room, targets);
  }

  /* 자리 비운 사람 대신 진행 (다른 참가자가 누름) */
  function skipAway(room, byUid) {
    normalize(room);
    if (room.status !== 'playing') fail('진행 중인 게임이 아니에요.');
    if (!room.players[byUid]) fail('참가자가 아니에요.');
    const ph = room.turn.phase;
    if (ph === 'first') {
      const fr = room.firstRoll;
      fr.contenders.filter(u => !fr.rolls[u]).forEach(u => { fr.rolls[u] = 1 + Math.floor(Math.random() * 6); addLog(room, `${nameOf(room, u)} 대신 굴림: ${fr.rolls[u]}`, 'roll'); });
      return settleFirst(room);
    }
    if (ph === 'gift') {
      const t = room.turn.pending.target;
      return giveGift(room, t, autoGift(room.sides[t]), '자동');
    }
    if (ph === 'rerollAsk') return keepRoll(room, currentUid(room));
    if (ph === 'raid') {
      const sid = currentSid(room);
      const t = otherSides(room, sid).sort((a, b) => room.sides[b].coins - room.sides[a].coins).slice(0, 2);
      return doRaid(room, t);
    }
    const cur = currentUid(room);
    if (ph === 'letter' || ph === 'giftTarget') {
      addLog(room, `${nameOf(room, cur)}이(가) 자리를 비워 특수 카드를 건너뛰었어요`, 'system');
      room.turn.dgift = false;
      afterSpecial(room);
    }
    addLog(room, `${nameOf(room, cur)}의 차례를 건너뛰었어요`, 'system');
    return endTurn(room);
  }

  /* 연결이 끊긴 사람을 게임에서 제외. 팀원이 남아 있으면 팀은 계속, 보드가 1개만 남으면 승리 */
  function forfeit(room, byUid, goneUid) {
    normalize(room);
    if (room.status !== 'playing') fail('진행 중인 게임이 아니에요.');
    const sid = sideOf(room, goneUid);
    if (!sid || byUid === goneUid || !room.order.includes(sid)) fail('제외할 수 없어요.');
    const gone = room.players[goneUid];
    if (!gone || gone.online !== false) fail('다시 연결됐어요.');
    const side = room.sides[sid];
    const wasRoller = room.turn.roller === goneUid;
    const curSid = currentSid(room);
    side.members = side.members.filter(u => u !== goneUid);
    side.next = side.members.length ? side.next % side.members.length : 0;
    room.left = (room.left || []).concat(goneUid);
    if (room.firstRoll) {
      room.firstRoll.contenders = room.firstRoll.contenders.filter(u => u !== goneUid);
      delete room.firstRoll.rolls[goneUid];
    }
    addLog(room, `${gone.name}의 연결이 끊겨 게임에서 빠졌어요`, 'system');

    if (!side.members.length) {
      const goneIdx = room.order.indexOf(sid);
      room.order = room.order.filter(x => x !== sid);
      if (room.order.length === 1) {
        room.status = 'ended';
        room.winner = room.order[0];
        room.endReason = 'disconnect';
        room.turn.phase = 'done';
        addLog(room, `${sideName(room, room.winner)} 승리! (상대 연결 끊김)`, 'system');
        return room;
      }
      if (room.turn.phase === 'first') return settleFirst(room);
      if (curSid === sid) {
        const idx = goneIdx % room.order.length;
        room.turn = { idx, roller: nextRoller(room, room.order[idx]), phase: 'roll', dice: null, extra: false, pending: null };
        startTurn(room);
      } else {
        room.turn.idx = room.order.indexOf(curSid);
        if (room.turn.phase === 'gift' && room.turn.pending && room.turn.pending.target === sid) afterSpecial(room);
      }
      return room;
    }
    if (room.turn.phase === 'first') return settleFirst(room);
    if (wasRoller) {
      // 팀원이 이어서 굴림 (진행 중이던 단계 그대로)
      room.turn.roller = nextRoller(room, sid);
      addLog(room, `${nameOf(room, room.turn.roller)}이(가) 이어서 해요`, 'system');
    }
    return room;
  }

  const api = {
    CARDS, CARD_ORDER, STAGES, ABILITIES, ABILITY_ORDER, FOCUS_TAGS, TEAMS, has, priceOf, levelCost, abilityChoices, raidAmount, chooseRaid, canGiveCard, keepRoll, reroll, canReroll, START_COINS, START_CARDS, SUPPLY_BY_SIDES, SPECIAL_BY_SIDES, MAX_PLAYERS, RuleError,
    normalize, createRoom, joinRoom, leaveRoom, setMode, setProfile, teamCheck, startGame, rollFirst, backToLobby,
    roll, resolveRoll, chooseLetter, chooseGiftTarget, respondGift, autoGift,
    buy, canBuy, levelUp, canLevelUp, pass, skipAway, forfeit,
    activeCount, ownedCount, sealedCount, sealableCards, canGive, currentUid, currentSid, sideOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DubongRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
