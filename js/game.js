/* 두봉이 키우기 — 화면 + Firebase 실시간 연동
   방 데이터: dubongRooms/{4자리 코드}
   모든 변경은 방 전체 트랜잭션 + rules.js 로 처리 → 두 사람이 동시에 눌러도 꼬이지 않음 */
(function () {
  'use strict';
  const R = window.DubongRules;
  const IMG = 'img/';
  const COLORS = ['#8A5A3B', '#2F6FDB', '#23804A', '#C4501F'];
  const TYPE_LABEL = { blue: '채집', green: '돌봄', red: '장난', purple: '특수' };
  const TYPE_COLOR = { blue: '#2F6FDB', green: '#23804A', red: '#C4501F', purple: '#7A5AC8' };
  const AWAY_MS = 90 * 1000;
  const FORFEIT_MS = 20 * 1000; // 연결이 끊긴 채 20초가 지나면 기권 처리
  const COIN = '<svg class="coin" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" fill="#F2C94C" stroke="#A97E0C" stroke-width="1.5"/><path d="M6.5 14c1.5-3 3.5-1 5-3.2s3.5-2.2 5.5 0" stroke="#9A5A1E" stroke-width="2.6" fill="none" stroke-linecap="round"/></svg>';

  /* ---------- 저장소 (Firebase, 또는 테스트용 모의 저장소) ---------- */
  const configured = typeof FIREBASE_CONFIG !== 'undefined' && FIREBASE_CONFIG.apiKey && !/여기에/.test(FIREBASE_CONFIG.apiKey);
  if (!window.DUBONG_MOCK && !configured) {
    document.addEventListener('DOMContentLoaded', () => { const t = document.getElementById('toasts'); if (t) t.insertAdjacentHTML('afterend', '<div class="setup">Firebase 설정이 아직 없어요. <b>firebase-config.js</b>에 값을 넣어주세요.<br><a href="?mock=1">설정 없이 혼자 테스트하기 (같은 브라우저 탭 2개)</a></div>'); });
  }
  const Store = (window.DUBONG_MOCK || !configured) ? makeMockStore() : makeFirebaseStore();

  function makeFirebaseStore() {
    firebase.initializeApp(FIREBASE_CONFIG);
    const auth = firebase.auth();
    const db = firebase.database();
    const ready = new Promise((resolve, reject) => {
      auth.onAuthStateChanged(u => { if (u) resolve(u.uid); });
      auth.signInAnonymously().catch(reject);
    });
    const roomRef = code => db.ref('dubongRooms/' + code);
    return {
      ready,
      watch(code, cb) { const ref = roomRef(code); const h = ref.on('value', s => cb(s.val())); return () => ref.off('value', h); },
      async tx(code, fn) {
        let err = null;
        const res = await roomRef(code).transaction(cur => {
          err = null;
          try { return fn(cur); } catch (e) { err = e; return; }
        });
        if (err) throw err;
        return res.snapshot.val();
      },
      presence(code, uid) {
        const ref = db.ref('dubongRooms/' + code + '/players/' + uid + '/online');
        const conn = db.ref('.info/connected');
        const h = conn.on('value', s => {
          if (s.val() !== true) return;
          ref.onDisconnect().set(false).then(() => roomRef(code).child('players/' + uid).once('value')).then(ps => { if (ps.exists()) ref.set(true); }).catch(() => {});
        });
        return () => { conn.off('value', h); ref.onDisconnect().cancel(); };
      },
      remove(code) { return roomRef(code).remove(); },
      get(code) { return roomRef(code).get().then(s => s.val()); }
    };
  }

  // 같은 브라우저의 여러 탭끼리 localStorage로 주고받는 가짜 DB (오프라인 테스트용)
  function makeMockStore() {
    const key = c => 'dubongMock_' + c;
    const read = c => { try { return JSON.parse(localStorage.getItem(key(c))); } catch (e) { return null; } };
    const strip = v => JSON.parse(JSON.stringify(v, (k, x) => (x === null || (Array.isArray(x) && !x.length)) ? undefined : x));
    let uid = sessionStorage.getItem('dubongMockUid');
    if (!uid) { uid = 'm' + Math.random().toString(36).slice(2, 8); sessionStorage.setItem('dubongMockUid', uid); }
    const subs = {};
    const emit = c => (subs[c] || []).forEach(cb => cb(read(c)));
    window.addEventListener('storage', e => { if (e.key && e.key.startsWith('dubongMock_')) emit(e.key.slice(11)); });
    return {
      ready: Promise.resolve(uid),
      watch(c, cb) { (subs[c] = subs[c] || []).push(cb); setTimeout(() => cb(read(c)), 0); return () => { subs[c] = subs[c].filter(x => x !== cb); }; },
      async tx(c, fn) { const next = fn(read(c)); if (next === undefined) return read(c); if (next === null) localStorage.removeItem(key(c)); else localStorage.setItem(key(c), JSON.stringify(strip(next))); emit(c); return read(c); },
      presence(c, u) { this.tx(c, r => { if (r && r.players && r.players[u]) r.players[u].online = true; return r || undefined; }); return () => {}; },
      remove(c) { localStorage.removeItem(key(c)); emit(c); },
      get(c) { return Promise.resolve(read(c)); }
    };
  }

  /* ---------- 상태 ---------- */
  const S = {
    uid: null, code: null, room: null, unwatch: null, unpresence: null,
    name: '', color: COLORS[0],
    sheet: null,           // 'shop' | {player: uid}
    letter: { target: null, picks: [] },
    seenRoll: 0, seenLevel: 0, seenLog: 0, seenFirst: 0, seenEnd: '', turnKey: '', offSeen: {}, busy: false
  };
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function toast(msg, kind) {
    const t = document.createElement('div');
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.textContent = msg;
    $('toasts').appendChild(t);
    setTimeout(() => t.classList.add('out'), 2200);
    setTimeout(() => t.remove(), 2600);
  }

  async function act(fn) {
    if (S.busy) return;
    S.busy = true;
    try {
      await Store.tx(S.code, cur => {
        if (!cur) throw new R.RuleError('방이 사라졌어요.');
        const room = R.normalize(cur);
        fn(room);
        room.updatedAt = Date.now();
        return room;
      });
    } catch (e) {
      toast(e instanceof R.RuleError ? e.message : '연결이 불안정해요. 다시 눌러주세요.', 'err');
      if (!(e instanceof R.RuleError)) console.error(e);
    } finally { S.busy = false; render(); }
  }

  /* ---------- 입장 ---------- */
  function loadName() { return localStorage.getItem('dubong_name') || ''; }

  async function createRoom() {
    const name = readName(); if (!name) return;
    for (let tries = 0; tries < 8; tries++) {
      const code = String(1000 + Math.floor(Math.random() * 9000));
      let made = false;
      try {
        await Store.tx(code, cur => {
          made = false;
          const stale = cur && (cur.status === 'ended' || Date.now() - (cur.updatedAt || 0) > 6 * 3600 * 1000);
          if (cur && !stale) return; // 사용 중인 코드 → 다른 코드로
          made = true;
          return R.createRoom(code, S.uid, name, S.color, Date.now());
        });
      } catch (e) { console.error(e); toast('방을 만들지 못했어요. 인터넷 연결을 확인해주세요.', 'err'); return; }
      if (made) return enterRoom(code);
    }
    toast('방 코드를 만들지 못했어요. 다시 시도해주세요.', 'err');
  }

  async function joinRoom(code) {
    const name = readName(); if (!name) return;
    code = String(code || '').trim();
    if (!/^\d{4}$/.test(code)) { toast('4자리 방 코드를 입력해주세요.', 'err'); return; }
    try {
      let missing = false;
      await Store.tx(code, cur => {
        missing = false;
        if (!cur) { missing = true; return null; }
        return R.joinRoom(R.normalize(cur), S.uid, name, S.color, Date.now());
      });
      if (missing) { toast('그런 방이 없어요. 코드를 확인해주세요.', 'err'); return; }
      enterRoom(code);
    } catch (e) { toast(e instanceof R.RuleError ? e.message : '참가하지 못했어요.', 'err'); }
  }

  function readName() {
    const n = ($('in-name').value || '').trim().slice(0, 10);
    if (!n) { toast('이름을 입력해주세요.', 'err'); return null; }
    S.name = n; localStorage.setItem('dubong_name', n);
    return n;
  }

  function enterRoom(code) {
    S.code = code;
    localStorage.setItem('dubong_lastRoom', code);
    history.replaceState(null, '', location.pathname + '?room=' + code + (window.DUBONG_MOCK ? '&mock=1' : ''));
    if (S.unwatch) S.unwatch();
    S.unwatch = Store.watch(code, room => { S.room = room ? R.normalize(room) : null; onRoomChange(); });
    S.unpresence = Store.presence(code, S.uid);
  }

  function leave() {
    const code = S.code, room = S.room;
    if (S.unwatch) { S.unwatch(); S.unwatch = null; }
    if (room && room.status !== 'playing' && room.players[S.uid]) {
      Store.tx(code, cur => {
        if (!cur) return null;
        const r = R.leaveRoom(R.normalize(cur), S.uid);
        return r.order.length ? r : null;
      }).catch(() => {});
    }
    if (S.unwatch) S.unwatch();
    if (S.unpresence) S.unpresence();
    S.code = null; S.room = null; S.sheet = null;
    localStorage.removeItem('dubong_lastRoom');
    history.replaceState(null, '', location.pathname + (window.DUBONG_MOCK ? '?mock=1' : ''));
    render();
  }

  /* ---------- 방 변화 감지 (연출) ---------- */
  function onRoomChange() {
    const room = S.room;
    if (S.code && !room) { toast('방이 닫혔어요.', 'err'); leave(); return; }
    if (room && room.lastRoll && room.lastRoll.n !== S.seenRoll) {
      const first = S.seenRoll === 0;
      S.seenRoll = room.lastRoll.n;
      if (!first) {
        const d = room.lastRoll.deltas || {};
        const mine = d[S.uid] || 0;
        if (mine > 0) toast('밀웜 +' + mine, 'good');
        else if (mine < 0) toast('밀웜 ' + mine, 'bad');
        Sound.play('dice');
        setTimeout(() => Sound.play(mine > 0 ? 'coin' : mine < 0 ? 'lose' : 'click'), 380);
        document.body.classList.remove('rolled'); void document.body.offsetWidth; document.body.classList.add('rolled');
      }
    }
    if (room && room.lastLevelUp && room.lastLevelUp.n !== S.seenLevel) {
      const first = S.seenLevel === 0;
      S.seenLevel = room.lastLevelUp.n;
      if (!first && room.players[room.lastLevelUp.uid]) { showLevelUp(room.lastLevelUp.uid, room.lastLevelUp.stage); Sound.play(room.lastLevelUp.stage >= 5 ? 'win' : 'levelup'); }
    }
    if (room && room.turn && room.turn.phase !== 'letter') S.letter = { target: null, picks: [] };
    if (room && room.firstRoll && room.firstRoll.n !== S.seenFirst) {
      const fresh = S.seenFirst !== 0 || (room.status === 'playing' && (room.round || 1) === 1 && room.log.length < 8);
      S.seenFirst = room.firstRoll.n;
      if (fresh && room.status === 'playing') showFirstRoll(room);
    }
    if (room && room.status === 'ended' && room.endReason === 'disconnect') {
      const key = room.code + room.winner + room.seq;
      if (S.seenEnd !== key) { S.seenEnd = key; if (room.winner === S.uid) Sound.play('win'); }
    }
    if (room) {
      const fresh = room.log.filter(l => l.n > S.seenLog);
      if (S.seenLog) fresh.forEach(l => { if (l.kind === 'buy') Sound.play('buy'); if (l.kind === 'special') Sound.play('special'); });
      if (room.log.length) S.seenLog = room.log[room.log.length - 1].n;
      const turnKey = room.status === 'playing' && R.currentUid(room) === S.uid && room.turn.phase === 'roll' ? room.round + '-' + room.turn.idx + '-' + room.seq : '';
      if (turnKey && turnKey !== S.turnKey) setTimeout(() => Sound.play('turn'), 700);
      S.turnKey = turnKey;
    }
    render();
  }

  function showFirstRoll(room) {
    const rounds = room.firstRoll.rounds || [];
    const first = room.players[room.firstRoll.first];
    $('levelup').innerHTML = `
      <div class="lv-box">
        <div class="lv-sub">누가 먼저 할까?</div>
        <div class="lv-title">선 정하기</div>
        ${rounds.map((roll, i) => `<div class="fr-round">${i ? '<div class="lv-sub">동점! 다시 굴려요</div>' : ''}${Object.keys(roll).map(u => `<div class="fr-row${u === room.firstRoll.first && i === rounds.length - 1 ? ' win' : ''}"><span>${esc(room.players[u] ? room.players[u].name : '?')}${u === S.uid ? ' (나)' : ''}</span>${dieFace(roll[u])}</div>`).join('')}</div>`).join('')}
        <div class="lv-name">${esc(first ? first.name : '')}${room.firstRoll.first === S.uid ? ' (나)' : ''}부터 시작!</div>
        <button class="btn gold" onclick="Dubong.closeLevelUp()">시작하기</button>
      </div>`;
    $('levelup').classList.add('show');
    Sound.play('dice');
    setTimeout(() => Sound.play('turn'), 450);
  }

  function showLevelUp(uid, stage) {
    const p = S.room.players[uid];
    const st = R.STAGES[stage];
    $('levelup').innerHTML = `
      <div class="lv-box">
        <div class="lv-sub">${esc(p.name)}${uid === S.uid ? ' (나)' : ''}의 두봉이</div>
        <div class="lv-title">${stage >= 5 ? '대장 두봉 탄생!' : '두봉이가 자랐어요!'}</div>
        <div class="lv-img"><img src="${IMG}stage${stage}.webp" alt="${esc(st.name)}"></div>
        <div class="lv-name">${esc(R.STAGES[stage - 1].name)} → ${esc(st.name)}</div>
        ${stage < 5 ? `<div class="lv-ability"><b>새 능력</b><span>${esc(st.ability)}</span></div>` : ''}
        <button class="btn gold" onclick="Dubong.closeLevelUp()">좋아!</button>
      </div>`;
    $('levelup').classList.add('show');
  }

  /* ---------- 렌더링 ---------- */
  function render() {
    const room = S.room;
    const screen = !S.code ? 'entry' : !room ? 'loading' : room.status === 'lobby' ? 'lobby' : room.status === 'playing' ? 'game' : 'end';
    document.querySelectorAll('.screen').forEach(el => el.classList.toggle('active', el.id === 'scr-' + screen));
    Sound.bgm(screen === 'lobby' || screen === 'game');
    document.querySelectorAll('.snd').forEach(b => { b.textContent = Sound.label(); });
    if (screen === 'entry') renderEntry();
    if (screen === 'lobby') renderLobby();
    if (screen === 'game') renderGame();
    if (screen === 'end') renderEnd();
    renderSheet();
  }

  function renderEntry() {
    if (!$('in-name').value) $('in-name').value = S.name || loadName();
    $('swatches').innerHTML = COLORS.map(c => `<button class="swatch${c === S.color ? ' on' : ''}" style="--c:${c}" aria-label="색 선택" onclick="Dubong.pickColor('${c}')"><span></span></button>`).join('');
  }

  function renderLobby() {
    const room = S.room;
    const host = room.hostUid === S.uid;
    $('lobby-code').textContent = room.code;
    $('lobby-count').textContent = room.order.length + '/4';
    $('lobby-players').innerHTML = room.order.map(u => {
      const p = room.players[u];
      return `<div class="row-player"><span class="dot" style="background:${esc(p.color)}"></span>
        <img src="${IMG}stage1.webp" alt="">
        <span class="grow">${esc(p.name)}${u === S.uid ? ' (나)' : ''}</span>
        <span class="badge ${u === room.hostUid ? 'host' : ''}">${u === room.hostUid ? '방장' : (p.online === false ? '자리 비움' : '참가')}</span></div>`;
    }).join('');
    const btn = $('btn-start');
    btn.style.display = host ? '' : 'none';
    btn.disabled = room.order.length < 2;
    btn.textContent = room.order.length < 2 ? '친구를 기다리는 중…' : '게임 시작';
    $('lobby-wait').style.display = host ? 'none' : '';
  }

  function stageBar(stage) {
    let h = '';
    for (let i = 1; i <= 5; i++) h += `<span class="${i <= stage ? 'on' : ''}"></span>`;
    return `<div class="stagebar">${h}</div>`;
  }
  function dieFace(v) {
    const pos = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] }[v] || [];
    let h = '';
    for (let i = 1; i <= 9; i++) h += `<i class="${pos.includes(i) ? 'pip' : ''}"></i>`;
    return `<div class="die">${h}</div>`;
  }

  function renderGame() {
    const room = S.room, me = room.players[S.uid];
    if (!me) { $('scr-game').innerHTML = '<div class="pad">관전 중이에요.</div>'; return; }
    const cur = R.currentUid(room);
    const myTurn = cur === S.uid;
    const ph = room.turn.phase;

    $('g-code').textContent = room.code + ' · ' + (room.round || 1) + '라운드';
    $('g-opps').innerHTML = room.order.filter(u => u !== S.uid).map(u => {
      const p = room.players[u];
      return `<button class="opp${u === cur ? ' turn' : ''}" style="--c:${esc(p.color)}" onclick="Dubong.openPlayer('${u}')">
        <img src="${IMG}stage${p.stage}.webp" alt="">
        <span class="opp-t"><b>${esc(p.name)}</b><span>밀웜 ${p.coins}</span><span>성장 ${p.stage}/5</span>${p.online === false ? `<span class="off">연결 끊김${S.offSeen[u] ? ' · ' + Math.max(0, Math.ceil((FORFEIT_MS - (Date.now() - S.offSeen[u])) / 1000)) + '초' : ''}</span>` : ''}</span></button>`;
    }).join('');

    const st = R.STAGES[me.stage];
    const next = R.STAGES[me.stage + 1];
    $('g-hero').innerHTML = `
      <div class="hero-img" style="--c:${esc(me.color)}"><img src="${IMG}stage${me.stage}.webp" alt="${esc(st.name)}"></div>
      <div class="hero-t">
        <span class="muted">${esc(me.name)}의 두봉 ${myTurn ? '<b class="myturn">내 차례</b>' : ''}</span>
        <span class="hero-name">${esc(st.name)}</span>
        ${stageBar(me.stage)}
        <span class="muted">${next ? `다음 ${esc(next.name)}까지 밀웜 ${next.cost}` : ''}</span>
        <span class="coins">${COIN}<b>${me.coins}</b><span class="muted">밀웜</span></span>
      </div>`;

    // 주사위 / 행동 패널
    const lr = room.lastRoll;
    const diceHtml = lr ? `<div class="dice">${lr.dice.map(dieFace).join('')}<span class="sum">= ${lr.sum}</span><span class="who">${esc(room.players[lr.uid] ? room.players[lr.uid].name : '')}</span></div>` : `<div class="dice empty">아직 주사위를 굴리지 않았어요</div>`;
    let actions = '';
    const curP = room.players[cur];
    const away = isAway(room);
    if (myTurn && ph === 'roll') {
      actions = me.stage >= 2
        ? `<div class="acts"><button class="btn" onclick="Dubong.roll(1)">주사위 1개</button><button class="btn" onclick="Dubong.roll(2)">주사위 2개</button></div>`
        : `<div class="acts"><button class="btn wide" onclick="Dubong.roll(1)">주사위 굴리기</button></div>`;
      if (room.turn.extra) actions = `<div class="note">더블 보너스! 한 번 더 굴려요</div>` + actions;
    } else if (myTurn && ph === 'buy') {
      actions = `<div class="acts"><button class="btn green wide" onclick="Dubong.openShop()">간식 가게</button><button class="btn ghost" onclick="Dubong.pass()">넘기기</button></div>`;
    } else if (myTurn && ph === 'letter') {
      actions = `<div class="note">비밀 편지! 아래에서 봉인할 카드를 골라주세요.</div>`;
    } else if (myTurn && ph === 'giftTarget') {
      actions = `<div class="note">선물! 선물을 받을 상대를 골라주세요.</div><div class="acts">` +
        room.order.filter(u => u !== S.uid).map(u => `<button class="btn ghost" ${R.canGive(room.players[u]) ? '' : 'disabled'} onclick="Dubong.giftTarget('${u}')">${esc(room.players[u].name)}</button>`).join('') + `</div>`;
    } else if (ph === 'gift') {
      const t = room.turn.pending.target;
      actions = t === S.uid ? `<div class="note">${esc(curP.name)}에게 선물할 것을 골라주세요.</div>` : `<div class="note">${esc(room.players[t].name)}이(가) 선물을 고르는 중…</div>`;
    } else {
      const what = { roll: '주사위를 굴리는 중', buy: '가게를 보는 중', letter: '봉인할 카드를 고르는 중', giftTarget: '선물 받을 상대를 고르는 중' }[ph] || '';
      actions = `<div class="note">${esc(curP.name)}의 차례 · ${what}…</div>`;
    }
    if (away && !(myTurn && ph !== 'gift')) {
      const who = ph === 'gift' ? room.players[room.turn.pending.target].name : curP.name;
      if (!(ph === 'gift' && room.turn.pending.target === S.uid))
        actions += `<div class="acts"><button class="btn ghost small" onclick="Dubong.skip()">${esc(who)} 자리 비움 · 대신 진행</button></div>`;
    }
    $('g-turn').innerHTML = diceHtml + actions;

    // 특수카드 선택 패널
    $('g-pending').innerHTML = renderPending(room, myTurn, ph);

    // 내 마을(숫자별)
    $('g-village').innerHTML = renderVillage(me);
    $('g-log').innerHTML = room.log.slice(-6).reverse().map(l => `<li class="${esc(l.kind)}">${esc(l.text)}</li>`).join('');
  }

  function isAway(room) {
    const ph = room.turn.phase;
    const who = ph === 'gift' ? room.turn.pending.target : R.currentUid(room);
    const p = room.players[who];
    return !!p && (p.online === false || Date.now() - (room.updatedAt || 0) > AWAY_MS);
  }

  function diceLabel(id) { const d = R.CARDS[id].dice; return d.length > 1 ? d[0] + '–' + d[d.length - 1] : String(d[0]); }

  function cardChip(id, n, sealed) {
    const c = R.CARDS[id];
    return `<span class="chip" style="--c:${TYPE_COLOR[c.type]}"><img src="${IMG}${id}.webp" alt=""><span class="cn">${esc(c.name.replace(' ', ''))}</span>${n > 1 ? `<b class="cnt">×${n}</b>` : ''}${sealed ? `<em>🔒${sealed}</em>` : ''}</span>`;
  }

  function renderVillage(p) {
    let h = '';
    for (let n = 1; n <= 12; n++) {
      const ids = R.CARD_ORDER.filter(id => p.cards[id] && R.CARDS[id].dice.includes(n));
      const hit = S.room.lastRoll && S.room.lastRoll.sum === n;
      h += `<div class="cell${ids.length ? ' has' : ''}${hit ? ' hit' : ''}"><span class="num">${n}</span>${ids.map(id => cardChip(id, p.cards[id], R.sealedCount(p, id))).join('')}</div>`;
    }
    return h;
  }

  function renderPending(room, myTurn, ph) {
    if (myTurn && ph === 'letter') {
      const L = S.letter;
      const targets = room.order.filter(u => u !== S.uid && R.sealableCards(room.players[u]).length);
      if (!L.target && targets.length === 1) L.target = targets[0];
      let h = `<div class="panel"><div class="panel-h">비밀 편지 · 봉인할 상대</div><div class="acts">` +
        targets.map(u => `<button class="btn ${L.target === u ? '' : 'ghost'} small" onclick="Dubong.letterTarget('${u}')">${esc(room.players[u].name)}</button>`).join('') + `</div>`;
      if (L.target) {
        const t = room.players[L.target];
        const avail = R.sealableCards(t);
        const total = avail.reduce((a, id) => a + R.activeCount(t, id), 0);
        const need = Math.min(2, total);
        h += `<div class="panel-h">카드 ${need}장 고르기 (같은 카드 2장도 가능)</div><div class="pick-grid">` +
          avail.map(id => {
            const picked = L.picks.filter(x => x === id).length;
            return `<button class="pick${picked ? ' on' : ''}" style="--c:${TYPE_COLOR[R.CARDS[id].type]}" onclick="Dubong.letterPick('${id}')"><i class="pnum">${diceLabel(id)}</i><img src="${IMG}${id}.webp" alt=""><span>${esc(R.CARDS[id].name)}</span><small>봉인 가능 ${R.activeCount(t, id)}장${picked ? ` · 선택 ${picked}` : ''}</small></button>`;
          }).join('') + `</div><div class="acts"><button class="btn ghost small" onclick="Dubong.letterReset()">다시 고르기</button><button class="btn wide" ${L.picks.length === need ? '' : 'disabled'} onclick="Dubong.letterSend()">봉인하기</button></div>`;
      }
      return h + '</div>';
    }
    if (ph === 'gift' && room.turn.pending.target === S.uid) {
      const me = room.players[S.uid];
      const ids = R.CARD_ORDER.filter(id => me.cards[id] && R.CARDS[id].type !== 'purple');
      const half = Math.floor(me.coins / 2);
      return `<div class="panel"><div class="panel-h">선물 고르기 · 카드 1장 또는 밀웜 절반</div>
        ${me.coins >= 10 ? `<div class="acts"><button class="btn gold wide" onclick="Dubong.giftCoins()">밀웜 ${half}개 주기 (가진 ${me.coins}개의 절반)</button></div>` : `<div class="muted small">밀웜이 10개 미만이라 카드로만 줄 수 있어요.</div>`}
        <div class="pick-grid">${ids.map(id => `<button class="pick" style="--c:${TYPE_COLOR[R.CARDS[id].type]}" onclick="Dubong.giftCard('${id}')"><i class="pnum">${diceLabel(id)}</i><img src="${IMG}${id}.webp" alt=""><span>${esc(R.CARDS[id].name)}</span><small>보유 ${me.cards[id]}장 · 비용 ${R.CARDS[id].cost}</small></button>`).join('')}</div></div>`;
    }
    return '';
  }

  function renderEnd() {
    const room = S.room;
    const w = room.players[room.winner];
    const left = (room.left || []).filter(u => room.players[u]);
    const ranked = room.order.slice().sort((a, b) => (room.players[b].stage - room.players[a].stage) || (room.players[b].coins - room.players[a].coins)).concat(left);
    const byDc = room.endReason === 'disconnect';
    $('end-winner').innerHTML = w ? `<img src="${IMG}stage${byDc ? w.stage : 5}.webp" alt=""><div class="end-name">${esc(w.name)}${room.winner === S.uid ? ' (나)' : ''} 승리!</div><div class="muted light">${byDc ? '상대의 연결이 끊겨 게임이 끝났어요' : (room.round || 1) + '라운드 만에 대장 두봉 탄생'}</div>` : '';
    $('end-rank').innerHTML = ranked.map((u, i) => {
      const p = room.players[u];
      return `<div class="row-player${i === 0 ? ' first' : ''}"><span class="rank">${i + 1}</span><img src="${IMG}stage${p.stage}.webp" alt=""><span class="grow"><b>${esc(p.name)}</b><br><span class="muted">${esc(R.STAGES[p.stage].name)} · 성장 ${p.stage}/5</span></span><span class="muted">밀웜 ${p.coins}</span></div>`;
    }).join('');
    $('btn-again').style.display = room.hostUid === S.uid ? '' : 'none';
    $('end-wait').style.display = room.hostUid === S.uid ? 'none' : '';
  }

  function renderSheet() {
    const sh = $('sheet');
    const room = S.room;
    if (!S.sheet || !room || room.status !== 'playing') { sh.classList.remove('show'); return; }
    sh.classList.add('show');
    if (S.sheet === 'shop') {
      const me = room.players[S.uid];
      const canAct = R.currentUid(room) === S.uid && room.turn.phase === 'buy';
      const next = R.STAGES[me.stage + 1];
      const lvWhy = R.canLevelUp(room, S.uid);
      let h = `<div class="sheet-h"><h2>간식 가게</h2><span class="coins">${COIN}<b>${me.coins}</b></span><button class="x" aria-label="닫기" onclick="Dubong.closeSheet()">×</button></div>`;
      if (next) h += `<div class="lvrow"><img src="${IMG}stage${me.stage + 1}.webp" alt=""><div class="grow"><span class="muted">다음 성장</span><b>${esc(next.name)}</b><span class="muted">${esc(next.ability)}</span></div>
        <button class="btn gold" ${canAct && !lvWhy ? '' : 'disabled'} onclick="Dubong.levelUp()">${lvWhy && me.coins < next.cost ? `${next.cost} · ${next.cost - me.coins} 부족` : `성장 ${next.cost}`}</button></div>`;
      h += `<div class="shop-list">` + R.CARD_ORDER.map(id => {
        const c = R.CARDS[id];
        const why = R.canBuy(room, S.uid, id);
        const left = room.market[id] || 0;
        return `<div class="shop-row${why ? ' dim' : ''}">
          <div class="thumb" style="--c:${TYPE_COLOR[c.type]}"><img src="${IMG}${id}.webp" alt=""><span>${c.dice.length > 1 ? c.dice[0] + '–' + c.dice[c.dice.length - 1] : c.dice[0]}</span></div>
          <div class="grow"><b>${esc(c.name)}</b> <span class="tag" style="--c:${TYPE_COLOR[c.type]}">${TYPE_LABEL[c.type]}</span><br><span class="muted">${esc(c.text)}</span><br><span class="muted small">보유 ${me.cards[id] || 0} · 남은 ${left}${c.tags.length ? ' · #' + c.tags.join(' #') : ''}</span></div>
          <button class="btn small" ${canAct && !why ? '' : 'disabled'} title="${esc(why || '')}" onclick="Dubong.buy('${id}')">${c.cost}</button></div>`;
      }).join('') + `</div>`;
      if (!canAct) h += `<div class="muted small center">내 차례에 주사위를 굴린 뒤 살 수 있어요.</div>`;
      sh.querySelector('.sheet-body').innerHTML = h;
    } else if (S.sheet.player) {
      const p = room.players[S.sheet.player];
      sh.querySelector('.sheet-body').innerHTML = `<div class="sheet-h"><h2>${esc(p.name)}의 두봉이 집</h2><button class="x" aria-label="닫기" onclick="Dubong.closeSheet()">×</button></div>
        <div class="lvrow"><img src="${IMG}stage${p.stage}.webp" alt=""><div class="grow"><b>${esc(R.STAGES[p.stage].name)}</b>${stageBar(p.stage)}<span class="muted">밀웜 ${p.coins}${p.special ? ' · 특수: ' + esc(R.CARDS[p.special].name) : ''}</span></div></div>
        <div class="village">${renderVillage(p)}</div>`;
    }
  }

  /* ---------- 공개 함수 (버튼에서 호출) ---------- */
  window.Dubong = {
    pickColor(c) { S.color = c; renderEntry(); },
    create: createRoom,
    join() { joinRoom($('in-code').value); },
    leave() { if (S.room && S.room.status === 'playing' && !confirm('게임 중에 나가면 다른 사람이 대신 진행해요. 나갈까요?')) return; leave(); },
    copyCode() {
      const url = location.origin + location.pathname + '?room=' + S.code;
      (navigator.share ? navigator.share({ title: '두봉이 키우기', text: '방 코드 ' + S.code, url }) : navigator.clipboard.writeText(url).then(() => toast('초대 링크를 복사했어요.', 'good'))).catch(() => {});
    },
    start() { act(r => R.startGame(r, S.uid)); },
    again() { act(r => R.backToLobby(r, S.uid)); },
    roll(n) { act(r => R.roll(r, S.uid, n)); },
    pass() { S.sheet = null; act(r => R.pass(r, S.uid)); },
    buy(id) { S.sheet = null; act(r => R.buy(r, S.uid, id)); },
    levelUp() { S.sheet = null; act(r => R.levelUp(r, S.uid)); },
    skip() { act(r => R.skipAway(r, S.uid)); },
    giftTarget(u) { act(r => R.chooseGiftTarget(r, S.uid, u)); },
    giftCoins() { act(r => R.respondGift(r, S.uid, { kind: 'coins' })); },
    giftCard(id) { if (confirm(R.CARDS[id].name + '을(를) 선물할까요?')) act(r => R.respondGift(r, S.uid, { kind: 'card', id })); },
    letterTarget(u) { S.letter = { target: u, picks: [] }; render(); },
    letterPick(id) {
      const L = S.letter, t = S.room.players[L.target];
      const total = R.sealableCards(t).reduce((a, x) => a + R.activeCount(t, x), 0);
      const need = Math.min(2, total);
      if (L.picks.length >= need) L.picks = [];
      if (L.picks.filter(x => x === id).length < R.activeCount(t, id)) L.picks.push(id);
      render();
    },
    letterReset() { S.letter.picks = []; render(); },
    letterSend() { const L = S.letter; act(r => R.chooseLetter(r, S.uid, L.target, L.picks.slice())); },
    openShop() { S.sheet = 'shop'; render(); },
    openPlayer(u) { S.sheet = { player: u }; render(); },
    closeSheet() { S.sheet = null; render(); },
    closeLevelUp() { $('levelup').classList.remove('show'); }
  };

  /* ---------- 시작 ---------- */
  S.name = loadName();
  Store.ready.then(uid => {
    S.uid = uid;
    const q = new URLSearchParams(location.search);
    const code = q.get('room') || localStorage.getItem('dubong_lastRoom');
    render();
    if (code && /^\d{4}$/.test(code)) {
      // 이미 참가한 방이면 바로 복귀, 처음 보는 방이면 코드만 채워둠
      Store.get(code).then(room => {
        if (room && room.players && room.players[uid]) enterRoom(code);
        else { $('in-code').value = code; localStorage.removeItem('dubong_lastRoom'); }
      }).catch(() => {});
    }
  }).catch(e => { console.error(e); toast('로그인에 실패했어요. 새로고침 해주세요.', 'err'); });
  setInterval(() => { if (S.room && S.room.status === 'playing') render(); }, 15000);

  // 상대가 FORFEIT_MS 동안 계속 연결 끊김이면 게임에서 제외 (2인이면 내가 승리)
  setInterval(() => {
    const room = S.room;
    if (!room || room.status !== 'playing' || !room.players[S.uid]) { S.offSeen = {}; return; }
    let changed = false;
    room.order.forEach(u => {
      if (u === S.uid) return;
      const off = room.players[u].online === false;
      if (off && !S.offSeen[u]) { S.offSeen[u] = Date.now(); changed = true; }
      if (!off && S.offSeen[u]) { delete S.offSeen[u]; changed = true; }
      if (off && Date.now() - S.offSeen[u] > FORFEIT_MS) {
        delete S.offSeen[u];
        Store.tx(S.code, cur => { if (!cur) return null; const r = R.forfeit(R.normalize(cur), S.uid, u); r.updatedAt = Date.now(); return r; }).catch(() => {});
      }
    });
    if (changed || Object.keys(S.offSeen).length) renderGame();
  }, 1000);
})();
