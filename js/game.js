/* 두봉이 키우기 — 화면 + Firebase 실시간 연동
   방 데이터: dubongRooms/{4자리 코드}
   모든 변경은 방 전체 트랜잭션 + rules.js 로 처리 → 여러 명이 동시에 눌러도 꼬이지 않음 */
(function () {
  'use strict';
  const R = window.DubongRules;
  const IMG = 'img/';
  const SIDE_COLORS = ['#8A5A3B', '#2F6FDB', '#23804A', '#C4501F'];
  const DICE_COLORS = [
    { c: '#FFFFFF', name: '흰색' }, { c: '#E0473C', name: '빨강' }, { c: '#F2C94C', name: '노랑' }, { c: '#2E9E5B', name: '초록' },
    { c: '#3A6FD8', name: '파랑' }, { c: '#8E63D2', name: '보라' }, { c: '#F28DB2', name: '분홍' }, { c: '#2E241C', name: '검정' }
  ];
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
    name: '', dice: localStorage.getItem('dubong_dice') || '#FFFFFF',
    sheet: null,                         // 'shop' | {side: sid}
    letter: { target: null, picks: [] },
    gift: null,                          // {kind:'card', id} | {kind:'coins'}
    abilityPick: null,
    primed: false, seenRoll: 0, seenLevel: 0, seenRaid: 0, seenShare: 0, seenMission: 0, seenSeason: 0, raid: [], focusPick: null, shopTab: 'market', mv: null, pred: null, mole: [], seenLog: 0, seenDecided: '', seenEnd: '', turnKey: '',
    offSeen: {}, busy: false
  };
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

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

  /* ---------- 도우미 ---------- */
  const mySid = () => S.room ? R.sideOf(S.room, S.uid) : null;
  const pname = (room, u) => (room.players[u] && room.players[u].name) || '?';
  const diceOf = (room, u) => (room.players[u] && room.players[u].dice) || '#FFFFFF';
  function membersLabel(room, sid) {
    const s = room.sides[sid];
    if (room.mode !== 'team') return '';
    return s.members.map(u => pname(room, u) + (u === S.uid ? '(나)' : '')).join(' · ');
  }
  function diceLabel(id) { const d = R.CARDS[id].dice; return d.length > 1 ? d[0] + '–' + d[d.length - 1] : String(d[0]); }
  function pipColor(bg) { return ['#FFFFFF', '#F2C94C', '#F28DB2'].includes(bg) ? '#2E241C' : '#FFFFFF'; }

  /* ---------- 입장 ---------- */
  function loadName() { return localStorage.getItem('dubong_name') || ''; }

  function readName() {
    const n = ($('in-name').value || '').trim().slice(0, 10);
    if (!n) { toast('이름을 입력해주세요.', 'err'); return null; }
    S.name = n; localStorage.setItem('dubong_name', n);
    return n;
  }

  async function createRoom() {
    const name = readName(); if (!name) return;
    for (let tries = 0; tries < 8; tries++) {
      const code = String(1000 + Math.floor(Math.random() * 9000));
      let made = false;
      try {
        await Store.tx(code, cur => {
          made = false;
          const stale = cur && (cur.status === 'ended' || Date.now() - (cur.updatedAt || 0) > 6 * 3600 * 1000);
          if (cur && !stale) return;
          made = true;
          return R.createRoom(code, S.uid, name, SIDE_COLORS[0], Date.now(), S.dice);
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
        const r = R.normalize(cur);
        const color = SIDE_COLORS[r.joinOrder.length % SIDE_COLORS.length];
        return R.joinRoom(r, S.uid, name, color, Date.now(), S.dice);
      });
      if (missing) { toast('그런 방이 없어요. 코드를 확인해주세요.', 'err'); return; }
      enterRoom(code);
    } catch (e) { toast(e instanceof R.RuleError ? e.message : '참가하지 못했어요.', 'err'); }
  }

  function enterRoom(code) {
    S.code = code; S.primed = false;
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
        return r.joinOrder.length ? r : null;
      }).catch(() => {});
    }
    if (S.unpresence) S.unpresence();
    S.code = null; S.room = null; S.sheet = null; Overlay.clear();
    localStorage.removeItem('dubong_lastRoom');
    history.replaceState(null, '', location.pathname + (window.DUBONG_MOCK ? '?mock=1' : ''));
    render();
  }

  /* ---------- 연출 큐 (주사위 → 선 결정 → 레벨업 순서로, 서로 덮지 않게) ---------- */
  const Overlay = {
    q: [], cur: null, timer: null,
    push(item) { this.q.push(item); if (!this.cur) this.next(); },
    next() {
      clearTimeout(this.timer);
      const el = $('overlay');
      this.cur = this.q.shift() || null;
      if (!this.cur) { el.classList.remove('show'); el.innerHTML = ''; return; }
      el.className = 'overlay show ' + (this.cur.cls || '');
      el.innerHTML = this.cur.html;
      if (this.cur.after) this.cur.after(el);
      if (this.cur.ms) this.timer = setTimeout(() => this.next(), this.cur.ms);
    },
    clear() { this.q = []; this.cur = null; clearTimeout(this.timer); const el = $('overlay'); if (el) { el.classList.remove('show'); el.innerHTML = ''; } }
  };

  // 정육면체 주사위: 앞1 뒤6 오른2 왼5 위3 아래4
  const FACE_ROT = { 1: [0, 0], 6: [0, 180], 2: [0, -90], 5: [0, 90], 3: [-90, 0], 4: [90, 0] };
  function cubeHtml(bg) {
    const pc = pipColor(bg);
    const face = (v, cls) => `<div class="face ${cls}" style="background:${bg}">${pipGrid(v, pc)}</div>`;
    return `<div class="cube-wrap"><div class="cube">${face(1, 'f1')}${face(6, 'f6')}${face(2, 'f2')}${face(5, 'f5')}${face(3, 'f3')}${face(4, 'f4')}</div></div>`;
  }
  function pipGrid(v, pc) {
    const pos = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] }[v] || [];
    let h = '';
    for (let i = 1; i <= 9; i++) h += `<i${pos.includes(i) ? ` class="pip" style="background:${pc}"` : ''}></i>`;
    return h;
  }
  function animateCubes(el, dice) {
    el.querySelectorAll('.cube').forEach((cube, i) => {
      const [x, y] = FACE_ROT[dice[i]];
      const end = `rotateX(${x}deg) rotateY(${y}deg) rotateZ(0deg)`; // 시작·끝 함수 구성을 똑같이 해야 사파리가 제대로 돌림
      if (reduceMotion()) { cube.style.transform = end; return; }
      const sx = x + 720 + Math.floor(Math.random() * 4) * 90, sy = y + 540 + Math.floor(Math.random() * 4) * 90, sz = Math.floor(Math.random() * 4) * 90;
      const dur = 1100 + i * 150;
      if (typeof cube.animate !== 'function') { // 옛 브라우저: CSS 전환으로 대신 굴림
        cube.style.transition = 'none';
        cube.style.transform = `rotateX(${sx}deg) rotateY(${sy}deg) rotateZ(${sz}deg)`;
        void cube.offsetWidth;
        cube.style.transition = `transform ${dur}ms cubic-bezier(.15,.85,.3,1)`;
        cube.style.transform = end;
        return;
      }
      cube.style.transform = end;
      cube.animate([{ transform: `rotateX(${sx}deg) rotateY(${sy}deg) rotateZ(${sz}deg)` }, { transform: end }], { duration: dur, easing: 'cubic-bezier(.15,.85,.3,1)' });
      cube.parentNode.animate([{ transform: 'translateY(-140px) scale(.7)' }, { transform: 'translateY(0px) scale(1.05)', offset: .55 }, { transform: 'translateY(-18px) scale(1)', offset: .72 }, { transform: 'translateY(0px) scale(1)' }], { duration: dur, easing: 'ease-out' });
    });
  }

  function showRollFx(room, lr) {
    const roller = room.players[lr.uid];
    const bg = diceOf(room, lr.uid);
    const mine = lr.sid && mySid() === lr.sid;
    const d = (lr.deltas || {})[mySid()] || 0;
    const lines = (lr.lines || []).slice(0, 6);
    Overlay.push({
      cls: 'rollfx',
      ms: lr.first ? 1900 : lr.preview ? 1700 : lr.kept ? 2200 : 2800,
      html: `<div class="rf-box" onclick="Dubong.overlayNext()">
        <div class="rf-who"><span class="dot" style="background:${esc(bg)};border:1px solid #0003"></span>${esc(roller ? roller.name : '')}${lr.uid === S.uid ? ' (나)' : ''}${lr.first ? ' · 순서 정하기' : ''}</div>
        <div class="rf-dice">${lr.dice.map(() => cubeHtml(bg)).join('')}</div>
        <div class="rf-sum">${lr.dice.length > 1 ? lr.dice.join(' + ') + ' = ' : ''}<b>${lr.sum}</b></div>
        ${lr.first ? '' : `<ul class="rf-lines">${lines.map(t => `<li>${esc(t)}</li>`).join('')}</ul>`}
        ${!lr.first && !lr.preview && d ? `<div class="rf-me ${d > 0 ? 'good' : 'bad'}">${mine ? '우리' : '내'} 밀웜 ${d > 0 ? '+' : ''}${d}</div>` : ''}
      </div>`,
      after: el => {
        const still = lr.kept; // '이대로 하기'면 이미 본 주사위라 다시 굴리지 않음
        if (still) el.querySelectorAll('.cube').forEach((c, i) => { const [x, y] = FACE_ROT[lr.dice[i]]; c.style.transform = `rotateX(${x}deg) rotateY(${y}deg) rotateZ(0deg)`; });
        else { animateCubes(el, lr.dice); Sound.play('dice'); }
        const wait = still || reduceMotion() ? 0 : 1100;
        el.querySelectorAll('.rf-sum, .rf-lines, .rf-me').forEach(x => { x.style.opacity = 0; setTimeout(() => { x.style.transition = 'opacity .3s'; x.style.opacity = 1; }, wait); });
        if (!lr.first && !lr.preview) setTimeout(() => Sound.play(d > 0 ? 'coin' : d < 0 ? 'lose' : 'click'), wait + 50);
      }
    });
  }

  function showFirstDecided(room) {
    const fr = room.firstRoll;
    const first = fr.decided;
    const sid = R.sideOf(room, first);
    Overlay.push({
      cls: 'lv',
      html: `<div class="lv-box">
        <div class="lv-sub">누가 먼저 할까?</div>
        <div class="lv-title">순서 결정!</div>
        ${fr.history.map((roll, i) => `<div class="fr-round">${i ? '<div class="lv-sub">동점! 다시 굴린 결과</div>' : ''}${Object.keys(roll).map(u => `<div class="fr-row${u === first && i === fr.history.length - 1 ? ' win' : ''}"><span>${esc(pname(room, u))}${u === S.uid ? ' (나)' : ''}</span><b>${roll[u]}</b></div>`).join('')}</div>`).join('')}
        <div class="lv-name">${esc(pname(room, first))}${first === S.uid ? ' (나)' : ''}${room.mode === 'team' && sid ? ' · ' + esc(room.sides[sid].name) : ''}부터 시작!</div>
        <button class="btn gold" onclick="Dubong.overlayNext()">시작하기</button>
      </div>`,
      after: () => Sound.play('turn')
    });
  }

  function showLevelUp(room, lv) {
    const side = room.sides[lv.sid];
    if (!side) return;
    const st = R.STAGES[lv.stage];
    const ours = lv.sid === mySid();
    Overlay.push({
      cls: 'lv',
      html: `<div class="lv-box">
        <div class="lv-sub">${esc(side.name)}${ours ? (room.mode === 'team' ? ' (우리 팀)' : ' (나)') : ''}의 두봉이</div>
        <div class="lv-title">${lv.stage >= 5 ? '대장 두봉 탄생!' : '두봉이가 자랐어요!'}</div>
        <div class="lv-img"><img src="${IMG}stage${lv.stage}.webp" alt="${esc(st.name)}"></div>
        <div class="lv-name">${esc(R.STAGES[lv.stage - 1].name)} → ${esc(st.name)}</div>
        ${lv.ability && R.ABILITIES[lv.ability] ? `<div class="lv-ability"><b>새 능력</b><span>${R.ABILITIES[lv.ability].icon} ${esc(R.ABILITIES[lv.ability].name)}</span><small>${esc(R.ABILITIES[lv.ability].text)}</small></div>` : ''}
        <button class="btn gold" onclick="Dubong.overlayNext()">좋아!</button>
      </div>`,
      after: () => Sound.play(lv.stage >= 5 ? 'win' : 'levelup')
    });
  }

  function showMission(room, m) {
    const M = R.MISSIONS[m.id];
    if (!M) return;
    const mine = m.uid === S.uid;
    Overlay.push({
      cls: 'lv',
      html: `<div class="lv-box">
        <div class="lv-sub">${esc(pname(room, m.uid))}${mine ? ' (나)' : ''}</div>
        <div class="lv-title">미션 달성!</div>
        <div class="ms-icon">${M.icon}</div>
        <div class="lv-name">${esc(M.name)}</div>
        <div class="lv-ability"><small>${esc(M.text)}</small><span>${COIN} 밀웜 +${m.reward}</span></div>
        <button class="btn gold" onclick="Dubong.overlayNext()">좋아!</button>
      </div>`,
      after: () => Sound.play('levelup')
    });
  }
  function showSeason(room, idx) {
    const se = R.SEASONS[idx];
    if (!se) return;
    Overlay.push({
      cls: 'lv',
      html: `<div class="lv-box season-box" style="background-image:url(${IMG}bg_${se.id}.webp)">
        <div class="lv-sub">${room.round}라운드</div>
        <div class="lv-title">${se.icon} ${esc(se.name)}이 왔어요</div>
        <div class="lv-ability"><span>${esc(se.text)}</span><small>${R.SEASON_ROUNDS}라운드 동안 이어져요</small></div>
        <button class="btn gold" onclick="Dubong.overlayNext()">좋아!</button>
      </div>`,
      after: () => Sound.play('special')
    });
  }

  /* ---------- 방 변화 감지 ---------- */
  function onRoomChange() {
    const room = S.room;
    if (S.code && !room) { toast('방이 닫혔어요.', 'err'); leave(); return; }
    if (!room) return render();

    // 처음 받은 상태는 '이미 지나간 일'로 기록만 하고 연출하지 않음
    if (!S.primed) {
      S.primed = true;
      S.seenRoll = room.lastRoll ? room.lastRoll.n : 0;
      S.seenLevel = room.lastLevelUp ? room.lastLevelUp.n : 0;
      S.seenRaid = room.lastRaid ? room.lastRaid.n : 0;
      S.seenShare = room.lastShare ? room.lastShare.n : 0;
      S.seenMission = room.missionLog && room.missionLog.length ? room.missionLog[room.missionLog.length - 1].n : 0;
      S.seenSeason = room.lastSeason ? room.lastSeason.n : 0;
      S.seenLog = room.log.length ? room.log[room.log.length - 1].n : 0;
      S.seenDecided = room.firstRoll && room.firstRoll.decided ? room.startedAt + room.firstRoll.decided : '';
      return render();
    }

    if (room.lastRoll && room.lastRoll.n !== S.seenRoll) { S.seenRoll = room.lastRoll.n; showRollFx(room, room.lastRoll); }
    if (room.firstRoll && room.firstRoll.decided && room.startedAt + room.firstRoll.decided !== S.seenDecided) {
      S.seenDecided = room.startedAt + room.firstRoll.decided; showFirstDecided(room);
    }
    if (room.lastLevelUp && room.lastLevelUp.n !== S.seenLevel) { S.seenLevel = room.lastLevelUp.n; showLevelUp(room, room.lastLevelUp); }
    if (room.lastRaid && room.lastRaid.n !== S.seenRaid) { S.seenRaid = room.lastRaid.n; toast(`🦔 ${room.sides[room.lastRaid.sid].name}의 가시 습격: ${room.lastRaid.text}`, 'good'); }
    (room.missionLog || []).filter(m => m.n > S.seenMission).forEach(m => { S.seenMission = m.n; showMission(room, m); });
    if (room.lastSeason && room.lastSeason.n !== S.seenSeason) { S.seenSeason = room.lastSeason.n; showSeason(room, room.lastSeason.idx); }
    if (room.lastShare && room.lastShare.n !== S.seenShare) { S.seenShare = room.lastShare.n; toast(`🥣 나눔 잔치! 모두 밀웜 ${room.lastShare.each}개가 됐어요`, 'good'); }

    const fresh = room.log.filter(l => l.n > S.seenLog);
    fresh.forEach(l => { if (l.kind === 'buy') Sound.play('buy'); if (l.kind === 'special') Sound.play('special'); });
    if (room.log.length) S.seenLog = room.log[room.log.length - 1].n;

    if (room.turn && room.turn.phase !== 'letter') S.letter = { target: null, picks: [] };
    if (!room.turn || room.turn.phase !== 'gift') S.gift = null;
    if (!room.turn || room.turn.phase !== 'raid') S.raid = [];
    if (!room.turn || room.turn.phase !== 'move') S.mv = null;
    if (!room.turn || room.turn.phase !== 'mole') S.mole = [];
    if (room.status !== 'playing' || R.sideOf(room, S.uid) !== R.currentSid(room)) S.pred = null;
    const turnKey = room.status === 'playing' && room.turn.phase === 'roll' && R.currentUid(room) === S.uid ? room.round + '-' + room.turn.idx + '-' + room.seq : '';
    if (turnKey && turnKey !== S.turnKey) setTimeout(() => Sound.play('turn'), 1500);
    S.turnKey = turnKey;
    if (room.status === 'ended' && room.endReason === 'disconnect') {
      const key = room.code + room.winner + room.seq;
      if (S.seenEnd !== key) { S.seenEnd = key; if (room.winner === mySid()) Sound.play('win'); }
    }
    render();
  }

  /* ---------- 렌더링 ---------- */
  function render() {
    const room = S.room;
    const screen = !S.code ? 'entry' : !room ? 'loading' : room.status === 'lobby' ? 'lobby' : room.status === 'playing' ? 'game' : 'end';
    document.querySelectorAll('.screen').forEach(el => el.classList.toggle('active', el.id === 'scr-' + screen));
    Sound.bgm(screen === 'lobby' || screen === 'game');
    const se = room && room.status === 'playing' ? R.seasonOf(room) : null;
    document.body.classList.toggle('seasonal', !!se);
    document.body.style.backgroundImage = se ? `url(${IMG}bg_${se.id}.webp)` : '';
    document.querySelectorAll('.snd').forEach(b => { b.textContent = Sound.label(); });
    if (screen === 'entry') renderEntry();
    if (screen === 'lobby') renderLobby();
    if (screen === 'game') renderGame();
    if (screen === 'end') renderEnd();
    renderSheet();
  }

  function diceSwatches(cur, handler) {
    return DICE_COLORS.map(d => `<button class="dswatch${d.c === cur ? ' on' : ''}" aria-label="${d.name} 주사위" onclick="${handler}('${d.c}')"><span style="background:${d.c}">${pipGrid(5, pipColor(d.c))}</span></button>`).join('');
  }

  function renderEntry() {
    if (!$('in-name').value) $('in-name').value = S.name || loadName();
    $('swatches').innerHTML = diceSwatches(S.dice, 'Dubong.pickDice');
  }

  function renderLobby() {
    const room = S.room;
    const host = room.hostUid === S.uid;
    const team = room.mode === 'team';
    const me = room.players[S.uid];
    $('lobby-code').textContent = room.code;
    $('lobby-count').textContent = room.joinOrder.length + '/4';
    $('lobby-mode').innerHTML = `
      <button class="seg${!team ? ' on' : ''}" ${host ? '' : 'disabled'} onclick="Dubong.mode('solo')">개인전<small>각자 내 보드</small></button>
      <button class="seg${team ? ' on' : ''}" ${host ? '' : 'disabled'} onclick="Dubong.mode('team')">팀전<small>팀이 보드 공유 · 번갈아 굴리기</small></button>`;
    $('lobby-mode-note').textContent = host ? '방장이 게임 방식을 정해요.' : '게임 방식은 방장이 정해요.';
    const row = u => {
      const p = room.players[u];
      return `<div class="row-player"><span class="dice-mini" style="background:${esc(p.dice)}">${pipGrid(5, pipColor(p.dice))}</span>
        <img src="${IMG}stage1.webp" alt="">
        <span class="grow">${p.bot ? '🤖 ' : ''}${esc(p.name)}${u === S.uid ? ' (나)' : ''}<br><span class="muted small">${R.PERSONAS[p.persona] ? (p.bot && host ? `<button class="linkish" onclick="Dubong.botPersona('${u}')">${R.PERSONAS[p.persona].icon} ${esc(R.PERSONAS[p.persona].name)} ▾</button>` : R.PERSONAS[p.persona].icon + ' ' + esc(R.PERSONAS[p.persona].name)) : ''}</span></span>
        ${p.bot && host ? `${team ? `<button class="btn small ghost" onclick="Dubong.botTeam('${u}')">팀 바꾸기</button>` : ''}<button class="btn small ghost" onclick="Dubong.removeBot('${u}')">빼기</button>` : `<span class="badge ${u === room.hostUid ? 'host' : ''}">${u === room.hostUid ? '방장' : p.bot ? '컴퓨터' : (p.online === false ? '자리 비움' : '참가')}</span>`}</div>`;
    };
    if (team) {
      $('lobby-players').innerHTML = ['A', 'B'].map(t => {
        const list = room.joinOrder.filter(u => room.players[u].team === t);
        return `<div class="teambox" style="--c:${R.TEAMS[t].color}"><div class="team-h"><b>${R.TEAMS[t].name}</b><span>${list.length}명</span>
          ${me && me.team !== t ? `<button class="btn small ghost" onclick="Dubong.team('${t}')">이 팀으로</button>` : ''}</div>${list.map(row).join('') || '<div class="muted center">아직 아무도 없어요</div>'}</div>`;
      }).join('');
    } else {
      $('lobby-players').innerHTML = room.joinOrder.map(row).join('');
    }
    if (host && room.joinOrder.length < R.MAX_PLAYERS) $('lobby-players').innerHTML += `<button class="btn ghost wide addbot" onclick="Dubong.addBot()">🤖 컴퓨터 추가 <small>혼자서도 AI와 대전</small></button>`;
    $('lobby-dice').innerHTML = me ? diceSwatches(me.dice, 'Dubong.lobbyDice') : '';
    $('lobby-persona').innerHTML = me ? R.PERSONA_ORDER.map(k => { const P = R.PERSONAS[k]; return `<button class="persona${me.persona === k ? ' on' : ''}" onclick="Dubong.persona('${k}')"><img src="${IMG}p_${k}.webp" alt=""><b>${P.icon} ${esc(P.name)}</b><small>${esc(P.text)}</small></button>`; }).join('') : '';
    $('lobby-season').innerHTML = `
      <button class="seg${!room.seasons ? ' on' : ''}" ${host ? '' : 'disabled'} onclick="Dubong.seasons(false)">계절 끄기<small>기본 규칙</small></button>
      <button class="seg${room.seasons ? ' on' : ''}" ${host ? '' : 'disabled'} onclick="Dubong.seasons(true)">계절 켜기<small>${R.SEASON_ROUNDS}라운드마다 봄·여름·가을·겨울</small></button>`;
    const btn = $('btn-start');
    btn.style.display = host ? '' : 'none';
    const why = room.joinOrder.length < 2 ? '친구를 기다리는 중…' : (team ? R.teamCheck(room) : null);
    btn.disabled = !!why;
    btn.textContent = why || (team ? '팀전 시작' : '게임 시작');
    $('lobby-wait').style.display = host ? 'none' : '';
  }

  function abilityChips(side) {
    const ab = side.abilities || [];
    if (!ab.length) return '<span class="abil none">능력 없음 · 성장하면 1개씩 골라요</span>';
    const extra = (a) => {
      if (a === 'reroll') return side.rerollCd ? ` (${side.rerollCd}턴 뒤)` : ' (사용 가능)';
      if (a === 'raid') return ` (${3 - (side.raidCount || 0)}턴 뒤)`;
      if (a === 'focus' && side.focusTag) return ' #' + side.focusTag;
      if (a === 'rest') return side.restedLast ? ' (이번 턴은 못 받음)' : '';
      return '';
    };
    return `<span class="abils">${ab.filter(a => R.ABILITIES[a]).map(a => `<span class="abil" title="${esc(R.ABILITIES[a].text)}">${R.ABILITIES[a].icon} ${esc(R.ABILITIES[a].name)}${esc(extra(a))}</span>`).join('')}</span>`;
  }

  const SYN_TAGS = ['숲', '물가', '간식', '놀이', '장난'];
  function tagSummary(side, label) {
    return `<div class="tagsum">${label ? `<span class="ts-l">${label}</span>` : ''}${SYN_TAGS.map(t => { const n = R.tagCount(side, t); return `<span class="ts${n ? '' : ' zero'}">#${t} <b>${n}</b></span>`; }).join('')}</div>`;
  }
  function buyLeft(room) {
    if (!room.turn || room.turn.phase !== 'buy' || !room.turn.buyAt) return R.BUY_SECONDS;
    return Math.max(0, Math.ceil((R.BUY_SECONDS * 1000 - (Date.now() - room.turn.buyAt)) / 1000));
  }

  function statusChips(room, sid) {
    const side = room.sides[sid];
    const pl = room.players[S.uid];
    const out = [];
    if (pl && R.PERSONAS[pl.persona]) out.push(`<span class="abil persona-chip" title="${esc(R.PERSONAS[pl.persona].text)}">${R.PERSONAS[pl.persona].icon} ${esc(R.PERSONAS[pl.persona].name)}</span>`);
    if (pl && pl.mission) { const M = R.MISSIONS[pl.mission]; out.push(`<span class="abil mission-chip${pl.missionDone ? ' done' : ''}" title="${esc(M.text)}">${M.icon} 비밀 미션: ${esc(M.name)} · ${pl.missionDone ? '달성!' : esc(M.text) + ' (+' + M.reward + ')'}</span>`); }
    if (side.showerBoost > 0) out.push(`<span class="abil">🌧️ #물가 1.5배 (내 차례 ${side.showerBoost - (R.currentSid(room) === sid ? 1 : 0)}번 더)</span>`);
    if (side.drought > 0) out.push(`<span class="abil warn">🌧️ #숲 카드 쉬는 중 (내 차례 ${side.drought}번)</span>`);
    const predictors = Object.keys(room.players).filter(u => room.players[u].predict && room.players[u].predict.target === sid);
    predictors.forEach(u => out.push(`<span class="abil warn">🔮 ${esc(pname(room, u))}이(가) 내 다음 주사위를 예측했어요</span>`));
    return out.length ? `<span class="abils">${out.join('')}</span>` : '';
  }

  function stageBar(stage) {
    let h = '';
    for (let i = 1; i <= 5; i++) h += `<span class="${i <= stage ? 'on' : ''}"></span>`;
    return `<div class="stagebar">${h}</div>`;
  }
  function dieFace(v, bg) {
    bg = bg || '#FFF8EC';
    return `<div class="die" style="background:${bg}">${pipGrid(v, pipColor(bg === '#FFF8EC' ? '#FFFFFF' : bg))}</div>`;
  }

  function renderGame() {
    const room = S.room;
    const sid = mySid();
    const me = sid ? room.sides[sid] : null;
    if (!me) { $('g-hero').innerHTML = '<div class="pad">관전 중이에요.</div>'; return; }
    const ph = room.turn.phase;
    const curSid = R.currentSid(room);
    const roller = R.currentUid(room);
    const myTurn = roller === S.uid;
    const team = room.mode === 'team';

    const se = R.seasonOf(room);
    const seLeft = se ? R.SEASON_ROUNDS - (((room.round || 1) - 1) % R.SEASON_ROUNDS) : 0;
    $('g-code').innerHTML = esc(room.code + ' · ' + (team ? '팀전 · ' : '') + (room.round || 1) + '라운드') + (se ? ` <span class="season-chip">${se.icon} ${esc(se.name)} · ${esc(se.text)} · ${seLeft}라운드 남음</span>` : '');
    $('g-opps').innerHTML = room.order.filter(s => s !== sid).map(s => {
      const p = room.sides[s];
      const off = p.members.filter(u => room.players[u] && room.players[u].online === false);
      return `<button class="opp${s === curSid && ph !== 'first' ? ' turn' : ''}" style="--c:${esc(p.color)}" onclick="Dubong.openSide('${s}')">
        <img src="${IMG}stage${p.stage}.webp" alt="">
        <span class="opp-t"><b>${esc(p.name)}</b>${team ? `<span class="mem">${p.members.map(u => `<i class="${u === roller ? 'now' : ''}">${esc(pname(room, u))}</i>`).join('')}</span>` : ''}<span>밀웜 ${p.coins}</span><span>성장 ${p.stage}/5</span>
        ${off.map(u => `<span class="off">${esc(pname(room, u))} 연결 끊김${S.offSeen[u] ? ' · ' + Math.max(0, Math.ceil((FORFEIT_MS - (Date.now() - S.offSeen[u])) / 1000)) + '초' : ''}</span>`).join('')}</span></button>`;
    }).join('');

    const st = R.STAGES[me.stage];
    const next = R.STAGES[me.stage + 1];
    const teammateTurn = team && curSid === sid && !myTurn && ph !== 'first';
    $('g-hero').innerHTML = `
      <div class="hero-img" style="--c:${esc(me.color)}"><img src="${IMG}stage${me.stage}.webp" alt="${esc(st.name)}"></div>
      <div class="hero-t">
        <span class="muted">${team ? esc(me.name) + ' · ' + esc(membersLabel(room, sid)) : esc(me.name) + '의 두봉'} ${myTurn && ph !== 'first' ? '<b class="myturn">내 차례</b>' : teammateTurn ? `<b class="myturn team">팀원 ${esc(pname(room, roller))} 차례</b>` : ''}</span>
        <span class="hero-name">${esc(st.name)}</span>
        ${stageBar(me.stage)}
        <span class="muted">${next ? `다음 ${esc(next.name)}까지 밀웜 ${R.levelCost(me, me.stage + 1, room)}` : ''}</span>
        <span class="coins">${COIN}<b>${me.coins}</b><span class="muted">밀웜${team ? ' (팀 공용)' : ''}</span></span>
        ${abilityChips(me)}
        ${statusChips(room, sid)}
        ${tagSummary(me)}
      </div>`;

    $('g-turn').innerHTML = renderTurnBox(room, sid, myTurn, ph, roller);
    $('g-pending').innerHTML = renderPending(room, sid, myTurn, ph);
    $('g-village-h').textContent = team ? '우리 팀 두봉이 집 · 숫자별 수입' : '내 두봉이 집 · 숫자별 수입';
    $('g-village').innerHTML = renderVillage(me);
    $('g-log').innerHTML = room.log.slice(-8).map(l => `<li class="${esc(l.kind)}">${esc(l.text)}</li>`).join('');
  }

  function renderTurnBox(room, sid, myTurn, ph, roller) {
    if (ph === 'first') {
      const fr = room.firstRoll;
      const needMission = room.players[S.uid] && !room.players[S.uid].mission;
      const iRoll = fr.contenders.includes(S.uid) && !fr.rolls[S.uid] && !needMission;
      return `<div class="fr-title">순서 정하기${fr.round > 1 ? ` · 동점이라 다시 (${fr.round}번째)` : ''}</div>
        <div class="fr-list">${fr.contenders.map(u => `<div class="fr-item${u === S.uid ? ' me' : ''}"><span>${esc(pname(room, u))}${u === S.uid ? ' (나)' : ''}</span>${fr.rolls[u] ? dieFace(fr.rolls[u], diceOf(room, u)) : '<span class="wait">굴리는 중…</span>'}</div>`).join('')}</div>
        ${iRoll ? `<div class="acts"><button class="btn gold wide" onclick="Dubong.rollFirst()">주사위 굴리기</button></div>` : `<div class="note">${needMission ? '아래에서 비밀 미션을 먼저 골라주세요' : fr.contenders.includes(S.uid) ? '다른 사람을 기다리는 중…' : '동점인 사람끼리 다시 굴리는 중…'}</div>`}
        ${isAway(room) ? `<div class="acts"><button class="btn ghost small" onclick="Dubong.skip()">안 굴린 사람 대신 굴리기</button></div>` : ''}`;
    }
    const lr = room.lastRoll && !room.lastRoll.first ? room.lastRoll : null; // 미리보기(다시 굴리기 대기)도 그대로 보여줌
    const diceHtml = lr
      ? `<div class="dice">${lr.dice.map(v => dieFace(v, diceOf(room, lr.uid))).join('')}<span class="sum">= ${lr.sum}</span><span class="who">${esc(pname(room, lr.uid))}</span></div>`
      : `<div class="dice empty">아직 주사위를 굴리지 않았어요</div>`;
    const curSid = R.currentSid(room);
    const cur = room.sides[curSid];
    const rollerName = pname(room, roller);
    const team = room.mode === 'team';
    let actions = '';
    if (myTurn && ph === 'roll') {
      actions = `<div class="acts"><button class="btn" onclick="Dubong.roll(1)">주사위 1개</button><button class="btn" onclick="Dubong.roll(2)">주사위 2개</button></div>`;
      if (R.has(cur, 'reroll')) actions += `<div class="note small">🔄 다시 굴리기 ${R.canReroll(cur) ? '이번 턴 사용 가능' : `내 차례 ${cur.rerollCd}번 뒤에 사용 가능`}</div>`;
      if (cur.coins === 0) actions += `<div class="note small">🐷 정산이 끝난 뒤에도 밀웜이 0개면 비상금 1개를 받아요</div>`;
      if (room.turn.extra) actions = `<div class="note">더블 보너스! 한 번 더 굴려요</div>` + actions;
    } else if (ph === 'move' && myTurn) {
      actions = `<div class="note">이사! 아래에서 맞바꿀 카드를 골라주세요.</div>`;
    } else if (ph === 'shower' && myTurn) {
      actions = `<div class="note">소나기! 아래에서 효과를 골라주세요.</div>`;
    } else if (ph === 'mole') {
      const o = room.turn.pending.owner;
      actions = o === sid ? `<div class="note">두더지! ${esc(cur.name)}의 카드 ${room.turn.pending.count}장을 봉인할 수 있어요. 아래에서 골라주세요.</div>` : `<div class="note">${esc(room.sides[o].name)}의 두더지가 ${curSid === sid ? '내' : esc(cur.name) + '의'} 카드를 봉인하는 중…</div>`;
    } else if (myTurn && ph === 'rerollAsk') {
      actions = `<div class="note">다시 굴리기 능력! 이 결과로 할까요?</div><div class="acts"><button class="btn gold" onclick="Dubong.reroll()">다시 굴리기</button><button class="btn green" onclick="Dubong.keepRoll()">이대로 하기</button></div>`;
    } else if (myTurn && ph === 'buy') {
      actions = `${R.hasBot(room) ? '' : `<div class="timer-row">⏱ <b id="buy-timer">${buyLeft(room)}</b>초 안에 고르지 않으면 자동으로 넘겨요</div>`}<div class="acts"><button class="btn green wide" onclick="Dubong.openShop()">간식 가게</button><button class="btn ghost" onclick="Dubong.pass()">넘기기</button></div>`;
    } else if (myTurn && ph === 'letter') {
      actions = `<div class="note">비밀 편지! 아래에서 봉인할 카드를 골라주세요.</div>`;
    } else if (myTurn && ph === 'giftTarget') {
      const co = room.turn.pending && room.turn.pending.cardOnly;
      actions = `<div class="note">${co ? '더블 선물! 카드를 줄 상대를 골라주세요.' : '선물! 선물을 받을 상대를 골라주세요.'}</div><div class="acts">` +
        room.order.filter(s => s !== curSid).map(s => `<button class="btn ghost" ${(co ? R.canGiveCard : R.canGive)(room.sides[s]) ? '' : 'disabled'} onclick="Dubong.giftTarget('${s}')">${esc(room.sides[s].name)}</button>`).join('') + `</div>`;
    } else if (myTurn && ph === 'raid') {
      const opps = room.order.filter(s => s !== curSid);
      actions = `<div class="note">🦔 가시 습격! 밀웜을 뺏을 상대를 1~2명 골라주세요.</div><div class="acts">` +
        opps.map(s => `<button class="btn ${S.raid.includes(s) ? '' : 'ghost'} small" onclick="Dubong.raidPick('${s}')">${esc(room.sides[s].name)} · ${R.raidAmount(room.sides[s])}개 (보유 ${room.sides[s].coins})</button>`).join('') +
        `</div><div class="acts"><button class="btn gold wide" ${S.raid.length ? '' : 'disabled'} onclick="Dubong.raidSend()">${S.raid.length ? S.raid.length + '명에게서 뺏기' : '상대를 골라주세요'}</button></div>`;
    } else if (ph === 'gift') {
      const t = room.turn.pending.target;
      actions = t === sid ? `<div class="note">${esc(cur.name)}에게 선물할 것을 골라 "선물하기"를 눌러주세요.${team ? ' (팀원 누구나 가능)' : ''}</div>` : `<div class="note">${esc(room.sides[t].name)}이(가) 선물을 고르는 중…</div>`;
    } else {
      const what = { roll: '주사위를 굴리는 중', rerollAsk: '다시 굴릴지 고르는 중', buy: '가게를 보는 중', letter: '봉인할 카드를 고르는 중', giftTarget: '상대를 고르는 중', raid: '가시 습격 상대를 고르는 중', move: '이사할 카드를 고르는 중', shower: '소나기 효과를 고르는 중' }[ph] || '';
      actions = `<div class="note">${curSid === sid && team ? '팀원 ' : ''}${esc(rollerName)}${team && curSid !== sid ? '(' + esc(cur.name) + ')' : ''}의 차례 · ${what}…${ph === 'buy' && !R.hasBot(room) ? ` <span class="timer-mini">⏱ <b id="buy-timer">${buyLeft(room)}</b>초</span>` : ''}</div>`;
    }
    const pl = room.players[S.uid];
    if (pl && pl.persona === 'smart') {
      const pr = pl.predict && room.sides[pl.predict.target] ? `🤓 ${esc(room.sides[pl.predict.target].name)}의 주사위를 <b>${pl.predict.num}</b>(으)로 예측 중 (바꾸기 전까지 유지)` : '🤓 아직 예측한 숫자가 없어요';
      actions += `<div class="note small">${pr}</div>`;
      if (curSid === sid && (ph === 'roll' || ph === 'buy')) actions += `<div class="acts"><button class="btn ghost small" onclick="Dubong.predOpen()">${pl.predict ? '예측 숫자 바꾸기' : '상대 주사위 예측하기'}</button></div>`;
    }
    const waitSid = ph === 'gift' ? room.turn.pending.target : ph === 'mole' ? room.turn.pending.owner : null;
    if (isAway(room) && !(myTurn && !waitSid) && waitSid !== sid) {
      const who = waitSid ? room.sides[waitSid].name : rollerName;
      actions += `<div class="acts"><button class="btn ghost small" onclick="Dubong.skip()">${esc(who)} 자리 비움 · 대신 진행</button></div>`;
    }
    return diceHtml + actions;
  }

  function isAway(room) {
    const ph = room.turn.phase;
    const idle = Date.now() - (room.updatedAt || 0) > AWAY_MS;
    if (ph === 'first') {
      const fr = room.firstRoll;
      return fr.contenders.some(u => !fr.rolls[u] && (idle || (room.players[u] && room.players[u].online === false)));
    }
    if (ph === 'gift' || ph === 'mole') {
      const t = room.sides[ph === 'gift' ? room.turn.pending.target : room.turn.pending.owner];
      return idle || t.members.every(u => room.players[u] && room.players[u].online === false);
    }
    const p = room.players[R.currentUid(room)];
    return !!p && (p.online === false || idle);
  }

  function cardChip(id, n, sealed) {
    const c = R.CARDS[id];
    return `<span class="chip" style="--c:${TYPE_COLOR[c.type]}"><img src="${IMG}${id}.webp" alt=""><span class="cn">${esc(c.name.replace(' ', ''))}</span>${n > 1 ? `<b class="cnt">×${n}</b>` : ''}${sealed ? `<em>🔒${sealed}</em>` : ''}</span>`;
  }

  function renderVillage(p) {
    let h = '';
    for (let n = 1; n <= 12; n++) {
      const ids = R.CARD_ORDER.filter(id => p.cards[id] && R.CARDS[id].dice.includes(n));
      const lr = S.room.lastRoll;
      const hit = lr && !lr.first && lr.sum === n;
      h += `<div class="cell${ids.length ? ' has' : ''}${hit ? ' hit' : ''}"><span class="num">${n}</span>${ids.map(id => cardChip(id, p.cards[id], R.sealedCount(p, id))).join('')}</div>`;
    }
    return h;
  }

  function pickTile(id, onclick, sub, on) {
    const c = R.CARDS[id];
    return `<button class="pick${on ? ' on' : ''}" style="--c:${TYPE_COLOR[c.type]}" onclick="${onclick}"><i class="pnum">${diceLabel(id)}</i><img src="${IMG}${id}.webp" alt=""><span>${esc(c.name)}</span><small>${sub}</small></button>`;
  }

  function renderPending(room, sid, myTurn, ph) {
    const pl = room.players[S.uid];
    if (ph === 'first' && pl && !pl.mission) {
      return `<div class="panel"><div class="panel-h">비밀 미션 고르기 · 상대는 내 미션을 몰라요</div><div class="ms-grid">` +
        pl.missionOffer.map(id => { const M = R.MISSIONS[id]; return `<button class="ms-card" onclick="Dubong.mission('${id}')"><span class="ms-ic">${M.icon}</span><b>${esc(M.name)}</b><small>${esc(M.text)}</small><span class="ms-rw">${COIN} +${M.reward}</span></button>`; }).join('') + `</div></div>`;
    }
    if (S.pred && pl && pl.persona === 'smart' && R.currentSid(room) === sid) {
      const opps = room.order.filter(s => s !== sid);
      if (!S.pred.target && opps.length === 1) S.pred.target = opps[0];
      let h = `<div class="panel"><div class="panel-h">🤓 예측하기 · 맞히면 밀웜 +3</div>`;
      if (opps.length > 1) h += `<div class="acts">${opps.map(s => `<button class="btn ${S.pred.target === s ? '' : 'ghost'} small" onclick="Dubong.predTarget('${s}')">${esc(room.sides[s].name)}</button>`).join('')}</div>`;
      h += `<div class="muted small">${S.pred.target ? esc(room.sides[S.pred.target].name) + '이(가) 다음에 굴릴 주사위 합' : '상대를 먼저 골라주세요'}</div><div class="num-grid">` +
        Array.from({ length: 12 }, (_, i) => i + 1).map(v => `<button class="numb${S.pred.num === v ? ' on' : ''}" onclick="Dubong.predNum(${v})">${v}</button>`).join('') +
        `</div><div class="acts"><button class="btn ghost small" onclick="Dubong.predClose()">취소</button><button class="btn gold wide" ${S.pred.target && S.pred.num ? '' : 'disabled'} onclick="Dubong.predSend()">${S.pred.num ? S.pred.num + '(으)로 예측하기' : '숫자를 골라주세요'}</button></div></div>`;
      return h;
    }
    if (ph === 'mole' && room.turn.pending.owner === sid) {
      const t = room.sides[R.currentSid(room)];
      const avail = R.sealableCards(t);
      const need = Math.min(room.turn.pending.count, avail.reduce((a, id) => a + R.activeCount(t, id), 0));
      return `<div class="panel"><div class="panel-h">두더지 · ${esc(t.name)}의 카드 ${need}장 봉인 (그 사람 다음 차례까지)</div><div class="pick-grid">` +
        avail.map(id => { const picked = S.mole.filter(x => x === id).length; return pickTile(id, `Dubong.molePick('${id}')`, `봉인 가능 ${R.activeCount(t, id)}장${picked ? ` · 선택 ${picked}` : ''}`, picked); }).join('') +
        `</div><div class="acts"><button class="btn ghost small" onclick="Dubong.moleReset()">다시 고르기</button><button class="btn wide" ${S.mole.length === need ? '' : 'disabled'} onclick="Dubong.moleSend()">봉인하기</button></div></div>`;
    }
    if (myTurn && ph === 'move') {
      const curSid = R.currentSid(room);
      const opps = room.order.filter(s => s !== curSid && R.tradable(room.sides[s]).length);
      S.mv = S.mv || { target: opps.length === 1 ? opps[0] : null, their: null, mine: null };
      const M = S.mv, me = room.sides[curSid];
      let h = `<div class="panel"><div class="panel-h">이사 · 맞바꿀 상대</div><div class="acts">` +
        opps.map(s => `<button class="btn ${M.target === s ? '' : 'ghost'} small" onclick="Dubong.mvTarget('${s}')">${esc(room.sides[s].name)}</button>`).join('') + `</div>`;
      if (M.target) {
        const t = room.sides[M.target];
        h += `<div class="panel-h">상대 카드 1장 (가져올 카드)</div><div class="pick-grid">` + R.tradable(t).map(id => pickTile(id, `Dubong.mvTheir('${id}')`, `보유 ${t.cards[id]}장`, M.their === id)).join('') + `</div>`;
        h += `<div class="panel-h">내 카드 1장 (줄 카드)</div><div class="pick-grid">` + R.tradable(me).map(id => pickTile(id, `Dubong.mvMine('${id}')`, `보유 ${me.cards[id]}장`, M.mine === id)).join('') + `</div>`;
      }
      return h + `<div class="acts"><button class="btn gold wide" ${M.target && M.their && M.mine ? '' : 'disabled'} onclick="Dubong.mvSend()">${M.their && M.mine ? esc(R.CARDS[M.mine].name) + ' ↔ ' + esc(R.CARDS[M.their].name) + ' 맞바꾸기' : '카드를 골라주세요'}</button></div></div>`;
    }
    if (myTurn && ph === 'shower') {
      const curSid = R.currentSid(room);
      const opps = room.order.filter(s => s !== curSid);
      return `<div class="panel"><div class="panel-h">소나기 · 효과 1개 고르기</div>
        <button class="opt-card" onclick="Dubong.shower('water')"><b>💧 내 #물가 카드 1.5배</b><small>내 차례 2번 동안 #물가 카드 수입 1.5배 (반올림)</small></button>
        ${opps.map(s => `<button class="opt-card" onclick="Dubong.shower('dry','${s}')"><b>🌧️ ${esc(room.sides[s].name)}의 #숲 카드 무효</b><small>그쪽 차례 2번 동안 #숲 카드와 열매 저장고·밀웜 농장이 쉬어요</small></button>`).join('')}</div>`;
    }
    if (myTurn && ph === 'letter') {
      const L = S.letter;
      const curSid = R.currentSid(room);
      const targets = room.order.filter(s => s !== curSid && R.sealableCards(room.sides[s]).length);
      if (!L.target && targets.length === 1) L.target = targets[0];
      let h = `<div class="panel"><div class="panel-h">비밀 편지 · 봉인할 상대</div><div class="acts">` +
        targets.map(s => `<button class="btn ${L.target === s ? '' : 'ghost'} small" onclick="Dubong.letterTarget('${s}')">${esc(room.sides[s].name)}</button>`).join('') + `</div>`;
      if (L.target) {
        const t = room.sides[L.target];
        const avail = R.sealableCards(t);
        const total = avail.reduce((a, id) => a + R.activeCount(t, id), 0);
        const need = Math.min(2, total);
        h += `<div class="panel-h">카드 ${need}장 고르기 (같은 카드 2장도 가능)</div><div class="pick-grid">` +
          avail.map(id => { const picked = L.picks.filter(x => x === id).length; return pickTile(id, `Dubong.letterPick('${id}')`, `봉인 가능 ${R.activeCount(t, id)}장${picked ? ` · 선택 ${picked}` : ''}`, picked); }).join('') +
          `</div><div class="acts"><button class="btn ghost small" onclick="Dubong.letterReset()">다시 고르기</button><button class="btn wide" ${L.picks.length === need ? '' : 'disabled'} onclick="Dubong.letterSend()">봉인하기</button></div>`;
      }
      return h + '</div>';
    }
    if (ph === 'gift' && room.turn.pending.target === sid) {
      const me = room.sides[sid];
      const ids = R.CARD_ORDER.filter(id => me.cards[id] && R.CARDS[id].type !== 'purple');
      const co = !!room.turn.pending.cardOnly;
      const half = Math.floor(me.coins / 2);
      const G = S.gift;
      const sel = G ? (G.kind === 'coins' ? `밀웜 ${half}개` : R.CARDS[G.id].name + ' 1장') : '';
      return `<div class="panel"><div class="panel-h">${co ? '더블 선물 · 줄 카드 1장 고르기 (특수 카드 제외)' : '선물 고르기 · 카드 1장 또는 밀웜 절반'}</div>
        <div class="pick-grid">
          ${me.coins >= 10 && !co ? `<button class="pick coins${G && G.kind === 'coins' ? ' on' : ''}" onclick="Dubong.giftPick('coins')">${COIN}<span>밀웜 ${half}개</span><small>가진 ${me.coins}개의 절반</small></button>` : ''}
          ${ids.map(id => pickTile(id, `Dubong.giftPick('${id}')`, `보유 ${me.cards[id]}장 · 비용 ${R.CARDS[id].cost}`, G && G.kind === 'card' && G.id === id)).join('')}
        </div>
        ${me.coins < 10 && !co ? '<div class="muted small">밀웜이 10개 미만이라 카드로만 줄 수 있어요.</div>' : ''}
        <div class="acts"><button class="btn gold wide" ${G ? '' : 'disabled'} onclick="Dubong.giftSend()">${G ? esc(sel) + ' 선물하기' : '선물할 것을 골라주세요'}</button></div></div>`;
    }
    return '';
  }

  function renderEnd() {
    const room = S.room;
    const w = room.sides[room.winner];
    const ranked = room.order.slice().sort((a, b) => (room.sides[b].stage - room.sides[a].stage) || (room.sides[b].coins - room.sides[a].coins));
    const goneSides = Object.keys(room.sides).filter(s => !room.order.includes(s));
    const byDc = room.endReason === 'disconnect';
    const ours = room.winner === mySid();
    $('end-winner').innerHTML = w ? `<img src="${IMG}stage${byDc ? w.stage : 5}.webp" alt=""><div class="end-name">${esc(w.name)}${ours ? (room.mode === 'team' ? ' (우리 팀)' : ' (나)') : ''} 승리!</div>
      ${room.mode === 'team' ? `<div class="muted light">${esc(membersLabel(room, room.winner))}</div>` : ''}
      <div class="muted light">${byDc ? '상대의 연결이 끊겨 게임이 끝났어요' : (room.round || 1) + '라운드 만에 대장 두봉 탄생'}</div>` : '';
    $('end-rank').innerHTML = ranked.concat(goneSides).map((s, i) => {
      const p = room.sides[s];
      return `<div class="row-player${i === 0 ? ' first' : ''}"><span class="rank">${i + 1}</span><img src="${IMG}stage${p.stage}.webp" alt=""><span class="grow"><b>${esc(p.name)}</b>${room.mode === 'team' ? `<br><span class="muted">${esc(membersLabel(room, s))}</span>` : ''}<br><span class="muted">${esc(R.STAGES[p.stage].name)} · 성장 ${p.stage}/5${goneSides.includes(s) ? ' · 연결 끊김' : ''}</span></span><span class="muted">밀웜 ${p.coins}</span></div>`;
    }).join('');
    $('btn-again').style.display = room.hostUid === S.uid ? '' : 'none';
    $('end-wait').style.display = room.hostUid === S.uid ? 'none' : '';
  }

  function renderSheet() {
    const sh = $('sheet');
    const room = S.room;
    if (!S.sheet || !room || room.status !== 'playing') { sh.classList.remove('show'); return; }
    sh.classList.add('show');
    const sid = mySid();
    if (S.sheet === 'shop') {
      const me = room.sides[sid];
      const canAct = R.currentUid(room) === S.uid && room.turn.phase === 'buy';
      const next = R.STAGES[me.stage + 1];
      const lvWhy = R.canLevelUp(room, S.uid);
      const lvCost = next ? R.levelCost(me, me.stage + 1, room) : 0;
      const tab = S.shopTab;
      const tabs = [['market', '시장 ' + room.market.slots.filter(Boolean).length], ['special', '특수 카드'], ['grow', '성장']];
      let h = `<div class="sheet-h"><h2>간식 가게</h2><span class="coins">${COIN}<b>${me.coins}</b></span><button class="x" aria-label="닫기" onclick="Dubong.closeSheet()">×</button></div>
        ${canAct && !R.hasBot(room) ? `<div class="timer-row dark">⏱ <b id="buy-timer-sheet">${buyLeft(room)}</b>초 남음</div>` : ''}
        ${tagSummary(me, '내 태그')}
        <div class="tabs">${tabs.map(([k, l]) => `<button class="tab${tab === k ? ' on' : ''}" onclick="Dubong.shopTab('${k}')">${l}</button>`).join('')}</div>`;
      const tile = (id, slot, extra) => {
        const c = R.CARDS[id];
        const why = R.canBuy(room, S.uid, id);
        const price = R.priceOf(me, id);
        let syn = '';
        if (c.perTag) syn = `지금 내 #${c.perTag} ${R.tagCount(me, c.perTag)}장 → 발동 시 ${c.mult * R.tagCount(me, c.perTag)}`;
        else if (c.perCard) syn = `지금 내 ${R.CARDS[c.perCard].name} ${me.cards[c.perCard] || 0}장 → 발동 시 ${c.mult * (me.cards[c.perCard] || 0)}`;
        else if (c.perTagAll) { const tot = room.order.reduce((a, x) => a + R.tagCount(room.sides[x], c.perTagAll), 0); syn = `지금 게임 전체 #${c.perTagAll} ${tot}장 → 발동 시 ${c.mult * tot}`; }
        return `<div class="mk-card${why ? ' dim' : ''}" style="--c:${TYPE_COLOR[c.type]}">
          <div class="mk-img"><img src="${IMG}${id}.webp" alt=""><span class="mk-dice">${diceLabel(id)}</span><span class="mk-type">${TYPE_LABEL[c.type]}</span>${me.cards[id] ? `<span class="mk-own">보유 ${me.cards[id]}</span>` : ''}</div>
          <div class="mk-name">${esc(c.name)}${c.tags.length ? ` <small>#${c.tags.join(' #')}</small>` : ''}</div>
          <div class="mk-text">${esc(c.text)}${syn ? `<br><span class="syn">${esc(syn)}</span>` : ''}${extra ? `<br><span class="muted">${extra}</span>` : ''}</div>
          <button class="btn small mk-buy" ${canAct && !why ? '' : 'disabled'} title="${esc(why || '')}" onclick="Dubong.buy('${id}'${slot != null ? ',' + slot : ''})">${COIN} ${price}</button></div>`;
      };
      if (tab === 'market') {
        h += `<div class="mk-grid">` + room.market.slots.map((id, i) => id ? tile(id, i) : `<div class="mk-card empty">빈 자리<br><small>카드 더미가 다 떨어졌어요</small></div>`).join('') + `</div>
          <div class="muted small center">사면 그 자리에 새 카드가 나와요 · 남은 카드 더미 ${room.market.deck.length}장</div>`;
      } else if (tab === 'special') {
        h += `<div class="muted small" style="margin-bottom:8px">주사위 6에 발동 · 한 게임에 1장만 가질 수 있어요${me.special ? ` (보유: ${esc(R.CARDS[me.special].name)})` : ''}</div><div class="mk-grid">` +
          R.CARD_ORDER.filter(id => R.CARDS[id].type === 'purple').map(id => tile(id, null, `남은 ${room.market.special[id] || 0}장`)).join('') + `</div>`;
      } else {
        if (next) h += `<div class="lvrow big"><img src="${IMG}stage${me.stage + 1}.webp" alt=""><div class="grow"><span class="muted">다음 성장</span><b>${esc(next.name)}</b><span class="muted">${esc(next.ability)}${R.seasonOf(room) && R.seasonIdx(room) === 2 ? ' · 가을 할인 -2' : ''}</span></div>
          <button class="btn gold" ${canAct && !lvWhy ? '' : 'disabled'} onclick="${me.stage + 1 >= 5 ? 'Dubong.levelUp()' : 'Dubong.openAbility()'}">${me.coins < lvCost ? `${lvCost} · ${lvCost - me.coins} 부족` : `성장 ${lvCost}`}</button></div>`;
        h += `<div class="muted small">${R.STAGES.slice(1).map((st, i) => `${i + 1}. ${esc(st.name)}${i ? ' ' + R.levelCost(me, i + 1, room) : ''}`).join(' → ')}</div>`;
      }
      if (!canAct) h += `<div class="muted small center" style="margin-top:8px">${room.mode === 'team' ? '우리 팀 차례에 주사위를 굴린 사람이 살 수 있어요.' : '내 차례에 주사위를 굴린 뒤 살 수 있어요.'}</div>`;
      sh.querySelector('.sheet-body').innerHTML = h;
    } else if (S.sheet === 'ability') {
      const me = room.sides[sid];
      const next = R.STAGES[me.stage + 1];
      const canAct = R.currentUid(room) === S.uid && room.turn.phase === 'buy' && next && me.stage + 1 < 5;
      if (!canAct) { S.sheet = 'shop'; return renderSheet(); }
      const pick = S.abilityPick;
      const cost = R.levelCost(me, me.stage + 1, room);
      const needTag = pick === 'focus' && !S.focusPick;
      sh.querySelector('.sheet-body').innerHTML = `<div class="sheet-h"><h2>${esc(next.name)}(으)로 성장</h2><button class="x" aria-label="닫기" onclick="Dubong.openShop()">×</button></div>
        <div class="muted" style="margin-bottom:10px">얻을 능력을 1개 골라요. 같은 능력은 한 번만 가질 수 있어요. (주사위 2개·비상금은 기본 규칙)</div>
        <div class="abil-grid">${R.abilityChoices(room, me).map(({ id, ok, why }) => {
          const A = R.ABILITIES[id];
          return `<button class="abil-tile${pick === id ? ' on' : ''}" ${ok ? '' : 'disabled'} onclick="Dubong.abilityPick('${id}')"><span class="ai">${A.icon}</span><b>${esc(A.name)}</b><small>${esc(A.text)}</small>${A.note && ok ? `<small class="anote">${esc(A.note)}</small>` : ''}${why ? `<em>${esc(why)}</em>` : ''}</button>`;
        }).join('')}</div>
        ${pick === 'focus' ? `<div class="panel-h" style="margin-top:12px">전문 분야 태그 고르기</div><div class="acts">${R.FOCUS_TAGS.map(t => `<button class="btn ${S.focusPick === t ? '' : 'ghost'} small" onclick="Dubong.focusPick('${t}')">#${t}</button>`).join('')}</div>` : ''}
        <div class="acts"><button class="btn gold wide" ${pick && !needTag ? '' : 'disabled'} onclick="Dubong.levelUp()">${!pick ? '능력을 골라주세요' : needTag ? '태그를 골라주세요' : esc(R.ABILITIES[pick].name) + (pick === 'focus' ? ' #' + S.focusPick : '') + ' 고르고 성장 (밀웜 ' + cost + ')'}</button></div>`;
    } else if (S.sheet.side) {
      const p = room.sides[S.sheet.side];
      if (!p) { S.sheet = null; sh.classList.remove('show'); return; }
      sh.querySelector('.sheet-body').innerHTML = `<div class="sheet-h"><h2>${esc(p.name)}의 두봉이 집</h2><button class="x" aria-label="닫기" onclick="Dubong.closeSheet()">×</button></div>
        <div class="lvrow"><img src="${IMG}stage${p.stage}.webp" alt=""><div class="grow"><b>${esc(R.STAGES[p.stage].name)}</b>${room.mode === 'team' ? `<span class="muted">${esc(membersLabel(room, S.sheet.side))}</span>` : ''}${stageBar(p.stage)}<span class="muted">밀웜 ${p.coins}${p.special ? ' · 특수: ' + esc(R.CARDS[p.special].name) : ''}</span>${abilityChips(p)}<span class="abils">${p.members.map(u => room.players[u] && R.PERSONAS[room.players[u].persona] ? `<span class="abil persona-chip">${R.PERSONAS[room.players[u].persona].icon} ${esc(pname(room, u))}: ${esc(R.PERSONAS[room.players[u].persona].name)}</span>` : '').join('')}${p.showerBoost > 0 ? '<span class="abil">🌧️ #물가 1.5배</span>' : ''}${p.drought > 0 ? '<span class="abil warn">🌧️ #숲 쉬는 중</span>' : ''}</span></div></div>
        ${tagSummary(p, '보유 태그')}
        <div class="village">${renderVillage(p)}</div>`;
    }
  }

  /* ---------- 공개 함수 (버튼에서 호출) ---------- */
  function lobbyTx(fn) {
    Store.tx(S.code, cur => { if (!cur) return null; const r = R.normalize(cur); fn(r); r.updatedAt = Date.now(); return r; })
      .catch(e => toast(e instanceof R.RuleError ? e.message : '바꾸지 못했어요.', 'err'));
  }
  window.Dubong = {
    pickDice(c) { S.dice = c; localStorage.setItem('dubong_dice', c); renderEntry(); },
    lobbyDice(c) { S.dice = c; localStorage.setItem('dubong_dice', c); lobbyTx(r => R.setProfile(r, S.uid, { dice: c })); },
    mode(m) { lobbyTx(r => R.setMode(r, S.uid, m)); },
    team(t) { lobbyTx(r => R.setProfile(r, S.uid, { team: t })); },
    create: createRoom,
    join() { joinRoom($('in-code').value); },
    leave() { if (S.room && S.room.status === 'playing' && !confirm('게임 중에 나가면 20초 뒤 기권 처리돼요. 나갈까요?')) return; leave(); },
    copyCode() {
      const url = location.origin + location.pathname + '?room=' + S.code;
      (navigator.share ? navigator.share({ title: '두봉이 키우기', text: '방 코드 ' + S.code, url }) : navigator.clipboard.writeText(url).then(() => toast('초대 링크를 복사했어요.', 'good'))).catch(() => {});
    },
    start() { act(r => R.startGame(r, S.uid)); },
    again() { act(r => R.backToLobby(r, S.uid)); },
    rollFirst() { act(r => R.rollFirst(r, S.uid)); },
    roll(n) { act(r => R.roll(r, S.uid, n)); },
    pass() { S.sheet = null; act(r => R.pass(r, S.uid)); },
    buy(id, slot) { S.sheet = null; act(r => R.buy(r, S.uid, id, slot)); },
    shopTab(t) { S.shopTab = t; render(); },
    persona(k) { lobbyTx(r => R.setProfile(r, S.uid, { persona: k })); },
    addBot() { lobbyTx(r => R.addBot(r, S.uid, Date.now())); },
    removeBot(id) { lobbyTx(r => R.removeBot(r, S.uid, id)); },
    botPersona(id) { const cur = S.room.players[id].persona; const nx = R.PERSONA_ORDER[(R.PERSONA_ORDER.indexOf(cur) + 1) % R.PERSONA_ORDER.length]; lobbyTx(r => R.setBotProfile(r, S.uid, id, { persona: nx })); },
    botTeam(id) { const t = S.room.players[id].team === 'A' ? 'B' : 'A'; lobbyTx(r => R.setBotProfile(r, S.uid, id, { team: t })); },
    seasons(on) { lobbyTx(r => R.setSeasons(r, S.uid, on)); },
    mission(id) { act(r => R.chooseMission(r, S.uid, id)); },
    predOpen() { const p = S.room.players[S.uid].predict; S.pred = { target: p ? p.target : null, num: p ? p.num : null }; render(); },
    predClose() { S.pred = null; render(); },
    predTarget(s) { S.pred.target = s; render(); },
    predNum(v) { S.pred.num = v; render(); },
    predSend() { const P = S.pred; S.pred = null; act(r => R.predict(r, S.uid, P.target, P.num)); },
    molePick(id) {
      const p = S.room.turn.pending, t = S.room.sides[R.currentSid(S.room)];
      const need = Math.min(p.count, R.sealableCards(t).reduce((a, x) => a + R.activeCount(t, x), 0));
      if (S.mole.length >= need) S.mole = [];
      if (S.mole.filter(x => x === id).length < R.activeCount(t, id)) S.mole.push(id);
      render();
    },
    moleReset() { S.mole = []; render(); },
    moleSend() { const m = S.mole.slice(); act(r => R.respondMole(r, S.uid, m)); },
    mvTarget(s) { S.mv = { target: s, their: null, mine: S.mv ? S.mv.mine : null }; render(); },
    mvTheir(id) { S.mv.their = id; render(); },
    mvMine(id) { S.mv.mine = id; render(); },
    mvSend() { const M = S.mv; act(r => R.chooseMove(r, S.uid, M.target, M.their, M.mine)); },
    shower(opt, s) { act(r => R.chooseShower(r, S.uid, opt, s)); },
    levelUp() { const a = S.abilityPick, t = S.focusPick; S.sheet = null; S.abilityPick = null; S.focusPick = null; act(r => R.levelUp(r, S.uid, a, t)); },
    openAbility() { S.sheet = 'ability'; S.sheetFrom = 'ability'; S.abilityPick = null; S.focusPick = null; render(); },
    abilityPick(a) { S.abilityPick = a; if (a !== 'focus') S.focusPick = null; render(); },
    focusPick(t) { S.focusPick = t; render(); },
    raidPick(s) { S.raid = S.raid.includes(s) ? S.raid.filter(x => x !== s) : (S.raid.length >= 2 ? [S.raid[1], s] : S.raid.concat(s)); render(); },
    raidSend() { const t = S.raid.slice(); act(r => R.chooseRaid(r, S.uid, t)); },
    reroll() { act(r => R.reroll(r, S.uid)); },
    keepRoll() { act(r => R.keepRoll(r, S.uid)); },
    skip() { act(r => R.skipAway(r, S.uid)); },
    giftTarget(s) { act(r => R.chooseGiftTarget(r, S.uid, s)); },
    giftPick(x) { S.gift = x === 'coins' ? { kind: 'coins' } : { kind: 'card', id: x }; render(); },
    giftSend() { const G = S.gift; if (G) act(r => R.respondGift(r, S.uid, G)); },
    letterTarget(s) { S.letter = { target: s, picks: [] }; render(); },
    letterPick(id) {
      const L = S.letter, t = S.room.sides[L.target];
      const total = R.sealableCards(t).reduce((a, x) => a + R.activeCount(t, x), 0);
      const need = Math.min(2, total);
      if (L.picks.length >= need) L.picks = [];
      if (L.picks.filter(x => x === id).length < R.activeCount(t, id)) L.picks.push(id);
      render();
    },
    letterReset() { S.letter.picks = []; render(); },
    letterSend() { const L = S.letter; act(r => R.chooseLetter(r, S.uid, L.target, L.picks.slice())); },
    openShop() { S.sheet = 'shop'; if (S.sheetFrom !== 'ability') S.shopTab = 'market'; S.sheetFrom = null; render(); },
    openSide(s) { S.sheet = { side: s }; render(); },
    closeSheet() { S.sheet = null; render(); },
    overlayNext() { Overlay.next(); }
  };

  /* ---------- 시작 ---------- */
  S.name = loadName();
  Store.ready.then(uid => {
    S.uid = uid;
    const q = new URLSearchParams(location.search);
    const code = q.get('room') || localStorage.getItem('dubong_lastRoom');
    render();
    if (code && /^\d{4}$/.test(code)) {
      Store.get(code).then(room => {
        if (room && room.players && room.players[uid]) enterRoom(code);
        else { $('in-code').value = code; localStorage.removeItem('dubong_lastRoom'); }
      }).catch(() => {});
    }
  }).catch(e => { console.error(e); toast('로그인에 실패했어요. 새로고침 해주세요.', 'err'); });
  setInterval(() => { if (S.room && S.room.status === 'playing') render(); }, 15000);
  // 컴퓨터(AI) 플레이어: 방장 화면이 대신 움직임 (사람이 볼 수 있게 조금씩 쉬면서)
  setInterval(() => {
    const room = S.room;
    if (!room || room.status !== 'playing' || room.hostUid !== S.uid || S.botBusy || !window.DubongBot) return;
    if (Overlay && Overlay.busy && Overlay.busy()) return;
    if (Date.now() - (room.updatedAt || 0) < 1500) return;
    for (const u of room.joinOrder) {
      const p = room.players[u];
      if (!p || !p.bot) continue;
      const d = window.DubongBot.decide(room, u);
      if (!d) continue;
      S.botBusy = true;
      Store.tx(S.code, cur => { if (!cur) return null; const r = R.normalize(cur); const dd = window.DubongBot.decide(r, u); if (!dd) return undefined; try { dd.run(r); } catch (e) { console.warn('bot', e); return undefined; } r.updatedAt = Date.now(); return r; })
        .catch(() => {}).then(() => { S.botBusy = false; });
      return;
    }
  }, 400);

  // 가게 단계 15초 카운트다운: 시간이 지나면 굴린 사람 화면이 넘김 (그 화면이 멈춰 있으면 다른 사람이 5초 뒤 대신 넘김)
  setInterval(() => {
    const room = S.room;
    if (!room || room.status !== 'playing' || !room.turn || room.turn.phase !== 'buy' || !room.turn.buyAt || R.hasBot(room)) return;
    const left = buyLeft(room);
    ['buy-timer', 'buy-timer-sheet'].forEach(id => { const el = $(id); if (el) el.textContent = left; });
    const over = Date.now() - room.turn.buyAt - R.BUY_SECONDS * 1000;
    const mine = R.currentUid(room) === S.uid;
    if ((mine && over >= 0) || (!mine && over >= 5000)) {
      const key = room.turn.buyAt + ':' + room.seq;
      if (S.timeoutKey === key) return;
      S.timeoutKey = key;
      if (mine) { S.sheet = null; S.abilityPick = null; }
      Store.tx(S.code, cur => { if (!cur) return null; const r = R.normalize(cur); try { R.timeoutPass(r, S.uid, Date.now()); } catch (e) { return undefined; } r.updatedAt = Date.now(); return r; }).catch(() => {});
    }
  }, 500);

  // 다른 참가자가 FORFEIT_MS 동안 계속 연결 끊김이면 게임에서 제외 (팀원이 남으면 팀은 계속)
  setInterval(() => {
    const room = S.room;
    if (!room || room.status !== 'playing' || !mySid()) { S.offSeen = {}; return; }
    let changed = false;
    const active = [].concat(...room.order.map(s => room.sides[s].members));
    active.forEach(u => {
      if (u === S.uid) return;
      const off = room.players[u] && room.players[u].online === false;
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
