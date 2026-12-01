import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FeatureCollection } from 'geojson';
import { Box, Info, Moon, Search, Sun, X } from 'lucide-react';
import type {
  CountyData,
  DistrictData,
  DrillLevel,
  ElectionUnitSummary,
  ExtrusionMetric,
  MetaData,
  NationalData,
  TownData,
  ViewKey,
} from './types/election';
import {
  loadCountiesGeo,
  loadCounty,
  loadMeta,
  loadNational,
  loadTown,
  loadTownsGeo,
  loadVillagesGeo,
} from './utils/dataLoader';
import { ElectionMap } from './components/ElectionMap';
import { DetailPanel } from './components/DetailPanel';

interface CategoryGroup {
  id: string;
  label: string;
  defaultView: ViewKey;
  subtypes?: Array<{ key: ViewKey; label: string }>;
}

const CATEGORY_GROUPS: CategoryGroup[] = [
  { id: 'mayor', label: '縣市長', defaultView: 'mayor' },
  {
    id: 'council',
    label: '縣市議員',
    defaultView: 'council_general',
    subtypes: [
      { key: 'council_general', label: '區域' },
      { key: 'council_plain', label: '平地原住民' },
      { key: 'council_mountain', label: '山地原住民' },
    ],
  },
  { id: 'township_mayor', label: '鄉鎮市長', defaultView: 'township_mayor' },
  {
    id: 'rep',
    label: '鄉鎮市民代表',
    defaultView: 'rep_general',
    subtypes: [
      { key: 'rep_general', label: '區域／原民區' },
      { key: 'rep_plain', label: '平地原住民' },
    ],
  },
  { id: 'village_chief', label: '村里長', defaultView: 'village_chief' },
  { id: 'referendum', label: '公投第 22 案', defaultView: 'referendum' },
];

