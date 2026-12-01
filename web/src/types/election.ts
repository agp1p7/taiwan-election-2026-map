export type ViewKey =
  | 'mayor'
  | 'council_general'
  | 'council_plain'
  | 'council_mountain'
  | 'township_mayor'
  | 'rep_general'
  | 'rep_plain'
  | 'village_chief'
  | 'referendum';

export type DrillLevel = 'national' | 'county' | 'town' | 'village';

export type ExtrusionMetric = 'valid' | 'margin';

export interface ViewConfig {
  key: ViewKey;
  label: string;
  group: string;
  sublabel: string;
  has_districts: boolean;
}

export interface MetaData {
  disclaimer: string;
  source: string;
  cec_updated: string;
  built_at: string;
  provenance_note: string;
  geo_attribution: string;
  views: ViewConfig[];
  races: Array<{
    id: number;
    type: string;
    subtype: string | null;
    title: string;
    date: string;
    n_units: number;
    n_candidates: number;
    n_elected: number;
  }>;
  referendum: {
    case_no: number;
    title: string;
    electors: number;
    ballots: number;
    valid: number;
    invalid: number;
    agree: number;
    disagree: number;
    turnout: number;
    agree_pct: number;
    agree_to_electors: number;
    threshold: number;
    passed: boolean;
  };
  counties: Array<{ id: string; name: string }>;
  townsByCounty: Record<string, Array<{ id: string; name: string }>>;
}

export interface CandidateVote {
  id?: number;
  no: number;
  name: string;
  party: string;
  elected: boolean;
  mark?: string;
  incumbent?: boolean;
  votes: number;
  pct: number;
}

export interface StationResult {
  code: string;
  name: string;
  valid: number;
  invalid: number | null;
  ballots: number | null;
  electors: number | null;
  candidates?: CandidateVote[];
  // Referendum fields
  agree?: number;
  disagree?: number;
  agreePct?: number;
  disagreePct?: number;
}

export interface ElectionUnitSummary {
  id: string;
  dbId?: string;
  name: string;
  countyId?: string;
  townId?: string;
  districtId?: number | null;
  districtName?: string | null;
  districtIds?: number[];
  districtNames?: string[];
  electors: number | null;
  ballots: number | null;
  valid: number;
  invalid: number | null;
  turnout: number | null;
  provenance: string;
  sharedStation?: boolean;
  leadingParty?: string | null;
  leadingName?: string | null;
  leadingVotes?: number;
  leadingPct?: number;
  margin: number;
  marginPct: number;
  partyVotes?: Record<string, number>;
  partySeats?: Record<string, number>;
  electedTotal?: number;
  districtCount?: number;
  townshipCount?: number;
  villageCount?: number;
  candidates?: CandidateVote[];
  stations?: StationResult[];
  // Referendum fields
  agree?: number;
  disagree?: number;
  agreePct?: number;
  disagreePct?: number;
  leadingSide?: 'agree' | 'disagree';
}

export interface DistrictData {
  unitId: number;
  code: string;
  distNo: string;
  name: string;
  countyId: string;
  townId: string | null;
  electors: number | null;
  ballots: number | null;
  valid: number;
  invalid: number | null;
  turnout: number | null;
  electedCount: number;
  provenance: string;
  memberIds: string[];
  candidates: CandidateVote[];
  leadingParty: string | null;
  leadingName: string | null;
  leadingVotes: number;
  leadingPct: number;
  margin: number;
  marginPct: number;
  partyVotes: Record<string, number>;
}

export interface NationalData {
  view: ViewKey;
  label: string;
  sublabel: string;
  hasDistricts: boolean;
  summary: {
    title?: string;
    electors: number | null;
    ballots: number | null;
    valid: number;
    invalid?: number;
    turnout: number | null;
    electedTotal?: number;
    partyVotes?: Record<string, number>;
    partySeats?: Record<string, number>;
    agree?: number;
    disagree?: number;
    agreePct?: number;
    disagreePct?: number;
    agreeToElectors?: number;
    threshold?: number;
    passed?: boolean;
  };
  counties: Record<string, ElectionUnitSummary>;
}

export interface CountyData {
  view: ViewKey;
  county: ElectionUnitSummary;
  districts: DistrictData[];
  townships: Record<string, ElectionUnitSummary>;
}

export interface TownData {
  view: ViewKey;
  town: ElectionUnitSummary | null;
  districts: DistrictData[];
  villages: Record<string, ElectionUnitSummary>;
  unmatchedVillages: ElectionUnitSummary[];
}
