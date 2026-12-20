/* ============================================================
   타짜의 한판 — 실제 한국 전통 화투패 48장 앞면 이미지 (v3)
   - 화투패 그림 출처: Wikimedia Commons, Category:PNG Hwatu
     Marcus Richert가 Louie Mantia, Jr.의 Hanafuda 그래픽을 바탕으로 제작 · Spenĉjo 추출·정리
   - 라이선스: CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/deed.ko)
   - 변경: Commons 원본 PNG(2150×3505)를 카드당 176×287 WebP로 축소(quality 84)해
     카드 ID(1:gwang, 1:tti:h, 1:pi:1 … 12:pi:1)와 1:1로 public/cards/*.webp 파일로 제공(외부 CDN 0)
   - 카드 프레임(상단 N월·★광/열/띠/피 밴드·배지, 하단 캡션, 붉은 래커+금 테두리)·
     화투패 뒷면(backSVG)·캐릭터(charSVG)는 자체 제작
   ============================================================ */
const OL = '#1A120D';
const HWATU_SRC = {
  "1:gwang": "cards/1-gwang.webp",
  "3:gwang": "cards/3-gwang.webp",
  "8:gwang": "cards/8-gwang.webp",
  "11:gwang": "cards/11-gwang.webp",
  "12:gwang": "cards/12-gwang.webp",
  "2:yeol": "cards/2-yeol.webp",
  "4:yeol": "cards/4-yeol.webp",
  "5:yeol": "cards/5-yeol.webp",
  "6:yeol": "cards/6-yeol.webp",
  "7:yeol": "cards/7-yeol.webp",
  "8:yeol": "cards/8-yeol.webp",
  "9:yeol": "cards/9-yeol.webp",
  "10:yeol": "cards/10-yeol.webp",
  "12:yeol": "cards/12-yeol.webp",
  "1:tti:h": "cards/1-tti-h.webp",
  "2:tti:h": "cards/2-tti-h.webp",
  "3:tti:h": "cards/3-tti-h.webp",
  "4:tti:g": "cards/4-tti-g.webp",
  "5:tti:g": "cards/5-tti-g.webp",
  "6:tti:c": "cards/6-tti-c.webp",
  "7:tti:g": "cards/7-tti-g.webp",
  "9:tti:c": "cards/9-tti-c.webp",
  "10:tti:c": "cards/10-tti-c.webp",
  "12:tti:x": "cards/12-tti-x.webp",
  "1:pi:1": "cards/1-pi-1.webp",
  "1:pi:2": "cards/1-pi-2.webp",
  "2:pi:1": "cards/2-pi-1.webp",
  "2:pi:2": "cards/2-pi-2.webp",
  "3:pi:1": "cards/3-pi-1.webp",
  "3:pi:2": "cards/3-pi-2.webp",
  "4:pi:1": "cards/4-pi-1.webp",
  "4:pi:2": "cards/4-pi-2.webp",
  "5:pi:1": "cards/5-pi-1.webp",
  "5:pi:2": "cards/5-pi-2.webp",
  "6:pi:1": "cards/6-pi-1.webp",
  "6:pi:2": "cards/6-pi-2.webp",
  "7:pi:1": "cards/7-pi-1.webp",
  "7:pi:2": "cards/7-pi-2.webp",
  "8:pi:1": "cards/8-pi-1.webp",
  "8:pi:2": "cards/8-pi-2.webp",
  "9:pi:1": "cards/9-pi-1.webp",
  "9:pi:2": "cards/9-pi-2.webp",
  "10:pi:1": "cards/10-pi-1.webp",
  "10:pi:2": "cards/10-pi-2.webp",
  "11:pi:1": "cards/11-pi-1.webp",
  "11:pi:2": "cards/11-pi-2.webp",
  "11:pi:3": "cards/11-pi-3.webp",
  "12:pi:1": "cards/12-pi-1.webp",
};

/* ============================================================
   48장 카드 정의 + 카드 SVG 프레임
   ============================================================ */
