/* 두봉이 키우기 — 배경음 + 효과음 (음원 파일 없이 Web Audio로 직접 연주)
   모드: 'all'(음악+효과음) → 'sfx'(효과음만) → 'off'(끔), localStorage에 저장 */
(function () {
  'use strict';
  let ctx = null, master = null, musicBus = null, sfxBus = null;
  let mode = localStorage.getItem('dubong_sound') || 'all';
  let bgmOn = false, bgmTimer = null, nextBar = 0, barIdx = 0;

  const BPM = 92, BEAT = 60 / BPM, BAR = BEAT * 4;
  const N = n => 440 * Math.pow(2, (n - 69) / 12); // MIDI 번호 → 주파수

  // 직접 만든 8마디 오르골 멜로디 (C 장조 5음계). [음, 박자 위치, 길이]
  const MELODY = [
    [[76, 0, 1], [79, 1, 1], [81, 2, 1.5], [79, 3.5, .5]],
    [[76, 0, 1], [74, 1, 1], [72, 2, 2]],
    [[74, 0, 1], [76, 1, .5], [79, 1.5, 1.5], [76, 3, 1]],
    [[74, 0, 1.5], [72, 1.5, .5], [74, 2, 2]],
    [[76, 0, 1], [79, 1, 1], [84, 2, 1], [81, 3, 1]],
    [[79, 0, 1.5], [76, 1.5, .5], [79, 2, 1], [81, 3, 1]],
    [[79, 0, 1], [76, 1, 1], [74, 2, .5], [76, 2.5, .5], [74, 3, 1]],
    [[72, 0, 3], [67, 3, 1]]
  ];
  const CHORDS = [[48, 55, 64], [45, 52, 60], [41, 48, 57], [43, 50, 59], [48, 55, 64], [45, 52, 60], [41, 48, 57], [43, 50, 55]];

  function ensure() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
    musicBus = ctx.createGain(); musicBus.gain.value = 0.6; musicBus.connect(master);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 1.0; sfxBus.connect(master);
    return true;
  }

  // 오르골/마림바 느낌의 한 음
  function pluck(bus, freq, t, dur, vol, type) {
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    o2.type = 'sine'; o2.frequency.value = freq * 2.01;
    const g2 = ctx.createGain(); g2.gain.value = 0.18;
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(bus);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.12, dur));
    o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
  }

  function scheduleBar(i, t) {
    const bar = MELODY[i % MELODY.length];
    bar.forEach(([n, at, len]) => pluck(musicBus, N(n), t + at * BEAT, len * BEAT * 1.6, 0.22, 'triangle'));
    const ch = CHORDS[i % CHORDS.length];
    pluck(musicBus, N(ch[0] - 12), t, BAR * 0.9, 0.16, 'sine');
    [0, 1, 2, 3].forEach(b => { // 부드러운 아르페지오
      pluck(musicBus, N(ch[(b % 2) + 1]), t + b * BEAT + BEAT * 0.5, BEAT, 0.06, 'sine');
    });
  }

  function tick() {
    if (!bgmOn || !ctx) return;
    while (nextBar < ctx.currentTime + 0.6) { scheduleBar(barIdx++, nextBar); nextBar += BAR; }
  }

  function startBgm() {
    if (mode !== 'all' || bgmOn || !ensure()) return;
    bgmOn = true;
    musicBus.gain.cancelScheduledValues(ctx.currentTime);
    musicBus.gain.setValueAtTime(0.6, ctx.currentTime);
    nextBar = ctx.currentTime + 0.1; barIdx = 0;
    tick(); bgmTimer = setInterval(tick, 200);
  }
  function stopBgm() {
    bgmOn = false; clearInterval(bgmTimer); bgmTimer = null;
    if (ctx) { musicBus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15); setTimeout(() => { if (!bgmOn && ctx) musicBus.gain.value = 0.6; }, 900); }
  }

  /* ---------- 효과음 ---------- */
  function noiseBurst(t, dur, vol) {
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; f.type = 'bandpass'; f.frequency.value = 2200; f.Q.value = 0.8;
    g.gain.value = vol; src.connect(f); f.connect(g); g.connect(sfxBus); src.start(t);
  }
  const seq = (notes, step, vol, type) => { const t = ctx.currentTime; notes.forEach((n, i) => pluck(sfxBus, N(n), t + i * step, step * 2.2, vol, type)); };

  const SFX = {
    dice() { const t = ctx.currentTime; for (let i = 0; i < 5; i++) noiseBurst(t + i * 0.06 + Math.random() * 0.02, 0.05, 0.35); },
    coin() { seq([88, 93], 0.07, 0.25, 'square'); },
    lose() { seq([67, 63], 0.12, 0.18, 'triangle'); },
    buy() { seq([72, 76, 79], 0.07, 0.22, 'triangle'); },
    turn() { seq([79, 84], 0.12, 0.2, 'sine'); },
    special() { seq([72, 75, 79, 82, 86], 0.06, 0.2, 'triangle'); },
    levelup() { seq([72, 76, 79, 84, 79, 84, 88], 0.09, 0.26, 'triangle'); },
    win() { seq([72, 76, 79, 84, 84, 86, 88, 91, 96], 0.12, 0.28, 'triangle'); },
    click() { seq([84], 0.03, 0.08, 'sine'); }
  };

  function play(name) {
    if (mode === 'off' || !ensure() || !SFX[name]) return;
    if (ctx.state === 'suspended') ctx.resume();
    try { SFX[name](); } catch (e) { /* 소리 실패는 게임에 영향 없음 */ }
  }

  // 브라우저 정책상 첫 터치 이후에만 소리가 남
  function unlock() {
    if (!ensure()) return;
    if (ctx.state === 'suspended') ctx.resume();
    if (Sound.wantBgm) startBgm();
  }
  ['pointerdown', 'keydown'].forEach(ev => window.addEventListener(ev, unlock, { passive: true }));
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else if (mode !== 'off') ctx.resume();
  });

  const LABEL = { all: '음악 켜짐', sfx: '효과음만', off: '소리 꺼짐' };
  const Sound = {
    wantBgm: false,
    play,
    bgm(on) { Sound.wantBgm = on; if (on) { if (ctx && ctx.state === 'running') startBgm(); } else stopBgm(); },
    mode() { return mode; },
    label() { return LABEL[mode]; },
    cycle() {
      mode = mode === 'all' ? 'sfx' : mode === 'sfx' ? 'off' : 'all';
      localStorage.setItem('dubong_sound', mode);
      if (mode === 'all') { ensure(); if (ctx.state === 'suspended') ctx.resume(); if (Sound.wantBgm) startBgm(); }
      else stopBgm();
      if (mode !== 'off') play('click');
      return LABEL[mode];
    }
  };
  window.Sound = Sound;
})();
