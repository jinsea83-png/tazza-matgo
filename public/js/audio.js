/* ============================================================
   타짜의 한판 — 효과음(Web Audio 합성) + 내장 한국어 족보 음성
   ============================================================ */
const Sound = {
  ctx: null, sfxGain: null, voiceGain: null,
  on: true, vol: 0.7, voiceOn: true, voiceVol: 0.85,
  buffers: {}, _decoding: {}, spokeLog: [], sfxLog: [],
  VOICE: {"bbeok": "voice/bbeok.mp3", "poktan": "voice/poktan.mp3", "godori": "voice/godori.mp3", "chodan": "voice/chodan.mp3", "hongdan": "voice/hongdan.mp3", "cheongdan": "voice/cheongdan.mp3", "jjok": "voice/jjok.mp3", "ttadak": "voice/ttadak.mp3", "sseul": "voice/sseul.mp3", "go": "voice/go.mp3", "stop": "voice/stop.mp3", "jappeok": "voice/jappeok.mp3", "chongtong": "voice/chongtong.mp3", "heundeulgi": "voice/heundeulgi.mp3"},
  VOICE_TEXT: { bbeok: '뻑', poktan: '폭탄', godori: '고도리', chodan: '초단', hongdan: '홍단', cheongdan: '청단', jjok: '쪽', ttadak: '따닥', sseul: '쓸', go: '고', stop: '스톱', jappeok: '자뻑', chongtong: '총통', heundeulgi: '흔들기' },
  /* 상황별 효과음 클립 (public/audio/*.mp3 · 외부 CDN 없이 패키지 내장) */
  CLIPS: { naenwa: 'audio/naenwa.mp3', peong: 'audio/peong.mp3', ppujik: 'audio/ppujik.mp3', jjak: 'audio/jjak.mp3', pukeok: 'audio/pukeok.mp3' },
  _clips: {}, _clipDecoding: {},

  loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem('tajja_settings_v1') || 'null');
      if (s && typeof s === 'object') {
        if (typeof s.on === 'boolean') this.on = s.on;
        if (typeof s.vol === 'number') this.vol = Math.max(0, Math.min(1, s.vol));
        if (typeof s.voiceOn === 'boolean') this.voiceOn = s.voiceOn;
        if (typeof s.voiceVol === 'number') this.voiceVol = Math.max(0, Math.min(1, s.voiceVol));
      }
    } catch (e) { /* 저장소 접근 불가 시 기본값 */ }
  },
  saveSettings() {
    try { localStorage.setItem('tajja_settings_v1', JSON.stringify({ on: this.on, vol: this.vol, voiceOn: this.voiceOn, voiceVol: this.voiceVol })); } catch (e) { }
  },
  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.sfxGain = this.ctx.createGain(); this.sfxGain.connect(this.ctx.destination);
      this.voiceGain = this.ctx.createGain(); this.voiceGain.connect(this.ctx.destination);
      this.applyGains();
    } catch (e) { this.ctx = null; }
  },
  applyGains() {
    if (!this.ctx) return;
    try {
      this.sfxGain.gain.value = this.on ? this.vol : 0;
      this.voiceGain.gain.value = this.voiceOn ? this.voiceVol : 0;
    } catch (e) { }
  },
  resume() {
    this.init();
    if (this.ctx && this.ctx.state === 'suspended') { try { this.ctx.resume().catch(() => { }); } catch (e) { } }
    this.applyGains();
  },
  setOn(v) { this.on = !!v; this.applyGains(); this.saveSettings(); },
  setVol(v) { this.vol = Math.max(0, Math.min(1, v)); this.applyGains(); this.saveSettings(); },
  setVoiceOn(v) { this.voiceOn = !!v; this.applyGains(); this.saveSettings(); },
  setVoiceVol(v) { this.voiceVol = Math.max(0, Math.min(1, v)); this.applyGains(); this.saveSettings(); },

  /* ---------- 저수준 합성 도구 ---------- */
  _tone(type, f0, f1, dur, vol, delay = 0, curve = 'exp') {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, f0), t);
    if (curve === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    else o.frequency.linearRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + dur + 0.02);
  },
  _noise(dur, vol, type, freq, q = 1, delay = 0) {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const flt = this.ctx.createBiquadFilter(); flt.type = type; flt.frequency.value = freq; flt.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt); flt.connect(g); g.connect(this.sfxGain);
    src.start(t);
  },

  /* ---------- 효과음 ---------- */
  sfxClick() { this._tone('triangle', 660, 520, 0.07, 0.16); },
  sfxSlap() { // 패 치는 찰진 타격음 '짝!'
    this._noise(0.07, 0.55, 'bandpass', 2100, 1.1);
    this._tone('sine', 190, 62, 0.11, 0.5);
    this._noise(0.03, 0.3, 'highpass', 4200, 0.8, 0.012);
  },
  sfxFlip() { this._noise(0.045, 0.4, 'highpass', 2800, 0.9); this._tone('triangle', 880, 1320, 0.06, 0.14); },
  sfxEat() { this._tone('sine', 740, 740, 0.1, 0.22); this._tone('sine', 1110, 1110, 0.12, 0.2, 0.07); this._tone('triangle', 1480, 1480, 0.14, 0.14, 0.14); },
  sfxBeokk() { this._tone('sawtooth', 240, 70, 0.32, 0.34); this._noise(0.18, 0.4, 'lowpass', 500, 0.8); },
  sfxBomb() { this._noise(0.45, 0.65, 'lowpass', 420, 0.7); this._tone('sine', 110, 34, 0.55, 0.7); this._tone('square', 70, 40, 0.3, 0.2, 0.02); },
  sfxShout() { this._tone('triangle', 520, 780, 0.12, 0.22); this._tone('triangle', 780, 1040, 0.16, 0.2, 0.09); },
  sfxGo() { this._tone('square', 392, 392, 0.12, 0.16); this._tone('square', 523, 523, 0.14, 0.16, 0.11); this._tone('square', 659, 659, 0.22, 0.16, 0.23); },
  sfxStop() { this._tone('triangle', 523, 523, 0.5, 0.24); this._tone('triangle', 659, 659, 0.5, 0.2); this._tone('triangle', 784, 784, 0.55, 0.2); },
  sfxWin() {
    const seq = [523, 659, 784, 1047, 784, 1047, 1319];
    seq.forEach((f, i) => { this._tone('triangle', f, f, i === seq.length - 1 ? 0.5 : 0.16, 0.22, i * 0.12); this._tone('square', f / 2, f / 2, 0.14, 0.07, i * 0.12); });
  },
  sfxLose() { [392, 330, 262, 196].forEach((f, i) => this._tone('sawtooth', f, f * 0.98, 0.26, 0.14, i * 0.16)); },
  sfxNagari() { [330, 311, 294, 262].forEach((f, i) => this._tone('triangle', f, f, 0.24, 0.18, i * 0.15)); },
  sfxTurn() { this._tone('sine', 880, 880, 0.08, 0.1); },

  /* ---------- 상황별 효과음 (MP3 클립 + WebAudio 합성 보강) ---------- */
  _getClip(key) {
    const uri = this.CLIPS[key];
    if (!uri || !this.ctx) return Promise.resolve(null);
    if (this._clips[key]) return Promise.resolve(this._clips[key]);
    if (this._clipDecoding[key]) return this._clipDecoding[key];
    const p = (async () => {
      try {
        const r = await fetch(uri); const ab = await r.arrayBuffer();
        return await new Promise((res) => {
          try {
            const pr = this.ctx.decodeAudioData(ab, (b) => { this._clips[key] = b; res(b); }, () => res(null));
            if (pr && pr.catch) pr.catch(() => res(null));
          } catch (e) { res(null); }
        });
      } catch (e) { return null; }
    })();
    this._clipDecoding[key] = p;
    return p;
  },
  playClip(key, fallback) {
    this.sfxLog.push(key);
    if (!this.on) return;
    this.resume();
    if (!this.ctx) { if (fallback) fallback(); return; }
    this._getClip(key).then(buf => {
      if (!this.on) return;
      if (buf && this.ctx) {
        try {
          this.applyGains();
          const src = this.ctx.createBufferSource(); src.buffer = buf; src.connect(this.sfxGain); src.start();
          this._clipPlayed = (this._clipPlayed || 0) + 1;
        } catch (e) { if (fallback) fallback(); }
      } else if (fallback) fallback();
    });
  },
  /* 내놔! — 상대에게서 피를 가져올 때 (익살스러운 효과음) */
  sfxNaenwa() {
    this.playClip('naenwa', () => {
      this._tone('triangle', 520, 760, 0.14, 0.26); this._tone('triangle', 760, 1040, 0.18, 0.24, 0.14);
    });
  },
  /* 펑! — 폭탄 낼 때 */
  sfxPeong() {
    this.playClip('peong');
    if (!this.ctx || !this.on) return;
    this.resume();
    this._tone('sine', 130, 32, 0.52, 0.62);
    this._noise(0.38, 0.55, 'lowpass', 520, 0.8);
    this._tone('square', 76, 38, 0.26, 0.2, 0.02);
  },
  /* 뿌직! — 뻑(싸면) */
  sfxPpujik() {
    this.playClip('ppujik');
    if (!this.ctx || !this.on) return;
    this.resume();
    // 낮게 떨리는 방귀 소리 합성 (0.26초)
    const t = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(96 - i * 16, t + i * 0.085);
      o.frequency.exponentialRampToValueAtTime(48 - i * 8, t + i * 0.085 + 0.075);
      g.gain.setValueAtTime(0.0001, t + i * 0.085);
      g.gain.linearRampToValueAtTime(0.26 - i * 0.05, t + i * 0.085 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.085 + 0.08);
      o.connect(g); g.connect(this.sfxGain); o.start(t + i * 0.085); o.stop(t + i * 0.085 + 0.09);
    }
    this._noise(0.22, 0.24, 'lowpass', 380, 1.2);
  },
  /* 짝! — 바닥에 짝 맞는 패가 있을 때 손패 내기 (경쾌) */
  sfxJjak() {
    this.playClip('jjak');
    if (!this.ctx || !this.on) return;
    this.resume();
    this._noise(0.045, 0.5, 'bandpass', 2700, 1.4);
    this._tone('sine', 440, 150, 0.09, 0.42);
    this._noise(0.025, 0.3, 'highpass', 4600, 0.8, 0.01);
  },
  /* 퍽! — 짝 맞는 패 없이 손패 내기 (둔탁) */
  sfxPukeok() {
    this.playClip('pukeok');
    if (!this.ctx || !this.on) return;
    this.resume();
    this._noise(0.1, 0.45, 'lowpass', 300, 0.9);
    this._tone('sine', 128, 46, 0.17, 0.5);
    this._tone('triangle', 90, 50, 0.1, 0.22, 0.01);
  },
  /* 사이렌 — 족보 임박 비상 경고 (두 번 울림) */
  sfxSiren() {
    this.sfxLog.push('siren');
    if (!this.ctx || !this.on) return;
    this.resume();
    try {
      const t0 = this.ctx.currentTime;
      for (let i = 0; i < 2; i++) {
        const t = t0 + i * 0.95;
        const o = this.ctx.createOscillator(), g = this.ctx.createGain(), fl = this.ctx.createBiquadFilter();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(640, t);
        o.frequency.linearRampToValueAtTime(1280, t + 0.32);
        o.frequency.linearRampToValueAtTime(640, t + 0.64);
        o.frequency.linearRampToValueAtTime(1280, t + 0.9);
        fl.type = 'bandpass'; fl.frequency.value = 1000; fl.Q.value = 0.9;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.28, t + 0.04);
        g.gain.setValueAtTime(0.28, t + 0.8);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.94);
        o.connect(fl); fl.connect(g); g.connect(this.sfxGain);
        o.start(t); o.stop(t + 0.96);
        const o2 = this.ctx.createOscillator(), g2 = this.ctx.createGain();
        o2.type = 'square';
        o2.frequency.setValueAtTime(320, t); o2.frequency.linearRampToValueAtTime(640, t + 0.32); o2.frequency.linearRampToValueAtTime(320, t + 0.64); o2.frequency.linearRampToValueAtTime(640, t + 0.9);
        g2.gain.setValueAtTime(0.0001, t); g2.gain.linearRampToValueAtTime(0.085, t + 0.04); g2.gain.setValueAtTime(0.085, t + 0.8); g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.94);
        o2.connect(g2); g2.connect(this.sfxGain); o2.start(t); o2.stop(t + 0.96);
      }
      this._sirenAt = Date.now();
    } catch (e) { }
  },

  /* ---------- 내장 한국어 음성 ---------- */
  _b64ToBuf(b64) {
    const bin = atob(b64), len = bin.length, u8 = new Uint8Array(len);
    for (let i = 0; i < len; i++) u8[i] = bin.charCodeAt(i);
    return u8.buffer;
  },
  _getVoice(key) {
    if (this.buffers[key]) return Promise.resolve(this.buffers[key]);
    if (this._decoding[key]) return this._decoding[key];
    const uri = this.VOICE[key];
    if (!uri || !this.ctx) return Promise.resolve(null);
    const p = (async () => {
      try {
        let ab;
        if (uri.startsWith('data:')) ab = this._b64ToBuf(uri.split(',')[1]);
        else { const r = await fetch(uri); ab = await r.arrayBuffer(); }
        return await new Promise((res) => {
          try {
            const pr = this.ctx.decodeAudioData(ab, (b) => { this.buffers[key] = b; res(b); }, () => res(null));
            if (pr && pr.catch) pr.catch(() => res(null));
          } catch (e) { res(null); }
        });
      } catch (e) { return null; }
    })();
    this._decoding[key] = p;
    return p;
  },
  speak(key) {
    this.spokeLog.push(key);
    if (!this.voiceOn) return;
    this.resume();
    const text = this.VOICE_TEXT[key] || '';
    this._lastVoice = key;
    if (!this.ctx) { this._fallbackSpeak(text); return; }
    this._getVoice(key).then(buf => {
      if (buf && this.ctx) {
        try {
          this.applyGains();
          const src = this.ctx.createBufferSource(); src.buffer = buf; src.connect(this.voiceGain); src.start();
          this._voicePlayed = (this._voicePlayed || 0) + 1;
        } catch (e) { this._fallbackSpeak(text); }
      } else this._fallbackSpeak(text);
    });
  },
  _fallbackSpeak(text) {
    try {
      if (!text || !window.speechSynthesis) return;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ko-KR'; u.volume = this.voiceVol;
      window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
      this._voiceFallback = (this._voiceFallback || 0) + 1;
    } catch (e) { }
  }
};
Sound.loadSettings();

/* 백그라운드·뒤로가기 시 소리 즉시 정지 (BGM 없음 · Web Audio 합성음/음성만 사용) */
Sound.suspend = function () {
  try { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); } catch (e) { }
  try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { }
};
document.addEventListener('visibilitychange', () => { if (document.hidden) Sound.suspend(); });
window.addEventListener('pagehide', () => { Sound.suspend(); });