const RIB_NAME = { h: '홍단', c: '청단', g: '초단', x: '비띠' };
const RIB_OF = { 1: 'h', 2: 'h', 3: 'h', 4: 'g', 5: 'g', 7: 'g', 6: 'c', 9: 'c', 10: 'c', 12: 'x' };
const PI_COUNT = { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2, 10: 2, 11: 3, 12: 1 };
const MONTH_NAME = { 1:'송학', 2:'매조', 3:'벚꽃', 4:'흑싸리', 5:'난초', 6:'모란', 7:'홍싸리', 8:'공산', 9:'국화', 10:'단풍', 11:'오동', 12:'비' };
const KIND_LABEL = {
  gwang: { label: '★광', band: '#E9A81A', gloss: '#FFE066', mText: '#2A1700', pillText: '#8E5200', edge: '#7A4A00' },
  yeol:  { label: '열',  band: '#1C52D6', gloss: '#5C93FF', mText: '#FFF8E6', pillText: '#0E3CA8', edge: '#061F63' },
  tti:   { label: '띠',  band: '#CE1B27', gloss: '#FF6068', mText: '#FFF8E6', pillText: '#A50E18', edge: '#5E060C' },
  pi:    { label: '피',  band: '#2B2730', gloss: '#5C5568', mText: '#FFEFCB', pillText: '#A81446', edge: '#000000' }
};

/* 48장 덱 (고유 id = 키) */
const DECK48 = (() => {
  const d = [];
  [1,3,8,11,12].forEach(m => d.push({ key: m + ':gwang', month: m, kind: 'gwang' }));
  [2,4,5,6,7,8,9,10,12].forEach(m => d.push({ key: m + ':yeol', month: m, kind: 'yeol' }));
  [1,2,3,4,5,6,7,9,10,12].forEach(m => d.push({ key: m + ':tti:' + RIB_OF[m], month: m, kind: 'tti', ribbon: RIB_OF[m] }));
  for (let m = 1; m <= 12; m++) for (let i = 1; i <= PI_COUNT[m]; i++) {
    const dbl = (m === 12) || (m === 11 && i === 2);
    d.push({ key: m + ':pi:' + i, month: m, kind: 'pi', piIdx: i, dbl, piVal: dbl ? 2 : 1 });
  }
  d.forEach((c, i) => c.idx = i);
  return d;
})();
const CARD_BY_KEY = {}; DECK48.forEach(c => CARD_BY_KEY[c.key] = c);

/* ---- 폭탄 패 (뒤집기 전용 더미 카드 · DECK48에 포함되지 않는 보상 패) ---- */
function bombPassSVG(c) {
  const id = 'bp' + (++_uid);
  return `<svg viewBox="0 0 120 196" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <radialGradient id="${id}g" cx="50%" cy="36%" r="78%">
      <stop offset="0" stop-color="#3B4252"/><stop offset=".55" stop-color="#1A1F2B"/><stop offset="1" stop-color="#06080C"/>
    </radialGradient>
    <linearGradient id="${id}t" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFF6C2"/><stop offset=".5" stop-color="#FFD24A"/><stop offset="1" stop-color="#F08A12"/>
    </linearGradient>
    <pattern id="${id}s" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="6" height="12" fill="#FFD24A"/><rect x="6" width="6" height="12" fill="#141821"/>
    </pattern>
  </defs>
  <rect x="1" y="1" width="118" height="194" rx="10" fill="#0B0D12" stroke="#F2C655" stroke-width="2.4"/>
  <rect x="4.4" y="4.4" width="111.2" height="187.2" rx="8" fill="url(#${id}g)" stroke="#FFE066" stroke-width="1"/>
  <rect x="6" y="7" width="108" height="7" fill="url(#${id}s)" opacity=".9"/>
  <rect x="6" y="182" width="108" height="7" fill="url(#${id}s)" opacity=".9"/>
  <g transform="translate(60 80)">
    <circle r="36" fill="#0A0C11" stroke="#FFD24A" stroke-width="2.6"/>
    <circle r="30.5" fill="#12161F" stroke="#FF7A1A" stroke-width="1.3" stroke-dasharray="4 3"/>
    <circle cx="-5" cy="6" r="19" fill="#05070A" stroke="#6C7789" stroke-width="1.8"/>
    <ellipse cx="-12" cy="-1" rx="6" ry="3.4" fill="#A9B7CC" opacity=".6" transform="rotate(-34 -12 -1)"/>
    <rect x="6" y="-12" width="11" height="8" rx="2" fill="#3B4350" stroke="#8A97AB" stroke-width="1" transform="rotate(30 11 -8)"/>
    <path d="M15 -15 q8 -8 15 -3 q-8 1 -10 7" fill="none" stroke="#D98A3A" stroke-width="2.6" stroke-linecap="round"/>
    <g transform="translate(31 -21)">
      <path d="M0 -12 L3.2 -3.6 L12 0 L3.2 3.6 L0 12 L-3.2 3.6 L-12 0 L-3.2 -3.6 Z" fill="#FFE24A"/>
      <circle r="4" fill="#FFF9CC"/>
    </g>
  </g>
  <text x="60" y="138" font-size="19" font-weight="900" text-anchor="middle" fill="url(#${id}t)" stroke="#2A1300" stroke-width=".9" paint-order="stroke" font-family="'Noto Sans CJK KR','Noto Sans KR',sans-serif">💣 폭탄패</text>
  <rect x="20" y="146" width="80" height="19" rx="9.5" fill="#FFD24A" stroke="#7A4A00" stroke-width=".8"/>
  <text x="60" y="159.6" font-size="11.2" font-weight="900" text-anchor="middle" fill="#2B1600" font-family="'Noto Sans CJK KR','Noto Sans KR',sans-serif">뒤집기 전용</text>
  <text x="60" y="175.6" font-size="7.4" font-weight="800" text-anchor="middle" fill="#FFE9A8" font-family="'Noto Sans CJK KR','Noto Sans KR',sans-serif">바닥에 내지 않고 더미 1장 뒤집기</text>
</svg>`;
}

