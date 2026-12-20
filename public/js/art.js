/* ============================================================
   타짜의 한판 — 화투패 앞면 이미지 48장 + 보너스 패 3장 (총 51장 · v4)
   - 기존 48장: Wikimedia Commons, Category:PNG Hwatu
     Marcus Richert가 Louie Mantia, Jr.의 Hanafuda 그래픽을 바탕으로 제작 · Spenĉjo 추출·정리
     라이선스: CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/deed.ko)
     Commons 원본 PNG(2150×3505)를 카드당 176×287 WebP로 축소해 카드 ID와 1:1로 public/cards/*.webp 제공
   - 보너스 패 3장(보너스 쌍피 2장 · 보너스 3피 1장): 자체 제작 일러스트 + '보너스 쌍피'/'보너스 3피' 표기
     public/cards/bonus-pi2-1.webp · bonus-pi2-2.webp · bonus-pi3-1.webp (352×574 WebP)
   - 카드 프레임(상단 월/종류 배지·하단 캡션, 붉은 래커+금 테두리)·화투패 뒷면(backSVG)은 자체 제작 · 캐릭터/아바타 없음(2인 전용 초간단판)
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
  "bonus:pi2:1": "cards/bonus-pi2-1.webp",
  "bonus:pi2:2": "cards/bonus-pi2-2.webp",
  "bonus:pi3:1": "cards/bonus-pi3-1.webp"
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

/* 보너스 패 3장 (month 0 · kind 'pi' · bonus = 피 값 / dbl = 쌍피 계열) */
const BONUS_CARDS = [
  { key: 'bonus:pi2:1', month: 0, kind: 'pi', piIdx: 6, dbl: true, bonus: 2, piVal: 2 },
  { key: 'bonus:pi2:2', month: 0, kind: 'pi', piIdx: 7, dbl: true, bonus: 2, piVal: 2 },
  { key: 'bonus:pi3:1', month: 0, kind: 'pi', piIdx: 8, dbl: true, bonus: 3, piVal: 3 }
];

/* 덱 51장 (48장 + 보너스 패 3장) */
const DECK48 = (() => {
  const d = [];
  [1,3,8,11,12].forEach(m => d.push({ key: m + ':gwang', month: m, kind: 'gwang' }));
  [2,4,5,6,7,8,9,10,12].forEach(m => d.push({ key: m + ':yeol', month: m, kind: 'yeol' }));
  [1,2,3,4,5,6,7,9,10,12].forEach(m => d.push({ key: m + ':tti:' + RIB_OF[m], month: m, kind: 'tti', ribbon: RIB_OF[m] }));
  for (let m = 1; m <= 12; m++) for (let i = 1; i <= PI_COUNT[m]; i++) {
    const dbl = (m === 12) || (m === 11 && i === 2);
    d.push({ key: m + ':pi:' + i, month: m, kind: 'pi', piIdx: i, dbl, piVal: dbl ? 2 : 1 });
  }
  BONUS_CARDS.forEach(c => d.push(Object.assign({}, c)));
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
  const isBonus = !!c.bonus;
  const t = isBonus
    ? { label: c.bonus === 2 ? '쌍피' : '3피', band: c.bonus === 2 ? '#B0155E' : '#6D28A8', gloss: '#EE7AB4', mText: '#FFF8E6', pillText: '#7A0A3C', edge: '#3E0520' }
    : KIND_LABEL[c.kind];
  const m = c.month;
  const id = 'cp' + (++_uid);
  const src = HWATU_SRC[key] || '';
  let sub = MONTH_NAME[m];
  if (isBonus) sub = c.bonus === 2 ? '보너스 쌍피 (2피)' : '보너스 3피 (3피)';
  else if (c.kind === 'tti') sub = MONTH_NAME[m] + ' ' + RIB_NAME[c.ribbon];
  else if (c.dbl) sub = MONTH_NAME[m] + ' 쌍피';
  else if (c.kind === 'pi') sub = MONTH_NAME[m] + ' 피';
  const pillW = (c.kind === 'gwang' || isBonus) ? 34 : 25;
  const pillX = isBonus ? 45 : 38;
  return `<svg viewBox="0 0 120 196" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" aria-hidden="true">
  <defs><clipPath id="${id}a"><rect x="1.6" y="1.6" width="116.8" height="192.8" rx="8.4"/></clipPath></defs>
  <rect x="0.7" y="0.7" width="118.6" height="194.6" rx="9.8" fill="#8E1018" stroke="#F2C655" stroke-width="1.5"/>
  <g clip-path="url(#${id}a)">
    <rect x="1.6" y="1.6" width="116.8" height="192.8" fill="#FBF4E6"/>
    <image x="1.6" y="1.6" width="116.8" height="192.8" preserveAspectRatio="xMidYMid meet" href="${src}" xlink:href="${src}"/>
    <rect x="1.6" y="1.6" width="116.8" height="192.8" fill="none" stroke="#2A0A0C" stroke-width="1.1" opacity=".5"/>
  </g>
  <rect x="4" y="4" width="${isBonus ? 39 : 32}" height="20" rx="10" fill="${isBonus ? '#3B1500' : '#12231C'}" opacity=".92"/>
  <rect x="4" y="4" width="${isBonus ? 39 : 32}" height="20" rx="10" fill="none" stroke="#FFE066" stroke-width=".9" opacity=".95"/>
  <text x="${isBonus ? 23.5 : 20}" y="18.3" font-size="${isBonus ? 10.2 : 13.2}" font-weight="900" text-anchor="middle" fill="#FFFFFF" font-family="'Noto Sans CJK KR','Noto Sans KR',sans-serif" letter-spacing="-.5">${isBonus ? '보너스' : m + '월'}</text>
  <rect x="${pillX}" y="4" width="${pillW}" height="20" rx="10" fill="${t.band}" stroke="#FFF6DC" stroke-width="1"/>
  <text x="${(pillX + pillW / 2).toFixed(2)}" y="18.2" font-size="${(c.kind === 'gwang' || isBonus) ? 11.8 : 12.9}" font-weight="900" text-anchor="middle" fill="${t.mText}" font-family="'Noto Sans CJK KR','Noto Sans KR',sans-serif">${t.label}</text>
  <text x="60" y="191.4" font-size="${isBonus ? 6.9 : 7.1}" font-weight="800" text-anchor="middle" fill="#FFFDF6" stroke="#1A0C06" stroke-width="1.8" paint-order="stroke" font-family="'Noto Sans CJK KR','Noto Sans KR',sans-serif">${isBonus ? sub : m + '월 · ' + sub}</text>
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

