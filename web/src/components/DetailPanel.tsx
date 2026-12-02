import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  MapPin,
  Search,
  Vote,
} from 'lucide-react';
import type {
  CandidateVote,
  CountyData,
  DistrictData,
  DrillLevel,
  ElectionUnitSummary,
  NationalData,
  TownData,
  ViewKey,
} from '../types/election';
import {
  formatNumber,
  formatPct,
  getMarkLabel,
  getPartyColor,
  getPartyShort,
} from '../utils/colors';
import { AnimatedNumber } from './AnimatedNumber';

interface DetailPanelProps {
  level: DrillLevel;
  viewKey: ViewKey;
  loading: boolean;
  nationalData: NationalData | null;
  countyData: CountyData | null;
  townData: TownData | null;
  selectedCounty: { id: string; name: string } | null;
  selectedTown: { id: string; name: string } | null;
  selectedVillageId: string | null;
  activeDistrictId: number | null;
  onHoverDistrict: (memberIds: string[]) => void;
  onSelectDistrict: (dist: DistrictData | null) => void;
  onSelectCounty: (id: string, name: string) => void;
  onSelectTown: (id: string, name: string) => void;
  onSelectVillage: (id: string, name: string) => void;
}

const LEVEL_BADGE: Record<DrillLevel, string> = {
  national: '全國總覽',
  county: '縣市層級',
  town: '鄉鎮市區',
  village: '村里層級',
};