export default function App() {
  const [meta, setMeta] = useState<MetaData | null>(null);
  const [viewKey, setViewKey] = useState<ViewKey>('mayor');
  const [level, setLevel] = useState<DrillLevel>('national');
  const [darkMode, setDarkMode] = useState(false);
  const [is3D, setIs3D] = useState(false);
  const [extrusionMetric, setExtrusionMetric] = useState<ExtrusionMetric>('valid');
  const [showDisclaimer, setShowDisclaimer] = useState(false);

  // Geographic selections
  const [selectedCounty, setSelectedCounty] = useState<{ id: string; name: string } | null>(null);
  const [selectedTown, setSelectedTown] = useState<{ id: string; name: string } | null>(null);
  const [selectedVillage, setSelectedVillage] = useState<{ id: string; name: string } | null>(null);
  const [activeDistrict, setActiveDistrict] = useState<DistrictData | null>(null);
  const [hoveredDistrictMembers, setHoveredDistrictMembers] = useState<string[]>([]);

  // Loaded GeoJSON & election payloads
  const [countiesGeo, setCountiesGeo] = useState<FeatureCollection | null>(null);
  const [activeGeo, setActiveGeo] = useState<FeatureCollection | null>(null);
  const [nationalData, setNationalData] = useState<NationalData | null>(null);
  const [countyData, setCountyData] = useState<CountyData | null>(null);
  const [townData, setTownData] = useState<TownData | null>(null);
  const [loading, setLoading] = useState(true);

  // Search box
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  // Sync theme attribute on root html
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  // Initial load: meta + Taiwan counties GeoJSON
  useEffect(() => {
    Promise.all([loadMeta(), loadCountiesGeo()]).then(([m, cGeo]) => {
      setMeta(m);
      setCountiesGeo(cGeo);
      setActiveGeo(cGeo);
    });
  }, []);

  // Reload current county/town data only when user switches election tab (viewKey)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setActiveDistrict(null);
    setHoveredDistrictMembers([]);

    const tasks: Promise<void>[] = [
      loadNational(viewKey).then((data) => {
        if (!cancelled) setNationalData(data);
      }),
    ];
    if (selectedCounty) {
      tasks.push(
        loadCounty(viewKey, selectedCounty.id).then((cData) => {
          if (!cancelled) setCountyData(cData);
        })
      );
    }
    if (selectedTown) {
      tasks.push(
        loadTown(viewKey, selectedTown.id).then((tData) => {
          if (!cancelled) setTownData(tData);
        })
      );
    }
    Promise.all(tasks).finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [viewKey]);

  // Atomic drill-down handlers: fetch (instant when hover-prefetched) THEN commit level+geo+data in 1 single React batch!
  const handleResetToNational = useCallback(() => {
    setLevel('national');
    setSelectedCounty(null);
    setSelectedTown(null);
    setSelectedVillage(null);
    setCountyData(null);
    setTownData(null);
    setActiveDistrict(null);
    setHoveredDistrictMembers([]);
    if (countiesGeo) setActiveGeo(countiesGeo);
  }, [countiesGeo]);

  const handleSelectCounty = useCallback(
    async (id: string, name: string) => {
      const [cData, tGeo] = await Promise.all([loadCounty(viewKey, id), loadTownsGeo(id)]);
      setCountyData(cData);
      setTownData(null);
      setActiveGeo(tGeo);
      setSelectedCounty({ id, name });
      setSelectedTown(null);
      setSelectedVillage(null);
      setActiveDistrict(null);
      setHoveredDistrictMembers([]);
      setLevel('county');
    },
    [viewKey]
  );

  const handleBackToCounty = useCallback(async () => {
    if (!selectedCounty) return;
    const [cData, tGeo] = await Promise.all([
      countyData?.county?.id === selectedCounty.id
        ? Promise.resolve(countyData)
        : loadCounty(viewKey, selectedCounty.id),
      loadTownsGeo(selectedCounty.id),
    ]);
    setCountyData(cData);
    setTownData(null);
    setActiveGeo(tGeo);
    setSelectedTown(null);
    setSelectedVillage(null);
    setActiveDistrict(null);
    setHoveredDistrictMembers([]);
    setLevel('county');
  }, [selectedCounty, countyData, viewKey]);

  const handleSelectTown = useCallback(
    async (id: string, name: string) => {
      const [tData, vGeo] = await Promise.all([loadTown(viewKey, id), loadVillagesGeo(id)]);
      setTownData(tData);
      setActiveGeo(vGeo);
      setSelectedTown({ id, name });
      setSelectedVillage(null);
      setActiveDistrict(null);
      setHoveredDistrictMembers([]);
      setLevel('town');
    },
    [viewKey]
  );

  const handleBackToTown = useCallback(() => {
    if (!selectedTown) return;
    setSelectedVillage(null);
    setActiveDistrict(null);
    setLevel('town');
  }, [selectedTown]);

  const handleSelectVillage = useCallback((id: string, name: string) => {
    setSelectedVillage({ id, name });
    setLevel('village');
  }, []);

  const handleStepBack = useCallback(() => {
    if (level === 'village') {
      handleBackToTown();
    } else if (level === 'town') {
      void handleBackToCounty();
    } else if (level === 'county') {
      handleResetToNational();
    }
  }, [level, handleBackToTown, handleBackToCounty, handleResetToNational]);

  // Current map feature -> unit summary dictionary
  const activeUnitMap = useMemo<Record<string, ElectionUnitSummary>>(() => {
    if (level === 'national') {
      return nationalData?.counties ?? {};
    }
    if (level === 'county') {
      return countyData?.townships ?? {};
    }
    return townData?.villages ?? {};
  }, [level, nationalData, countyData, townData]);

  // Highlighted polygon IDs (from hovered or active district)
  const highlightedMemberIds = useMemo(() => {
    if (hoveredDistrictMembers.length > 0) return hoveredDistrictMembers;
    if (activeDistrict) return activeDistrict.memberIds;
    return [];
  }, [hoveredDistrictMembers, activeDistrict]);

  // Active category group
  const activeGroup = useMemo(
    () =>
      CATEGORY_GROUPS.find(
        (g) => g.defaultView === viewKey || g.subtypes?.some((s) => s.key === viewKey)
      ) ?? CATEGORY_GROUPS[0],
    [viewKey]
  );

  // Instant search results across 22 counties + 368 townships
  const searchResults = useMemo(() => {
    const q = searchQuery.trim();
    if (!q || !meta) return [];
    const norm = q.replace(/台/g, '臺');
    const results: Array<{
      type: 'county' | 'town';
      id: string;
      name: string;
      countyId: string;
      countyName: string;
    }> = [];

    for (const c of meta.counties) {
      if (c.name.includes(q) || c.name.includes(norm)) {
        results.push({ type: 'county', id: c.id, name: c.name, countyId: c.id, countyName: c.name });
      }
      const towns = meta.townsByCounty[c.id] || [];
      for (const t of towns) {
        const full = `${c.name}${t.name}`;
        if (full.includes(q) || full.includes(norm) || t.name.includes(q) || t.name.includes(norm)) {
          results.push({ type: 'town', id: t.id, name: t.name, countyId: c.id, countyName: c.name });
        }
      }
    }
    return results.slice(0, 10);
  }, [searchQuery, meta]);

  const handleSearchSelect = async (item: (typeof searchResults)[number]) => {
    setSearchQuery('');
    setSearchOpen(false);
    if (item.type === 'county') {
      void handleSelectCounty(item.id, item.name);
    } else {
      const [cData, tData, vGeo] = await Promise.all([
        loadCounty(viewKey, item.countyId),
        loadTown(viewKey, item.id),
        loadVillagesGeo(item.id),
      ]);
      setCountyData(cData);
      setTownData(tData);
      setActiveGeo(vGeo);
      setSelectedCounty({ id: item.countyId, name: item.countyName });
      setSelectedTown({ id: item.id, name: item.name });
      setSelectedVillage(null);
      setActiveDistrict(null);
      setLevel('town');
    }
  };

  return (
    <div className="app-shell">
      {/* Editorial Top Header */}
      <header className="top-header">
        <div className="header-brand">
          <div className="brand-title-row">
            <h1 className="brand-title">2026 臺灣選舉互動地圖</h1>
            <button
              type="button"
              className="unofficial-pill"
              onClick={() => setShowDisclaimer((v) => !v)}
              title="檢視非官方資料說明"
            >
              <Info size={12} />
              非官方資料
            </button>
          </div>
          {showDisclaimer && meta && (
            <div className="disclaimer-popover">
              <div className="disclaimer-head">
                <strong>非官方資料聲明</strong>
                <button type="button" onClick={() => setShowDisclaimer(false)} aria-label="關閉">
                  <X size={14} />
                </button>
              </div>
              <p>{meta.disclaimer}</p>
              <p className="disclaimer-meta">
                {meta.cec_updated} ・ 資料庫建置時間：{meta.built_at}
              </p>
            </div>
          )}
        </div>

        {/* Election Category Tabs */}
        <nav className="category-nav" aria-label="選舉項目切換">
          {CATEGORY_GROUPS.map((g) => {
            const isActive = activeGroup.id === g.id;
            return (
              <button
                key={g.id}
                type="button"
                className={`cat-tab ${isActive ? 'is-active' : ''}`}
                onClick={() => {
                  if (!isActive) setViewKey(g.defaultView);
                }}
              >
                {g.label}
              </button>
            );
          })}
        </nav>

        {/* Right Utility Controls */}
        <div className="header-controls">
          <div className="search-wrap">
            <Search size={14} className="search-icon" />
            <input
              type="text"
              className="search-input"
              placeholder="搜尋縣市或鄉鎮…"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
            />
            {searchOpen && searchResults.length > 0 && (
              <div className="search-dropdown">
                {searchResults.map((item) => (
                  <button
                    key={`${item.type}-${item.id}`}
                    type="button"
                    className="search-item"
                    onMouseDown={() => handleSearchSelect(item)}
                  >
                    <span>
                      {item.type === 'town' ? `${item.countyName} ${item.name}` : item.name}
                    </span>
                    <span className="search-tag">{item.type === 'county' ? '縣市' : '鄉鎮市區'}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className={`control-btn ${is3D ? 'is-active' : ''}`}
            onClick={() => setIs3D((v) => !v)}
            title="切換 2D 平面 / 2.5D 立體柱狀視角"
          >
            <Box size={15} />
            <span>{is3D ? '3D 立體' : '2D 平面'}</span>
          </button>

          <button
            type="button"
            className="control-btn icon-only"
            onClick={() => setDarkMode((v) => !v)}
            title={darkMode ? '切換淺色新聞專題模式' : '切換深色模式'}
            aria-label="切換深淺色主題"
          >
            {darkMode ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </header>

      {/* Subtype Bar (when on Council or Township Rep) */}
      {activeGroup.subtypes && (
        <div className="subtype-bar">
          <span className="subtype-label">{activeGroup.label}類別：</span>
          <div className="subtype-pills">
            {activeGroup.subtypes.map((s) => (
              <button
                key={s.key}
                type="button"
                className={`subtype-pill ${viewKey === s.key ? 'is-active' : ''}`}
                onClick={() => setViewKey(s.key)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <main className="workspace">
        <ElectionMap
          level={level}
          viewKey={viewKey}
          darkMode={darkMode}
          is3D={is3D}
          extrusionMetric={extrusionMetric}
          onExtrusionMetricChange={setExtrusionMetric}
          contextGeo={countiesGeo}
          activeGeo={activeGeo}
          unitMap={activeUnitMap}
          selectedCounty={selectedCounty}
          selectedTown={selectedTown}
          selectedVillage={selectedVillage}
          highlightedMemberIds={highlightedMemberIds}
          onSelectCounty={handleSelectCounty}
          onSelectTown={handleSelectTown}
          onSelectVillage={handleSelectVillage}
          onResetToNational={handleResetToNational}
          onBackToCounty={handleBackToCounty}
          onBackToTown={handleBackToTown}
          onStepBack={handleStepBack}
        />

        <DetailPanel
          level={level}
          viewKey={viewKey}
          loading={loading}
          nationalData={nationalData}
          countyData={countyData}
          townData={townData}
          selectedCounty={selectedCounty}
          selectedTown={selectedTown}
          selectedVillageId={selectedVillage?.id ?? null}
          activeDistrictId={activeDistrict?.unitId ?? null}
          onHoverDistrict={setHoveredDistrictMembers}
          onSelectDistrict={setActiveDistrict}
          onSelectCounty={handleSelectCounty}
          onSelectTown={handleSelectTown}
          onSelectVillage={handleSelectVillage}
        />
      </main>

      {/* Required Attribution Footer */}
      <footer className="site-footer">
        <p>
          行政區界線圖資來源：內政部國土測繪中心（政府資料開放平臺），依政府資料開放授權條款－第1版釋出；經簡化處理。
        </p>
        <p className="footer-sep">
          選舉資料擷取自中央選舉委員會公開網頁（非官方整理），一切以中選會正式公告為準。
        </p>
      </footer>
    </div>
  );
}