let _uid = 0;
function cardSVG(key) {
  const c = CARD_BY_KEY[key];
  if (!c) return '';
  if (c.bombPass) return bombPassSVG(c);
  const t = KIND_LABEL[c.kind], m = c.month;
  const id = 'cp' + (++_uid);
  const src = HWATU_SRC[key] || '';
  let sub = MONTH_NAME[m];
  if (c.kind === 'tti') sub = MONTH_NAME[m] + ' ' + RIB_NAME[c.ribbon];
  else if (c.dbl) sub = MONTH_NAME[m] + ' 쌍피';
  else if (c.kind === 'pi') sub = MONTH_NAME[m] + ' 피';
  const pillW = c.kind === 'gwang' ? 34 : 25;
  const pillX = 38;
  return `<svg viewBox="0 0 120 196" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" aria-hidden="true">
  <defs><clipPath id="${id}a"><rect x="1.6" y="1.6" width="116.8" height="192.8" rx="8.4"/></clipPath></defs>
  <rect x="0.7" y="0.7" width="118.6" height="194.6" rx="9.8" fill="#8E1018" stroke="#F2C655" stroke-width="1.5"/>
  <g clip-path="url(#${id}a)">
    <rect x="1.6" y="1.6" width="116.8" height="192.8" fill="#FBF4E6"/>
    <image x="1.6" y="1.6" width="116.8" height="192.8" preserveAspectRatio="xMidYMid meet" href="${src}" xlink:href="${src}"/>
    <rect x="1.6" y="1.6" width="116.8" height="192.8" fill="none" stroke="#2A0A0C" stroke-width="1.1" opacity=".5"/>
  </g>
  <rect x="4" y="4" width="32" height="20" rx="10" fill="#12231C" opacity=".9"/>
  <rect x="4" y="4" width="32" height="20" rx="10" fill="none" stroke="#FFE066" stroke-width=".9" opacity=".95"/>
  <text x="20" y="18.3" font-size="13.2" font-weight="900" text-anchor="middle" fill="#FFFFFF" font-family="'Noto Sans CJK KR','Noto Sans KR',sans-serif" letter-spacing="-.5">${m}월</text>
  <rect x="${pillX}" y="4" width="${pillW}" height="20" rx="10" fill="${t.band}" stroke="#FFF6DC" stroke-width="1"/>
  <text x="${(pillX + pillW / 2).toFixed(2)}" y="18.2" font-size="${c.kind === 'gwang' ? 11.8 : 12.9}" font-weight="900" text-anchor="middle" fill="${t.mText}" font-family="'Noto Sans CJK KR','Noto Sans KR',sans-serif">${t.label}</text>
  <text x="60" y="191.4" font-size="7.1" font-weight="800" text-anchor="middle" fill="#FFFDF6" stroke="#1A0C06" stroke-width="1.8" paint-order="stroke" font-family="'Noto Sans CJK KR','Noto Sans KR',sans-serif">${m}월 · ${sub}</text>
  </svg>`;
}