export function DetailPanel({
  level,
  viewKey,
  loading,
  nationalData,
  countyData,
  townData,
  selectedCounty,
  selectedTown,
  selectedVillageId,
  activeDistrictId,
  onHoverDistrict,
  onSelectDistrict,
  onSelectCounty,
  onSelectTown,
  onSelectVillage,
}: DetailPanelProps) {
  const [expandedStation, setExpandedStation] = useState<string | null>(null);
  const [showUnmatched, setShowUnmatched] = useState(false);
  const [subFilter, setSubFilter] = useState('');

  const isReferendum = viewKey === 'referendum';

  // Resolve current focused unit & title
  let title = '全臺總覽';
  const subtitle = nationalData ? `${nationalData.label}・${nationalData.sublabel}` : '';
  let currentUnit: ElectionUnitSummary | null = null;
  let activeDistrict: DistrictData | null = null;

  if (level === 'national') {
    title = '全臺總覽';
  } else if (level === 'county' && selectedCounty) {
    title = selectedCounty.name;
    currentUnit = countyData?.county ?? nationalData?.counties[selectedCounty.id] ?? null;
    if (activeDistrictId && countyData?.districts) {
      activeDistrict = countyData.districts.find((d) => d.unitId === activeDistrictId) ?? null;
    }
  } else if (level === 'town' && selectedTown) {
    title = `${selectedCounty?.name ?? ''}${selectedTown.name}`;
    currentUnit = townData?.town ?? countyData?.townships[selectedTown.id] ?? null;
    if (activeDistrictId && townData?.districts) {
      activeDistrict = townData.districts.find((d) => d.unitId === activeDistrictId) ?? null;
    }
  } else if (level === 'village' && selectedVillageId) {
    const vFound =
      townData?.villages[selectedVillageId] ??
      townData?.unmatchedVillages.find((v) => v.id === selectedVillageId) ??
      null;
    currentUnit = vFound;
    title = `${selectedTown?.name ?? ''} ${vFound?.name ?? ''}`;
  }

  const panelKey = `${viewKey}-${level}-${selectedCounty?.id ?? ''}-${selectedTown?.id ?? ''}-${selectedVillageId ?? ''}-${activeDistrictId ?? ''}`;
  const asideRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setSubFilter('');
    setExpandedStation(null);
    if (asideRef.current) asideRef.current.scrollTop = 0;
  }, [panelKey]);

  // Extract KPIs
  const electors =
    activeDistrict?.electors ??
    (level === 'national' ? nationalData?.summary.electors : currentUnit?.electors) ??
    null;
  const valid =
    activeDistrict?.valid ??
    (level === 'national' ? nationalData?.summary.valid : currentUnit?.valid) ??
    0;
  const turnout =
    activeDistrict?.turnout ??
    (level === 'national' ? nationalData?.summary.turnout : currentUnit?.turnout) ??
    null;
  const provenance = activeDistrict?.provenance ?? currentUnit?.provenance ?? null;

  const candidates: CandidateVote[] = activeDistrict?.candidates ?? currentUnit?.candidates ?? [];

  const partySeats =
    level === 'national'
      ? nationalData?.summary.partySeats
      : currentUnit?.partySeats;
  const partyVotes =
    level === 'national'
      ? nationalData?.summary.partyVotes
      : currentUnit?.partyVotes;

  const districts: DistrictData[] =
    level === 'county'
      ? countyData?.districts ?? []
      : level === 'town'
      ? townData?.districts ?? []
      : [];

  // Child regions list for direct sidebar drill-down
  const childList = useMemo(() => {
    const items: Array<{ id: string; name: string; unit: ElectionUnitSummary; onClick: () => void }> = [];
    if (level === 'national' && nationalData) {
      Object.values(nationalData.counties)
        .sort((a, b) => (b.valid || 0) - (a.valid || 0))
        .forEach((c) => {
          items.push({
            id: c.id,
            name: c.name,
            unit: c,
            onClick: () => onSelectCounty(c.id, c.name),
          });
        });
    } else if (level === 'county' && countyData) {
      Object.values(countyData.townships)
        .sort((a, b) => (b.valid || 0) - (a.valid || 0))
        .forEach((t) => {
          items.push({
            id: t.id,
            name: t.name,
            unit: t,
            onClick: () => onSelectTown(t.id, t.name),
          });
        });
    } else if (level === 'town' && townData) {
      Object.values(townData.villages)
        .sort((a, b) => (b.valid || 0) - (a.valid || 0))
        .forEach((v) => {
          items.push({
            id: v.id,
            name: v.name,
            unit: v,
            onClick: () => onSelectVillage(v.id, v.name),
          });
        });
    }
    return items;
  }, [level, nationalData, countyData, townData, onSelectCounty, onSelectTown, onSelectVillage]);

  const filteredChildren = useMemo(() => {
    const q = subFilter.trim();
    if (!q) return childList;
    const norm = q.replace(/台/g, '臺');
    return childList.filter((item) => item.name.includes(q) || item.name.includes(norm));
  }, [childList, subFilter]);

  const maxChildValid = useMemo(
    () => Math.max(1, ...childList.map((i) => i.unit.valid || 0)),
    [childList]
  );

  // Leading highlight for single-winner / unit hero banner
  const topCandidate = candidates[0] ?? null;
  const heroColor = isReferendum
    ? ((level === 'national' ? nationalData?.summary.agreePct : currentUnit?.agreePct) ?? 0) >= 50
      ? '#0E8A84'
      : '#C84B31'
    : getPartyColor(topCandidate?.party ?? currentUnit?.leadingParty);

  return (
    <aside ref={asideRef} className="detail-panel" aria-label="選舉資料明細面板">
      <div key={panelKey} className="panel-content panel-enter">
        {/* Editorial Header */}
        <header className="panel-header">
          <div className="panel-badges">
            <span className="level-badge">{activeDistrict ? '選舉區明細' : LEVEL_BADGE[level]}</span>
            <span className="race-badge">{subtitle}</span>
            {provenance && (
              <span
                className={`prov-badge ${provenance === 'derived' ? 'is-derived' : ''}`}
                title={
                  provenance === 'derived'
                    ? '此層級數字由本資料庫依投開票所或下層單位加總推算'
                    : '直接擷取自中選會頁面原樣數字'
                }
              >
                {provenance === 'derived' ? '加總推算' : '中選會原樣'}
              </span>
            )}
          </div>

          <h2 className="panel-title">{activeDistrict ? activeDistrict.name : title}</h2>

          {activeDistrict && (
            <button
              type="button"
              className="clear-district-btn"
              onClick={() => onSelectDistrict(null)}
            >
              ← 返回 {title} 總覽
            </button>
          )}

          {currentUnit?.sharedStation && (
            <div className="notice-banner is-warn">
              <AlertTriangle size={14} />
              <span>本村里與鄰近村里共用投開票所，票數為合併統計，請勿重複加總。</span>
            </div>
          )}
        </header>

        {loading && (
          <div className="panel-loading">
            <div className="spinner" />
            <span>正在載入該區選舉資料…</span>
          </div>
        )}

        {/* Empty state when area has no such election */}
        {!loading && level !== 'national' && !currentUnit && !activeDistrict ? (
          <div className="empty-state">
            <Vote size={28} />
            <p>
              <strong>{title}</strong> 在「{nationalData?.label}」項目下無選舉資料。
            </p>
            <p className="empty-sub">
              （例如直轄市之一般市轄區長為官派，僅直轄市山地原住民區與縣轄鄉鎮市有鄉鎮市長及代表選舉。）
            </p>
          </div>
        ) : (
          <>
            {/* Editorial Leading Result Spotlight */}
            {(topCandidate || (currentUnit?.leadingName && !isReferendum)) && (
              <div
                className="spotlight-banner"
                style={{ '--spot-color': heroColor } as React.CSSProperties}
              >
                <div className="spotlight-left">
                  <span className="spotlight-eyebrow">
                    <Award size={12} />
                    {candidates.length > 0 ? '最高票領先' : '該區領先政黨'}
                  </span>
                  <div className="spotlight-name">
                    {topCandidate ? topCandidate.name : currentUnit?.leadingName}
                  </div>
                </div>
                <div className="spotlight-right tabular-nums">
                  <span className="spotlight-pct">
                    {formatPct(topCandidate ? topCandidate.pct : currentUnit?.leadingPct)}
                  </span>
                  <span className="spotlight-votes">
                    {formatNumber(topCandidate ? topCandidate.votes : currentUnit?.leadingVotes)} 票
                  </span>
                </div>
              </div>
            )}

            {/* KPI Summary Row */}
            <section className="kpi-grid">
              <div className="kpi-card">
                <span className="kpi-label">投票率</span>
                <strong className="kpi-value">
                  <AnimatedNumber value={turnout} decimals={2} suffix="%" />
                </strong>
                {turnout !== null && (
                  <div className="kpi-micro-bar">
                    <div className="kpi-micro-fill" style={{ width: `${Math.min(100, turnout)}%` }} />
                  </div>
                )}
              </div>
              <div className="kpi-card">
                <span className="kpi-label">有效票數</span>
                <strong className="kpi-value">
                  <AnimatedNumber value={valid} />
                </strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">選舉人數</span>
                <strong className="kpi-value">
                  <AnimatedNumber value={electors} />
                </strong>
              </div>
              {isReferendum ? (
                <div className="kpi-card">
                  <span className="kpi-label">同意率</span>
                  <strong
                    className="kpi-value"
                    style={{
                      color:
                        ((level === 'national'
                          ? nationalData?.summary.agreePct
                          : currentUnit?.agreePct) ?? 0) >= 50
                          ? '#0E8A84'
                          : '#C84B31',
                    }}
                  >
                    <AnimatedNumber
                      value={
                        level === 'national'
                          ? nationalData?.summary.agreePct
                          : currentUnit?.agreePct
                      }
                      decimals={2}
                      suffix="%"
                    />
                  </strong>
                </div>
              ) : (
                <div className="kpi-card">
                  <span className="kpi-label">
                    {candidates.length > 0 ? '領先票差' : '應選／當選'}
                  </span>
                  <strong className="kpi-value">
                    {candidates.length > 0 ? (
                      <AnimatedNumber value={activeDistrict?.margin ?? currentUnit?.margin ?? 0} />
                    ) : (
                      <AnimatedNumber
                        value={
                          level === 'national'
                            ? nationalData?.summary.electedTotal
                            : currentUnit?.electedTotal
                        }
                        suffix=" 席"
                      />
                    )}
                  </strong>
                </div>
              )}
            </section>

            {/* Referendum Breakdown */}
            {isReferendum && (
              <section className="panel-section">
                <h3 className="section-title">公投第 22 案票數分佈</h3>
                {(() => {
                  const agree =
                    (level === 'national' ? nationalData?.summary.agree : currentUnit?.agree) ?? 0;
                  const disagree =
                    (level === 'national'
                      ? nationalData?.summary.disagree
                      : currentUnit?.disagree) ?? 0;
                  const agreePct =
                    (level === 'national'
                      ? nationalData?.summary.agreePct
                      : currentUnit?.agreePct) ?? 0;
                  const disagreePct =
                    (level === 'national'
                      ? nationalData?.summary.disagreePct
                      : currentUnit?.disagreePct) ?? 0;
                  return (
                    <div className="ref-detail-box">
                      <div className="ref-dual-bar">
                        <div className="ref-bar-agree" style={{ width: `${agreePct}%` }} />
                        <div className="ref-bar-disagree" style={{ width: `${disagreePct}%` }} />
                      </div>
                      <div className="ref-stats-grid">
                        <div className="ref-stat">
                          <span className="dot" style={{ backgroundColor: '#0E8A84' }} />
                          <div>
                            <div className="ref-stat-label">同意</div>
                            <div className="ref-stat-num tabular-nums">
                              <AnimatedNumber value={agree} /> 票（{formatPct(agreePct)}）
                            </div>
                          </div>
                        </div>
                        <div className="ref-stat">
                          <span className="dot" style={{ backgroundColor: '#C84B31' }} />
                          <div>
                            <div className="ref-stat-label">不同意</div>
                            <div className="ref-stat-num tabular-nums">
                              <AnimatedNumber value={disagree} /> 票（{formatPct(disagreePct)}）
                            </div>
                          </div>
                        </div>
                      </div>
                      {level === 'national' && nationalData?.summary.threshold && (
                        <div className="ref-threshold-box">
                          <div className="ref-threshold-top">
                            <span>
                              <CheckCircle2 size={14} style={{ color: '#0E8A84' }} />{' '}
                              {nationalData.summary.passed ? '達法定通過門檻（計算值）' : '未達法定門檻'}
                            </span>
                            <span className="tabular-nums">
                              門檻 {formatNumber(nationalData.summary.threshold)} 票（25%）
                            </span>
                          </div>
                          <div className="ref-threshold-sub tabular-nums">
                            同意票佔總投票權人：{formatPct(nationalData.summary.agreeToElectors)}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </section>
            )}

            {/* Candidate Results Bars */}
            {!isReferendum && candidates.length > 0 && (
              <section className="panel-section">
                <div className="section-head">
                  <h3 className="section-title">候選人得票明細</h3>
                  <span className="section-count">{candidates.length} 位候選人</span>
                </div>
                <div className="candidate-list">
                  {candidates.map((c, idx) => {
                    const mark = getMarkLabel(c.mark);
                    const partyColor = getPartyColor(c.party);
                    return (
                      <div
                        key={`${c.no}-${c.name}`}
                        className={`candidate-row ${c.elected ? 'is-elected' : ''}`}
                        style={{ animationDelay: `${Math.min(idx * 28, 240)}ms` }}
                      >
                        <div className="cand-top">
                          <div className="cand-identity">
                            <span className="cand-no">{c.no}</span>
                            <span className="cand-name">{c.name}</span>
                            <span
                              className="party-pill"
                              style={{
                                backgroundColor: `${partyColor}18`,
                                color: partyColor,
                                borderColor: `${partyColor}38`,
                              }}
                            >
                              {getPartyShort(c.party)}
                            </span>
                            {c.incumbent && (
                              <span className="incumbent-tag" title="推算現任">
                                現
                              </span>
                            )}
                            {mark && (
                              <span className={`mark-badge tone-${mark.tone}`}>{mark.text}</span>
                            )}
                          </div>
                          <div className="cand-numbers tabular-nums">
                            <strong>{formatNumber(c.votes)}</strong>
                            <span className="cand-pct">{formatPct(c.pct)}</span>
                          </div>
                        </div>
                        <div className="cand-bar-track">
                          <div
                            className="cand-bar-fill"
                            style={{
                              width: `${Math.max(1.5, Math.min(100, c.pct))}%`,
                              backgroundColor: partyColor,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Party Seat / Vote Breakdown for Aggregated Views */}
            {!isReferendum && candidates.length === 0 && (partySeats || partyVotes) && (
              <section className="panel-section">
                <h3 className="section-title">政黨席次與總得票分佈</h3>
                {partySeats && Object.keys(partySeats).length > 0 && (
                  <>
                    <div className="seat-stacked-bar">
                      {Object.entries(partySeats).map(([party, seats]) => {
                        const totalS = Object.values(partySeats).reduce((a, b) => a + b, 0) || 1;
                        return (
                          <div
                            key={party}
                            className="seat-segment"
                            style={{
                              width: `${(seats / totalS) * 100}%`,
                              backgroundColor: getPartyColor(party),
                            }}
                            title={`${getPartyShort(party)}：${seats} 席`}
                          />
                        );
                      })}
                    </div>
                    <div className="party-summary-grid">
                      {Object.entries(partySeats)
                        .slice(0, 8)
                        .map(([party, seats]) => {
                          const vCount = partyVotes?.[party] ?? 0;
                          const vPct = valid > 0 ? (vCount / valid) * 100 : 0;
                          return (
                            <div key={party} className="party-summary-item">
                              <div className="party-summary-left">
                                <span
                                  className="legend-swatch"
                                  style={{ backgroundColor: getPartyColor(party) }}
                                />
                                <span>{getPartyShort(party)}</span>
                              </div>
                              <div className="party-summary-right tabular-nums">
                                <strong>{formatNumber(seats)} 席</strong>
                                <span>{formatPct(vPct)}</span>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </>
                )}
              </section>
            )}

            {/* Districts List (for Council / Rep views) */}
            {districts.length > 0 && !activeDistrict && (
              <section className="panel-section">
                <div className="section-head">
                  <h3 className="section-title">選舉區一覽（滑過地圖同步高亮）</h3>
                  <span className="section-count">{districts.length} 選區</span>
                </div>
                <div className="district-list">
                  {districts.map((d) => (
                    <button
                      key={d.unitId}
                      type="button"
                      className="district-item"
                      onMouseEnter={() => onHoverDistrict(d.memberIds)}
                      onMouseLeave={() => onHoverDistrict([])}
                      onClick={() => onSelectDistrict(d)}
                    >
                      <div className="district-item-left">
                        <span
                          className="legend-swatch"
                          style={{ backgroundColor: getPartyColor(d.leadingParty) }}
                        />
                        <span className="district-name">{d.name}</span>
                      </div>
                      <div className="district-item-right tabular-nums">
                        <span>當選 {d.electedCount} 席</span>
                        <ChevronRight size={14} />
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Polling Stations Accordion (Village Level) */}
            {level === 'village' && currentUnit?.stations && currentUnit.stations.length > 0 && (
              <section className="panel-section">
                <div className="section-head">
                  <h3 className="section-title">
                    <MapPin size={14} /> 投開票所明細
                  </h3>
                  <span className="section-count">{currentUnit.stations.length} 所</span>
                </div>
                <div className="station-list">
                  {currentUnit.stations.map((st) => {
                    const open = expandedStation === st.code;
                    return (
                      <div key={st.code} className="station-card">
                        <button
                          type="button"
                          className="station-header"
                          onClick={() => setExpandedStation(open ? null : st.code)}
                        >
                          <div className="station-title">
                            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            <span>第 {st.code} 投開票所</span>
                          </div>
                          <span className="station-valid tabular-nums">
                            有效票 {formatNumber(st.valid)}
                          </span>
                        </button>
                        {open && (
                          <div className="station-body">
                            {isReferendum ? (
                              <div className="station-ref-row tabular-nums">
                                <span style={{ color: '#0E8A84' }}>
                                  同意 {formatNumber(st.agree)}（{formatPct(st.agreePct)}）
                                </span>
                                <span style={{ color: '#C84B31' }}>
                                  不同意 {formatNumber(st.disagree)}（{formatPct(st.disagreePct)}）
                                </span>
                              </div>
                            ) : (
                              st.candidates?.map((sc) => (
                                <div key={`${sc.no}-${sc.name}`} className="station-cand-row tabular-nums">
                                  <span className="station-cand-name">
                                    <span
                                      className="mini-dot"
                                      style={{ backgroundColor: getPartyColor(sc.party) }}
                                    />
                                    {sc.no}. {sc.name}
                                  </span>
                                  <span>
                                    {formatNumber(sc.votes)} 票 ({formatPct(sc.pct)})
                                  </span>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Sub-regions List (Click to drill down) */}
            {childList.length > 0 && !activeDistrict && (
              <section className="panel-section">
                <div className="section-head">
                  <h3 className="section-title">
                    {level === 'national'
                      ? '各縣市結果（點擊下鑽）'
                      : level === 'county'
                      ? '各鄉鎮市區結果（點擊下鑽）'
                      : '各村里結果（點擊檢視投開票所）'}
                  </h3>
                  <span className="section-count">{filteredChildren.length} 區</span>
                </div>

                {childList.length > 10 && (
                  <div className="subfilter-wrap">
                    <Search size={13} className="subfilter-icon" />
                    <input
                      type="text"
                      className="subfilter-input"
                      placeholder="快速篩選區域名稱…"
                      value={subFilter}
                      onChange={(e) => setSubFilter(e.target.value)}
                    />
                  </div>
                )}

                <div className="subregion-list">
                  {filteredChildren.map((item) => {
                    const swatchColor = isReferendum
                      ? (item.unit.agreePct ?? 0) >= 50
                        ? '#0E8A84'
                        : '#C84B31'
                      : getPartyColor(item.unit.leadingParty);
                    const barRatio = Math.max(4, Math.round(((item.unit.valid || 0) / maxChildValid) * 100));
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="subregion-row"
                        onClick={item.onClick}
                      >
                        <div className="subregion-main">
                          <div className="subregion-left">
                            <span
                              className="legend-swatch"
                              style={{ backgroundColor: swatchColor }}
                            />
                            <span className="subregion-name">{item.name}</span>
                          </div>
                          <div className="subregion-right tabular-nums">
                            <span className="subregion-leader">
                              {isReferendum
                                ? `同意 ${formatPct(item.unit.agreePct)}`
                                : item.unit.leadingName
                                ? item.unit.leadingName
                                : getPartyShort(item.unit.leadingParty)}
                            </span>
                            <span className="subregion-votes">{formatNumber(item.unit.valid)} 票</span>
                            <ChevronRight size={14} className="subregion-arrow" />
                          </div>
                        </div>
                        <div className="subregion-bar-track">
                          <div
                            className="subregion-bar-fill"
                            style={{ width: `${barRatio}%`, backgroundColor: swatchColor }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Unmatched newly-split villages notice */}
            {level === 'town' && townData && townData.unmatchedVillages.length > 0 && (
              <section className="panel-section">
                <button
                  type="button"
                  className="unmatched-toggle"
                  onClick={() => setShowUnmatched((v) => !v)}
                >
                  <Info size={14} />
                  <span>
                    另有 {townData.unmatchedVillages.length} 個新分設／更名村里（尚無對應舊版圖資多邊形）
                  </span>
                  {showUnmatched ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {showUnmatched && (
                  <div className="subregion-list" style={{ marginTop: 8 }}>
                    {townData.unmatchedVillages.map((uv) => (
                      <button
                        key={uv.id}
                        type="button"
                        className="subregion-row"
                        onClick={() => onSelectVillage(uv.id, uv.name)}
                      >
                        <div className="subregion-main">
                          <div className="subregion-left">
                            <span
                              className="legend-swatch"
                              style={{
                                backgroundColor: isReferendum
                                  ? (uv.agreePct ?? 0) >= 50
                                    ? '#0E8A84'
                                    : '#C84B31'
                                  : getPartyColor(uv.leadingParty),
                              }}
                            />
                            <span className="subregion-name">{uv.name}</span>
                          </div>
                          <div className="subregion-right tabular-nums">
                            <span>{formatNumber(uv.valid)} 票</span>
                            <ChevronRight size={14} />
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
