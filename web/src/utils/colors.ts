export const PARTY_COLORS: Record<string, string> = {
  中國國民黨: '#1B5EBF',
  民主進步黨: '#1B8A5A',
  台灣民眾黨: '#1AA6B7',
  時代力量: '#D99B16',
  台灣基進: '#B9452C',
  親民黨: '#E06D1B',
  小民參政歐巴桑聯盟: '#D9468F',
  台灣綠黨: '#4D9A38',
  勞動黨: '#C43E3E',
  台聯黨: '#A87424',
  無黨籍: '#7A8392',
};

export const PARTY_SHORT: Record<string, string> = {
  中國國民黨: '國民黨',
  民主進步黨: '民進黨',
  台灣民眾黨: '民眾黨',
  時代力量: '時力',
  台灣基進: '基進',
  親民黨: '親民黨',
  小民參政歐巴桑聯盟: '歐巴桑',
  台灣綠黨: '綠黨',
  無黨籍: '無黨籍',
};

export function getPartyColor(party: string | null | undefined): string {
  if (!party) return '#C9C4BA';
  return PARTY_COLORS[party] || '#876B98';
}

export function getPartyShort(party: string | null | undefined): string {
  if (!party) return '無資料';
  return PARTY_SHORT[party] || party;
}

/** Blend hex color toward white (light) or dark slate (dark) based on intensity [0..1] */
export function shadeByStrength(hex: string, strength: number, darkMode: boolean): string {
  const s = Math.max(0.28, Math.min(1, strength));
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const bg = darkMode ? [28, 35, 44] : [248, 246, 241];
  const mr = Math.round(bg[0] + (r - bg[0]) * s);
  const mg = Math.round(bg[1] + (g - bg[1]) * s);
  const mb = Math.round(bg[2] + (b - bg[2]) * s);
  return `#${mr.toString(16).padStart(2, '0')}${mg.toString(16).padStart(2, '0')}${mb.toString(16).padStart(2, '0')}`;
}

export function getReferendumColor(agreePct: number | undefined, darkMode: boolean): string {
  if (agreePct === undefined || Number.isNaN(agreePct)) {
    return darkMode ? '#27303B' : '#DFDAD1';
  }
  if (agreePct >= 50) {
    // 50% -> 0.35, 75%+ -> 1.0
    const t = Math.min(1, 0.35 + ((agreePct - 50) / 25) * 0.65);
    return shadeByStrength('#0E8A84', t, darkMode);
  }
  const t = Math.min(1, 0.35 + ((50 - agreePct) / 25) * 0.65);
  return shadeByStrength('#C84B31', t, darkMode);
}

export function getUnitFillColor(
  unit: { leadingParty?: string | null; leadingPct?: number; agreePct?: number } | undefined,
  isReferendum: boolean,
  darkMode: boolean
): string {
  if (!unit) return darkMode ? '#222A34' : '#E2DDD4';
  if (isReferendum) {
    return getReferendumColor(unit.agreePct, darkMode);
  }
  if (!unit.leadingParty) return darkMode ? '#222A34' : '#E2DDD4';
  const base = getPartyColor(unit.leadingParty);
  const pct = unit.leadingPct ?? 45;
  // Map 20%..70% -> 0.42..1.0
  const strength = Math.max(0.42, Math.min(1, 0.42 + ((pct - 20) / 50) * 0.58));
  return shadeByStrength(base, strength, darkMode);
}

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return n.toLocaleString('zh-Hant-TW');
}

export function formatPct(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return `${n.toFixed(2)}%`;
}

export function getMarkLabel(mark: string | undefined): { text: string; tone: 'elected' | 'women' | 'tie' | 'excluded' } | null {
  if (!mark) return null;
  if (mark === '◎') return { text: '◎ 當選', tone: 'elected' };
  if (mark === '●') return { text: '● 婦女保障', tone: 'women' };
  if (mark === '?') return { text: '? 同票待抽籤', tone: 'tie' };
  if (mark === '-') return { text: '- 婦保排擠', tone: 'excluded' };
  return null;
}

export const QUICK_JUMPS: Array<{ label: string; center: [number, number]; zoom: number }> = [
  { label: '全臺本島', center: [120.95, 23.65], zoom: 6.7 },
  { label: '澎湖', center: [119.58, 23.57], zoom: 9.8 },
  { label: '金門', center: [118.37, 24.44], zoom: 10.6 },
  { label: '馬祖', center: [119.95, 26.18], zoom: 10.2 },
];