/* ---- 화투패 뒷면 (진홍 래커 + 다이아몬드 엠보싱 + 금박) ---- */
function backSVG() {
  const id = 'bk' + (++_uid);
  let petals = '';
  for (let i = 0; i < 8; i++) petals += `<ellipse cx="0" cy="-13.6" rx="3.9" ry="7.2" transform="rotate(${i * 45})" fill="#C8202C" stroke="#F2C868" stroke-width=".6" opacity=".95"/>`;
  return `<svg viewBox="0 0 120 214" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="${id}a" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#A3161F"/><stop offset=".42" stop-color="#710B13"/><stop offset=".8" stop-color="#42060A"/><stop offset="1" stop-color="#230305"/>
    </linearGradient>
    <radialGradient id="${id}l" cx="30%" cy="20%" r="92%">
      <stop offset="0" stop-color="#FFB199" stop-opacity=".40"/><stop offset=".35" stop-color="#FF8A72" stop-opacity=".10"/><stop offset=".68" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".58"/>
    </radialGradient>
    <pattern id="${id}g" width="8" height="8" patternUnits="userSpaceOnUse">
      <path d="M4 .7 L7.3 4 L4 7.3 L.7 4 Z" fill="none" stroke="#2A0306" stroke-width=".95" opacity=".78"/>
      <path d="M4 1.4 L6.6 4 L4 6.6 L1.4 4 Z" fill="none" stroke="#FF9C8A" stroke-width=".55" opacity=".44"/>
      <circle cx="4" cy="4" r=".95" fill="#FFC2A8" opacity=".46"/>
      <circle cx="4.35" cy="4.45" r=".95" fill="#1D0204" opacity=".68"/>
      <circle cx="0" cy="0" r=".85" fill="#FFC2A8" opacity=".30"/><circle cx="8" cy="8" r=".85" fill="#FFC2A8" opacity=".30"/>
      <circle cx="8" cy="0" r=".85" fill="#FFC2A8" opacity=".30"/><circle cx="0" cy="8" r=".85" fill="#FFC2A8" opacity=".30"/>
    </pattern>
    <pattern id="${id}d" width="3.2" height="3.2" patternUnits="userSpaceOnUse">
      <circle cx="1.15" cy="1.15" r=".55" fill="#FFD2BC" opacity=".26"/>
      <circle cx="1.6" cy="1.65" r=".55" fill="#120102" opacity=".5"/>
    </pattern>
    <filter id="${id}n" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="3" seed="11" stitchTiles="stitch" result="t"/>
      <feColorMatrix in="t" type="matrix" values="0 0 0 0 1  0 0 0 0 .82  0 0 0 0 .74  .55 .3 .15 0 -.28"/>
    </filter>
    <clipPath id="${id}c"><rect x="5.8" y="5.8" width="108.4" height="202.4" rx="7.6"/></clipPath>
  </defs>
  <rect x="1.2" y="1.2" width="117.6" height="211.6" rx="11.5" fill="#1B0709" stroke="#D9AE55" stroke-width="2"/>
  <rect x="3.4" y="3.4" width="113.2" height="207.2" rx="9.6" fill="#5E0B13"/>
  <rect x="4.2" y="4.2" width="111.6" height="205.6" rx="9" fill="none" stroke="#E0B355" stroke-width="1.1" opacity=".8"/>
  <g clip-path="url(#${id}c)">
    <rect x="5.8" y="5.8" width="108.4" height="202.4" fill="url(#${id}a)"/>
    <rect x="5.8" y="5.8" width="108.4" height="202.4" fill="url(#${id}g)"/>
    <rect x="5.8" y="5.8" width="108.4" height="202.4" fill="url(#${id}d)" opacity=".5"/>
    <rect x="5.8" y="5.8" width="108.4" height="202.4" filter="url(#${id}n)" opacity=".55"/>
    <rect x="5.8" y="5.8" width="108.4" height="202.4" fill="url(#${id}l)"/>
    <path d="M-10 74 L130 -16 L130 8 L-10 98 Z" fill="#FFD9C8" opacity=".07"/>
    <path d="M-10 108 L130 18 L130 26 L-10 116 Z" fill="#FFD9C8" opacity=".05"/>
    <g transform="translate(60 105)">
      <ellipse cx="0" cy="1.8" rx="30" ry="30" fill="#1A0204" opacity=".55"/>
      <circle r="28" fill="#7C0D16" stroke="#E6B450" stroke-width="1.6"/>
      <circle r="24.8" fill="none" stroke="#E6B450" stroke-width=".7" opacity=".75"/>
      <circle r="22.4" fill="#5A0910" stroke="#F0C97A" stroke-width=".6" opacity=".9"/>
      ${petals}
      <circle r="5.6" fill="#E6B450" stroke="#7A4A10" stroke-width=".8"/>
      <text y="4.2" font-size="10.2" font-weight="900" text-anchor="middle" fill="#3A1404" font-family="'Noto Serif CJK KR',serif">花</text>
    </g>
    <g fill="#E6B450" opacity=".9">
      <path d="M13.6 13.6 l2.8 -2.8 l2.8 2.8 l-2.8 2.8 z"/><path d="M100.8 13.6 l2.8 -2.8 l2.8 2.8 l-2.8 2.8 z"/>
      <path d="M13.6 194 l2.8 -2.8 l2.8 2.8 l-2.8 2.8 z"/><path d="M100.8 194 l2.8 -2.8 l2.8 2.8 l-2.8 2.8 z"/>
    </g>
  </g>
  <rect x="5.8" y="5.8" width="108.4" height="202.4" rx="7.6" fill="none" stroke="#2A0306" stroke-width="1" opacity=".8"/>
  <path d="M8.6 12 v-3.4 h12 M108.6 12 v-3.4 h-12 M8.6 196 v3.4 h12 M108.6 196 v3.4 h-12" stroke="#FFE3B0" stroke-width="1.3" fill="none" opacity=".38" stroke-linecap="round"/>
  </svg>`;
}

/* ================= 캐릭터 6종 (외형 전용 · 능력치·버프 없음) ================= */
const CHARS = [
  { id: 'tiger',  name: '백호',   bg: 'radial-gradient(circle at 50% 35%,#2C463A,#0A1310)' },
  { id: 'dragon', name: '청룡',   bg: 'radial-gradient(circle at 50% 35%,#18305E,#070C1E)' },
  { id: 'fox',    name: '홍여우', bg: 'radial-gradient(circle at 50% 35%,#4A1424,#14060B)' },
  { id: 'lion',   name: '황사자', bg: 'radial-gradient(circle at 50% 35%,#4A1A10,#160706)' },
  { id: 'crow',   name: '까마귀', bg: 'radial-gradient(circle at 50% 35%,#2E2516,#0D0905)' },
  { id: 'owl',    name: '부엉이', bg: 'radial-gradient(circle at 50% 35%,#173B34,#05110F)' }
];
function avFrame(id, bg1, bg2, content) {
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
  <defs><radialGradient id="bg-${id}" cx="50%" cy="34%" r="72%"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></radialGradient></defs>
  <circle cx="50" cy="50" r="50" fill="#0B0A08"/>
  <circle cx="50" cy="50" r="45.5" fill="url(#bg-${id})"/>
  <circle cx="50" cy="50" r="46" fill="none" stroke="#E6B450" stroke-width="2.4"/>
  <circle cx="50" cy="50" r="42.6" fill="none" stroke="#E6B450" stroke-width="0.8" opacity=".55"/>
  ${content}
  </svg>`;
}
function charSVG(id) {
  const S = `stroke="${OL}" stroke-linejoin="round" stroke-linecap="round"`;
  if (id === 'tiger') return avFrame(id, '#2C463A', '#0A1310', `
    <path d="M22 42 L16 20 L36 28 Z" fill="#E8961E" ${S} stroke-width="2.4"/>
    <path d="M78 42 L84 20 L64 28 Z" fill="#E8961E" ${S} stroke-width="2.4"/>
    <path d="M23 36 L20 25 L31 29 Z" fill="#7A3A10"/><path d="M77 36 L80 25 L69 29 Z" fill="#7A3A10"/>
    <path d="M22 52 C22 34 34 25 50 25 C66 25 78 34 78 52 C78 70 66 82 50 82 C34 82 22 70 22 52 Z" fill="#F0A02A" ${S} stroke-width="2.6"/>
    <path d="M50 27 V43 M41 29 L45 41 M59 29 L55 41" stroke="${OL}" stroke-width="3.4" fill="none"/>
    <path d="M22 56 L31 60 M23 66 L32 66 M78 56 L69 60 M77 66 L68 66" stroke="${OL}" stroke-width="3.4"/>
    <path d="M30 50 C35 46 42 47 46 52 C42 55 35 55 30 50 Z" fill="#FFE066" ${S} stroke-width="1.8"/>
    <path d="M70 50 C65 46 58 47 54 52 C58 55 65 55 70 50 Z" fill="#FFE066" ${S} stroke-width="1.8"/>
    <ellipse cx="39" cy="51" rx="1.6" ry="3.2" fill="${OL}"/><ellipse cx="61" cy="51" rx="1.6" ry="3.2" fill="${OL}"/>
    <path d="M29 46 L45 49 M71 46 L55 49" stroke="${OL}" stroke-width="2.8"/>
    <ellipse cx="41" cy="66" rx="10" ry="8" fill="#FFF3DC" ${S} stroke-width="1.8"/>
    <ellipse cx="59" cy="66" rx="10" ry="8" fill="#FFF3DC" ${S} stroke-width="1.8"/>
    <path d="M45 60 H55 L50 66 Z" fill="#2A1510" ${S} stroke-width="1.6"/>
    <path d="M50 66 V70 M50 70 C46 75 41 74 39 71 M50 70 C54 75 59 74 61 71" stroke="${OL}" stroke-width="2.2" fill="none"/>
    <path d="M28 64 L18 62 M28 68 L19 70 M72 64 L82 62 M72 68 L81 70" stroke="#FFF3DC" stroke-width="1.3" opacity=".85"/>`);
  if (id === 'dragon') return avFrame(id, '#18305E', '#070C1E', `
    <path d="M28 34 C18 26 14 14 22 8 C24 18 30 24 36 28 Z" fill="#E6B450" ${S} stroke-width="2.2"/>
    <path d="M72 34 C82 26 86 14 78 8 C76 18 70 24 64 28 Z" fill="#E6B450" ${S} stroke-width="2.2"/>
    <path d="M50 16 C44 26 40 34 40 44 M50 16 C56 26 60 34 60 44" stroke="#F2C868" stroke-width="3.4" fill="none"/>
    <path d="M50 16 C44 26 40 34 40 44 M50 16 C56 26 60 34 60 44" stroke="${OL}" stroke-width="1" fill="none" opacity=".4"/>
    <path d="M20 50 C18 34 32 26 50 26 C68 26 82 34 80 50 C82 62 74 70 68 74 C64 84 56 88 50 88 C44 88 36 84 32 74 C26 70 18 62 20 50 Z" fill="#1FA37A" ${S} stroke-width="2.6"/>
    <path d="M24 46 C14 50 10 60 14 68 C18 62 24 58 30 56 Z" fill="#E6B450" ${S} stroke-width="1.8"/>
    <path d="M76 46 C86 50 90 60 86 68 C82 62 76 58 70 56 Z" fill="#E6B450" ${S} stroke-width="1.8"/>
    <path d="M34 40 C40 30 46 26 50 26 C54 26 60 30 66 40" fill="#0C5E46" opacity=".7"/>
    <path d="M28 48 C34 43 42 44 46 50 C42 54 34 54 28 48 Z" fill="#FFE066" ${S} stroke-width="1.8"/>
    <path d="M72 48 C66 43 58 44 54 50 C58 54 66 54 72 48 Z" fill="#FFE066" ${S} stroke-width="1.8"/>
    <path d="M35 49 L42 49 M65 49 L58 49" stroke="#E02025" stroke-width="3.4" stroke-linecap="round"/>
    <ellipse cx="50" cy="70" rx="16" ry="11" fill="#0C6E52" ${S} stroke-width="2"/>
    <circle cx="43" cy="68" r="2" fill="#06110E"/><circle cx="57" cy="68" r="2" fill="#06110E"/>
    <path d="M38 78 C42 75 46 75 50 79 C54 75 58 75 62 78" stroke="#FFF3DC" stroke-width="2.4" fill="none"/>
    <path d="M42 79 L43 86 L46 80 Z M58 79 L57 86 L54 80 Z" fill="#FFF7E6" ${S} stroke-width="1.2"/>
    <path d="M30 60 C22 66 16 74 18 84 M70 60 C78 66 84 74 82 84" stroke="#E6B450" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    <path d="M50 34 L46 40 L50 46 L54 40 Z" fill="#FF4A3A"/>`);
  if (id === 'fox') return avFrame(id, '#4A1424', '#14060B', `
    <path d="M22 44 L14 14 L40 28 Z" fill="#D9432A" ${S} stroke-width="2.4"/>
    <path d="M78 44 L86 14 L60 28 Z" fill="#D9432A" ${S} stroke-width="2.4"/>
    <path d="M22 40 L18 22 L34 30 Z" fill="#2A0E14"/><path d="M78 40 L82 22 L66 30 Z" fill="#2A0E14"/>
    <path d="M20 52 C20 36 34 28 50 28 C66 28 80 36 80 52 L74 70 C68 80 60 86 50 86 C40 86 32 80 26 70 Z" fill="#D9432A" ${S} stroke-width="2.6"/>
    <path d="M28 56 C36 50 46 56 50 68 C54 56 64 50 72 56 C70 74 62 84 50 84 C38 84 30 74 28 56 Z" fill="#FFF3DC" ${S} stroke-width="1.8"/>
    <path d="M30 46 C35 43 41 44 45 48 C41 51 35 51 30 46 Z" fill="#FFD84A" ${S} stroke-width="1.6"/>
    <path d="M70 46 C65 43 59 44 55 48 C59 51 65 51 70 46 Z" fill="#FFD84A" ${S} stroke-width="1.6"/>
    <ellipse cx="38" cy="47" rx="1.5" ry="2.8" fill="${OL}"/><ellipse cx="62" cy="47" rx="1.5" ry="2.8" fill="${OL}"/>
    <path d="M29 41 L44 44 M71 41 L56 44" stroke="#2A0E14" stroke-width="2.8"/>
    <path d="M50 60 C46 60 44 63 44 65 C46 68 54 68 56 65 C56 63 54 60 50 60 Z" fill="${OL}"/>
    <path d="M50 68 V72 C46 76 42 75 40 72 M50 72 C54 76 58 75 60 72" stroke="${OL}" stroke-width="2.2" fill="none"/>
    <path d="M50 30 L46 36 L50 41 L54 36 Z" fill="#FFD84A" ${S} stroke-width="1.2"/>`);
  if (id === 'lion') return avFrame(id, '#4A1A10', '#160706', `
    <path d="M50 8 L56 20 L66 12 L66 24 L80 20 L74 32 L88 34 L78 44 L90 52 L78 58 L88 70 L74 72 L78 84 L64 80 L62 90 L50 82 L38 90 L36 80 L22 84 L26 72 L12 70 L22 58 L10 52 L22 44 L12 34 L26 32 L20 20 L34 24 L34 12 L44 20 Z" fill="#E8A21C" ${S} stroke-width="2.2"/>
    <path d="M50 26 C36 26 26 38 26 52 C26 66 36 80 50 80 C64 80 74 66 74 52 C74 38 64 26 50 26 Z" fill="#D98A24" ${S} stroke-width="2.4"/>
    <path d="M28 48 C34 43 42 44 46 50 C42 53 34 53 28 48 Z" fill="#FFE066" ${S} stroke-width="1.8"/>
    <path d="M72 48 C66 43 58 44 54 50 C58 53 66 53 72 48 Z" fill="#FFE066" ${S} stroke-width="1.8"/>
    <ellipse cx="38" cy="49" rx="1.6" ry="3.2" fill="${OL}"/><ellipse cx="62" cy="49" rx="1.6" ry="3.2" fill="${OL}"/>
    <path d="M27 43 L45 47 M73 43 L55 47" stroke="${OL}" stroke-width="3"/>
    <ellipse cx="42" cy="64" rx="11" ry="8" fill="#F7D9A8" ${S} stroke-width="1.8"/><ellipse cx="58" cy="64" rx="11" ry="8" fill="#F7D9A8" ${S} stroke-width="1.8"/>
    <path d="M44 56 H56 L50 63 Z" fill="#3A1E12" ${S} stroke-width="1.6"/>
    <path d="M50 63 V68 M50 68 C47 73 42 73 40 70 M50 68 C53 73 58 73 60 70" stroke="${OL}" stroke-width="2.2" fill="none"/>`);
  if (id === 'crow') return avFrame(id, '#2E2516', '#0D0905', `
    <path d="M50 14 C38 14 30 24 28 36 C22 46 20 62 26 76 C34 88 44 90 50 90 C56 90 66 88 74 76 C80 62 78 46 72 36 C70 24 62 14 50 14 Z" fill="#23252E" ${S} stroke-width="2.6"/>
    <path d="M30 34 C22 28 16 18 16 8 C26 12 36 18 42 26 Z" fill="#2E3242" ${S} stroke-width="2.2"/>
    <path d="M70 34 C78 28 84 18 84 8 C74 12 64 18 58 26 Z" fill="#2E3242" ${S} stroke-width="2.2"/>
    <path d="M36 38 C40 30 46 26 50 26 C54 26 60 30 64 38" fill="#4A5370" opacity=".55"/>
    <path d="M31 44 C37 40 44 42 47 48 C43 52 35 51 31 44 Z" fill="#FF3B30" ${S} stroke-width="1.6"/>
    <path d="M69 44 C63 40 56 42 53 48 C57 52 65 51 69 44 Z" fill="#FF3B30" ${S} stroke-width="1.6"/>
    <circle cx="39" cy="46" r="2" fill="#FFE066"/><circle cx="61" cy="46" r="2" fill="#FFE066"/>
    <path d="M50 50 L38 68 L50 64 L62 68 Z" fill="#E8A21C" ${S} stroke-width="2.2"/>
    <path d="M50 50 L50 64" stroke="${OL}" stroke-width="1.4"/>
    <path d="M38 70 C42 76 58 76 62 70" stroke="#4A5370" stroke-width="2" fill="none"/>
    <path d="M38 80 C36 86 34 90 30 92 M50 82 V92 M62 80 C64 86 66 90 70 92" stroke="#E6B450" stroke-width="2" fill="none" stroke-linecap="round"/>`);
  return avFrame(id, '#173B34', '#05110F', `
    <path d="M26 40 L20 18 L40 28 Z" fill="#B57A2E" ${S} stroke-width="2.4"/><path d="M74 40 L80 18 L60 28 Z" fill="#B57A2E" ${S} stroke-width="2.4"/>
    <path d="M50 22 C32 22 20 38 20 56 C20 74 34 86 50 86 C66 86 80 74 80 56 C80 38 68 22 50 22 Z" fill="#B57A2E" ${S} stroke-width="2.6"/>
    <path d="M26 46 C32 38 42 38 48 46 C48 58 42 66 34 66 C28 64 24 56 26 46 Z" fill="#FFE066" ${S} stroke-width="2"/>
    <path d="M74 46 C68 38 58 38 52 46 C52 58 58 66 66 66 C72 64 76 56 74 46 Z" fill="#FFE066" ${S} stroke-width="2"/>
    <circle cx="36" cy="52" r="5.4" fill="${OL}"/><circle cx="64" cy="52" r="5.4" fill="${OL}"/>
    <circle cx="34.4" cy="50.4" r="1.6" fill="#FFF7E6"/><circle cx="62.4" cy="50.4" r="1.6" fill="#FFF7E6"/>
    <path d="M26 40 L46 46 M74 40 L54 46" stroke="#2A1408" stroke-width="3.4"/>
    <path d="M50 58 L44 68 L50 72 L56 68 Z" fill="#F2A21A" ${S} stroke-width="1.8"/>
    <path d="M32 78 C36 84 44 88 50 88 C56 88 64 84 68 78" stroke="#2A1408" stroke-width="2" fill="none" opacity=".6"/>
    <path d="M36 74 l4 4 M44 78 l4 4 M52 79 l4 4 M60 76 l4 4" stroke="#FFE066" stroke-width="1.8" stroke-linecap="round" opacity=".8"/>`);
}
