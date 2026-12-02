#!/usr/bin/env python3
"""Build lazy-load JSON datasets and TopoJSON assets from election-2026-unofficial.db."""
from __future__ import annotations

import json
import shutil
import sqlite3
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "source" / "election-2026-unofficial.db"
TOPO_SRC = ROOT / "data" / "source" / "geo" / "taiwan-topojson" / "topojson"
WEB_PUBLIC = ROOT / "web" / "public"
GEO_OUT = WEB_PUBLIC / "geo"
DATA_OUT = WEB_PUBLIC / "data"

# 9 unified views covering all 14 races + Referendum #22
VIEWS = [
    {"key": "mayor", "label": "縣市長", "group": "mayor", "sublabel": "直轄市＋縣市長", "race_ids": [1, 2], "has_districts": False},
    {"key": "council_general", "label": "縣市議員", "group": "council", "sublabel": "區域", "race_ids": [3, 6], "has_districts": True},
    {"key": "council_plain", "label": "縣市議員", "group": "council", "sublabel": "平地原住民", "race_ids": [4, 7], "has_districts": True},
    {"key": "council_mountain", "label": "縣市議員", "group": "council", "sublabel": "山地原住民", "race_ids": [5, 8], "has_districts": True},
    {"key": "township_mayor", "label": "鄉鎮市長", "group": "township_mayor", "sublabel": "鄉鎮市長＋原民區長", "race_ids": [9, 10], "has_districts": False},
    {"key": "rep_general", "label": "鄉鎮市民代表", "group": "rep", "sublabel": "區域＋原民區代表", "race_ids": [11, 12], "has_districts": True},
    {"key": "rep_plain", "label": "鄉鎮市民代表", "group": "rep", "sublabel": "平地原住民", "race_ids": [13], "has_districts": True},
    {"key": "village_chief", "label": "村里長", "group": "village_chief", "sublabel": "全臺村里長", "race_ids": [14], "has_districts": False},
    {"key": "referendum", "label": "公投第 22 案", "group": "referendum", "sublabel": "全國性公民投票", "race_ids": [], "has_districts": False},
]


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def norm_party(party: str | None) -> str:
    if not party or party.strip() in ("", "無", "無黨籍及未經政黨推薦"):
        return "無黨籍"
    return party.strip()


def load_topo_index() -> tuple[dict[str, str], dict[str, str], dict[str, dict[str, str]], set[str]]:
    """Copy TopoJSON to web/public/geo and return ID indexes for county, town, village."""
    if GEO_OUT.exists():
        shutil.rmtree(GEO_OUT)
    shutil.copytree(TOPO_SRC, GEO_OUT)

    counties_data = json.loads((GEO_OUT / "counties.json").read_text(encoding="utf-8"))
    county_names = {g["properties"]["id"]: g["properties"]["name"] for g in counties_data["objects"]["map"]["geometries"]}

    town_names: dict[str, str] = {}
    for tf in sorted((GEO_OUT / "towns").glob("towns-*.json")):
        td = json.loads(tf.read_text(encoding="utf-8"))
        for g in td["objects"]["map"]["geometries"]:
            town_names[g["properties"]["id"]] = g["properties"]["name"]

    village_by_town_name: dict[str, dict[str, str]] = {}
    village_ids: set[str] = set()
    for vf in sorted((GEO_OUT / "villages").glob("villages-*.json")):
        tid = vf.stem.replace("villages-", "")
        vd = json.loads(vf.read_text(encoding="utf-8"))
        vmap: dict[str, str] = {}
        for g in vd["objects"]["map"]["geometries"]:
            vid = g["properties"]["id"]
            vname = (g["properties"].get("name") or "").strip()
            village_ids.add(vid)
            if vname:
                vmap[vname] = vid
                vmap[vname.replace("臺", "台")] = vid
        village_by_town_name[tid] = vmap

    return county_names, town_names, village_by_town_name, village_ids


def parse_code(code: str) -> tuple[str, str, str, str, str]:
    """Parse '省市2,縣市3,選區2,鄉鎮3,村里4,所號' -> (county_id, dist_no, town_id, village_id, station_no)."""
    parts = code.split(",")
    county_id = parts[0] + parts[1]
    dist_no = parts[2]
    town_id = county_id + parts[3] if parts[3] != "000" else ""
    village_id = town_id + parts[4][1:] if (town_id and parts[4] != "0000") else ""
    station_no = parts[5]
    return county_id, dist_no, town_id, village_id, station_no


def summarize_candidates(cands: list[dict[str, Any]], valid: int | None) -> dict[str, Any]:
    """Compute leading party, pct, margin, and party vote aggregation from candidate vote list."""
    if not cands:
        return {
            "leadingParty": None,
            "leadingName": None,
            "leadingVotes": 0,
            "leadingPct": 0.0,
            "margin": 0,
            "marginPct": 0.0,
            "partyVotes": {},
        }
    sorted_c = sorted(cands, key=lambda x: (-x["votes"], x["no"]))
    top = sorted_c[0]
    second_votes = sorted_c[1]["votes"] if len(sorted_c) > 1 else 0
    total_v = valid if (valid and valid > 0) else sum(c["votes"] for c in sorted_c)
    margin = max(0, top["votes"] - second_votes)
    party_votes: dict[str, int] = defaultdict(int)
    for c in sorted_c:
        party_votes[c["party"]] += c["votes"]
    # For multi-member races (or general summary), leadingParty is top candidate's party
    leading_pct = round((top["votes"] / total_v) * 100, 2) if total_v > 0 else 0.0
    margin_pct = round((margin / total_v) * 100, 2) if total_v > 0 else 0.0
    return {
        "leadingParty": top["party"],
        "leadingName": top["name"],
        "leadingVotes": top["votes"],
        "leadingPct": leading_pct,
        "margin": margin,
        "marginPct": margin_pct,
        "partyVotes": dict(sorted(party_votes.items(), key=lambda kv: -kv[1])),
    }


def build_all() -> None:
    if DATA_OUT.exists():
        shutil.rmtree(DATA_OUT)
    DATA_OUT.mkdir(parents=True, exist_ok=True)

    print("1. Copying TopoJSON & indexing IDs...")
    county_names, town_names, village_by_town_name, topo_village_ids = load_topo_index()

    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    # Load meta & disclaimer
    meta_rows = {r["key"]: r["value"] for r in cur.execute("SELECT key, value FROM meta")}
    races_rows = [dict(r) for r in cur.execute("SELECT id, type, subtype, title, date, n_units, n_candidates, n_elected FROM races ORDER BY id")]
    ref_row = dict(cur.execute("SELECT * FROM referendums LIMIT 1").fetchone())

    # Load places & map village_id -> topo_id
    places_county: dict[str, str] = {}
    places_town: dict[str, tuple[str, str]] = {}  # town_id -> (county_id, short_name)
    places_village: dict[str, tuple[str, str, str, str]] = {}  # db_vid -> (county_id, town_id, short_name, topo_vid)

    for r in cur.execute("SELECT place_id, level, name, county_id, town_id FROM places"):
        pid, lvl, name, cid, tid = r["place_id"], r["level"], r["name"], r["county_id"], r["town_id"]
        if lvl == "county":
            places_county[pid] = name
        elif lvl == "township":
            short = town_names.get(pid) or name.replace(places_county.get(cid, ""), "", 1)
            places_town[pid] = (cid, short)
        elif lvl == "village":
            # Determine topo village id
            topo_vid = pid if pid in topo_village_ids else ""
            if not topo_vid:
                vmap = village_by_town_name.get(tid, {})
                for vname, vid in vmap.items():
                    if name.endswith(vname) or name.replace("臺", "台").endswith(vname.replace("臺", "台")):
                        topo_vid = vid
                        break
            # Clean short village name
            cname = county_names.get(cid, "")
            tname = town_names.get(tid, "")
            short = name
            if cname and short.startswith(cname):
                short = short[len(cname):]
            if tname and short.startswith(tname):
                short = short[len(tname):]
            places_village[pid] = (cid, tid, short or name, topo_vid or pid)

    # Identify shared polling stations (station serving >1 village)
    station_village_counts: dict[tuple[str, int], list[str]] = defaultdict(list)
    for r in cur.execute("SELECT town, station, village FROM station_villages"):
        station_village_counts[(r["town"], r["station"])].append(r["village"])
    shared_villages: set[str] = set()
    for (_t, _st), vlist in station_village_counts.items():
        if len(vlist) > 1:
            for v in vlist:
                shared_villages.add(v)

    # Write meta.json
    counties_list = [{"id": cid, "name": county_names.get(cid, places_county.get(cid, cid))} for cid in sorted(county_names.keys())]
    towns_by_county: dict[str, list[dict[str, str]]] = defaultdict(list)
    for tid in sorted(town_names.keys()):
        cid = tid[:5]
        towns_by_county[cid].append({"id": tid, "name": town_names[tid]})

    write_json(
        DATA_OUT / "meta.json",
        {
            "disclaimer": meta_rows.get("disclaimer", ""),
            "source": meta_rows.get("source", ""),
            "cec_updated": meta_rows.get("cec_updated", ""),
            "built_at": meta_rows.get("built_at", ""),
            "provenance_note": meta_rows.get("provenance", ""),
            "geo_attribution": "行政區界線圖資來源：內政部國土測繪中心（政府資料開放平臺），依政府資料開放授權條款－第1版釋出；經簡化處理。",
            "views": [{k: v for k, v in vw.items() if k != "race_ids"} for vw in VIEWS],
            "races": races_rows,
            "referendum": {
                "case_no": ref_row["case_no"],
                "title": ref_row["title"],
                "electors": ref_row["electors"],
                "ballots": ref_row["ballots"],
                "valid": ref_row["valid"],
                "invalid": ref_row["invalid"],
                "agree": ref_row["agree"],
                "disagree": ref_row["disagree"],
                "turnout": ref_row["turnout"],
                "agree_pct": ref_row["agree_pct"],
                "agree_to_electors": ref_row["agree_to_electors"],
                "threshold": ref_row["threshold"],
                "passed": bool(ref_row["passed"]),
            },
            "counties": counties_list,
            "townsByCounty": towns_by_county,
        },
    )

    # Preload all candidates keyed by id
    print("2. Preloading candidates...")
    cand_by_id: dict[int, dict[str, Any]] = {}
    for r in cur.execute("SELECT id, race_id, code, no, name, party, gender, incumbent, elected, mark, unit_id, votes, pct FROM candidates"):
        cand_by_id[r["id"]] = {
            "id": r["id"],
            "race_id": r["race_id"],
            "code": r["code"],
            "no": r["no"],
            "name": r["name"],
            "party": norm_party(r["party"]),
            "gender": r["gender"],
            "incumbent": bool(r["incumbent"]) if r["incumbent"] is not None else False,
            "elected": bool(r["elected"]),
            "mark": r["mark"] or "",
            "unit_id": r["unit_id"],
            "total_votes": r["votes"] or 0,
            "total_pct": r["pct"] or 0.0,
        }

    # Preload unit_place mapping: unit_id -> place_id
    print("3. Preloading unit_place...")
    unit_to_place: dict[int, str] = {}
    for r in cur.execute("SELECT unit_id, place_id FROM unit_place"):
        unit_to_place[r["unit_id"]] = r["place_id"]

    # Process each candidate election view
    for vw in VIEWS:
        vkey = vw["key"]
        if vkey == "referendum":
            continue
        race_ids = vw["race_ids"]
        print(f"4. Building view: {vkey} (races={race_ids})...")
        placeholders = ",".join("?" * len(race_ids))

        # Load all units for these races
        units_by_id: dict[int, dict[str, Any]] = {}
        units_by_level: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in cur.execute(
            f"SELECT id, race_id, code, level, name, parent_id, valid, invalid, ballots, electors, elected_total, provenance FROM units WHERE race_id IN ({placeholders})",
            race_ids,
        ):
            u = dict(r)
            units_by_id[u["id"]] = u
            units_by_level[u["level"]].append(u)

        # Load all votes for units in these races
        votes_by_unit: dict[int, list[dict[str, Any]]] = defaultdict(list)
        for r in cur.execute(
            f"""
            SELECT v.unit_id, v.candidate_id, v.votes, v.pct
            FROM votes v
            JOIN units u ON u.id = v.unit_id
            WHERE u.race_id IN ({placeholders})
            """,
            race_ids,
        ):
            c = cand_by_id[r["candidate_id"]]
            votes_by_unit[r["unit_id"]].append({
                "id": c["id"],
                "no": c["no"],
                "name": c["name"],
                "party": c["party"],
                "elected": c["elected"],
                "mark": c["mark"],
                "incumbent": c["incumbent"],
                "votes": r["votes"],
                "pct": round(r["pct"], 2) if r["pct"] is not None else 0.0,
            })

        # Sort votes per unit
        for uid in votes_by_unit:
            votes_by_unit[uid].sort(key=lambda x: (-x["votes"], x["no"]))

        # Build county, district, township, village, station data structures
        national_counties: dict[str, Any] = {}
        county_payloads: dict[str, dict[str, Any]] = {}
        town_payloads: dict[str, dict[str, Any]] = {}

        # Helper to map station units to their parent village (or township if orphan)
        stations_by_parent_uid: dict[int, list[dict[str, Any]]] = defaultdict(list)
        for su in units_by_level["station"]:
            pid = su["parent_id"]
            st_cands = votes_by_unit.get(su["id"], [])
            # Trim station candidate payload for compactness
            st_slim = [
                {"no": c["no"], "name": c["name"], "party": c["party"], "votes": c["votes"], "pct": c["pct"], "elected": c["elected"]}
                for c in st_cands
            ]
            stations_by_parent_uid[pid].append({
                "code": su["code"].split(",")[-1],
                "name": su["name"],
                "valid": su["valid"] or sum(c["votes"] for c in st_cands),
                "invalid": su["invalid"],
                "ballots": su["ballots"],
                "electors": su["electors"],
                "candidates": st_slim,
            })

        # Special handling for village_chief (no township units in DB) and rep_* (no township units in DB)
        # First collect districts by county/town
        districts_by_county: dict[str, list[dict[str, Any]]] = defaultdict(list)
        districts_by_town: dict[str, list[dict[str, Any]]] = defaultdict(list)
        district_info_by_uid: dict[int, dict[str, Any]] = {}
        for du in units_by_level["district"]:
            cid, dist_no, tid, _, _ = parse_code(du["code"])
            cands = votes_by_unit.get(du["id"], [])
            valid = du["valid"] or sum(c["votes"] for c in cands)
            summ = summarize_candidates(cands, valid)
            d_obj = {
                "unitId": du["id"],
                "code": du["code"],
                "distNo": dist_no,
                "name": du["name"],
                "countyId": cid,
                "townId": tid or None,
                "electors": du["electors"],
                "ballots": du["ballots"],
                "valid": valid,
                "invalid": du["invalid"],
                "turnout": round((du["ballots"] / du["electors"]) * 100, 2) if (du["ballots"] and du["electors"]) else None,
                "electedCount": sum(1 for c in cands if c["elected"]),
                "provenance": du["provenance"],
                "memberIds": [],
                "candidates": cands,
                **summ,
            }
            district_info_by_uid[du["id"]] = d_obj
            districts_by_county[cid].append(d_obj)
            if tid:
                districts_by_town[tid].append(d_obj)

        # Build township data per county
        towns_by_county_map: dict[str, dict[str, Any]] = defaultdict(dict)
        if units_by_level["township"]:
            # Group township units by place_id (rarely a township spans 2 council districts)
            tu_by_tid: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for tu in units_by_level["township"]:
                tid = unit_to_place.get(tu["id"])
                if not tid:
                    _, _, tid, _, _ = parse_code(tu["code"])
                tu_by_tid[tid].append(tu)

            for tid, tlist in tu_by_tid.items():
                cid = tid[:5]
                # Merge if multiple district slices exist for same township
                merged_cands_map: dict[int, dict[str, Any]] = {}
                total_valid = 0
                total_invalid = 0
                total_ballots = 0
                total_electors = 0
                has_electors = False
                dist_uids: list[int] = []
                provs: set[str] = set()
                for tu in tlist:
                    provs.add(tu["provenance"])
                    if tu["parent_id"] in district_info_by_uid:
                        dist_uids.append(tu["parent_id"])
                        if tid not in district_info_by_uid[tu["parent_id"]]["memberIds"]:
                            district_info_by_uid[tu["parent_id"]]["memberIds"].append(tid)
                    if tu["valid"]:
                        total_valid += tu["valid"]
                    if tu["invalid"]:
                        total_invalid += tu["invalid"]
                    if tu["ballots"]:
                        total_ballots += tu["ballots"]
                    if tu["electors"]:
                        total_electors += tu["electors"]
                        has_electors = True
                    for c in votes_by_unit.get(tu["id"], []):
                        if c["id"] in merged_cands_map:
                            merged_cands_map[c["id"]]["votes"] += c["votes"]
                        else:
                            merged_cands_map[c["id"]] = dict(c)

                cands = sorted(merged_cands_map.values(), key=lambda x: (-x["votes"], x["no"]))
                if total_valid == 0:
                    total_valid = sum(c["votes"] for c in cands)
                for c in cands:
                    c["pct"] = round((c["votes"] / total_valid) * 100, 2) if total_valid > 0 else 0.0
                summ = summarize_candidates(cands, total_valid)
                towns_by_county_map[cid][tid] = {
                    "id": tid,
                    "name": town_names.get(tid, tlist[0]["name"]),
                    "countyId": cid,
                    "districtIds": dist_uids,
                    "districtNames": [district_info_by_uid[d]["name"] for d in dist_uids],
                    "electors": total_electors if has_electors else None,
                    "ballots": total_ballots if total_ballots else None,
                    "valid": total_valid,
                    "invalid": total_invalid if total_invalid else None,
                    "turnout": round((total_ballots / total_electors) * 100, 2) if (has_electors and total_electors and total_ballots) else None,
                    "provenance": "derived" if "derived" in provs else (next(iter(provs)) if provs else "cec_page"),
                    "candidates": cands,
                    **summ,
                }

        # Build village data per township
        villages_by_town: dict[str, dict[str, Any]] = defaultdict(dict)
        unmatched_villages_by_town: dict[str, list[dict[str, Any]]] = defaultdict(list)
        # Also accumulate township & county rollups for village_chief and rep_*
        rollup_town_seats: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        rollup_town_votes: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        rollup_town_totals: dict[str, dict[str, int]] = defaultdict(lambda: {"valid": 0, "ballots": 0, "electors": 0, "villages": 0, "elected": 0})

        for vu in units_by_level["village"]:
            db_vid = unit_to_place.get(vu["id"])
            if not db_vid:
                cid, _, tid, db_vid, _ = parse_code(vu["code"])
                v_short = vu["name"]
                topo_vid = db_vid if db_vid in topo_village_ids else ""
            else:
                cid, tid, v_short, topo_vid = places_village[db_vid]
                if topo_vid not in topo_village_ids:
                    topo_vid = ""

            cands = votes_by_unit.get(vu["id"], [])
            valid = vu["valid"] if vu["valid"] is not None else sum(c["votes"] for c in cands)
            summ = summarize_candidates(cands, valid)
            dist_uid = vu["parent_id"] if vu["parent_id"] in district_info_by_uid else None
            if dist_uid and topo_vid and topo_vid not in district_info_by_uid[dist_uid]["memberIds"]:
                district_info_by_uid[dist_uid]["memberIds"].append(topo_vid)

            sts = stations_by_parent_uid.get(vu["id"], [])
            v_electors = vu["electors"]
            v_ballots = vu["ballots"]
            v_invalid = vu["invalid"]
            if sts:
                if v_electors is None and all(s["electors"] is not None for s in sts):
                    v_electors = sum(s["electors"] for s in sts)
                if v_ballots is None and all(s["ballots"] is not None for s in sts):
                    v_ballots = sum(s["ballots"] for s in sts)
                if v_invalid is None and all(s["invalid"] is not None for s in sts):
                    v_invalid = sum(s["invalid"] for s in sts)

            v_obj = {
                "id": topo_vid or db_vid,
                "dbId": db_vid,
                "name": v_short,
                "townId": tid,
                "countyId": cid,
                "districtId": dist_uid,
                "districtName": district_info_by_uid[dist_uid]["name"] if dist_uid else None,
                "electors": v_electors,
                "ballots": v_ballots,
                "valid": valid,
                "invalid": v_invalid,
                "turnout": round((v_ballots / v_electors) * 100, 2) if (v_ballots and v_electors) else None,
                "provenance": vu["provenance"],
                "sharedStation": (db_vid in shared_villages) if vkey != "village_chief" else False,
                "candidates": cands,
                "stations": sts,
                **summ,
            }

            if topo_vid and topo_vid not in villages_by_town[tid]:
                villages_by_town[tid][topo_vid] = v_obj
            else:
                unmatched_villages_by_town[tid].append(v_obj)

            # Accumulate rollups for views lacking township units (village_chief, rep_general, rep_plain)
            if not units_by_level["township"]:
                rt = rollup_town_totals[tid]
                rt["valid"] += valid or 0
                rt["ballots"] += vu["ballots"] or 0
                rt["electors"] += vu["electors"] or 0
                rt["villages"] += 1
                for c in cands:
                    rollup_town_votes[tid][c["party"]] += c["votes"]
                    if c["elected"]:
                        rollup_town_seats[tid][c["party"]] += 1
                        rt["elected"] += 1

        # If view had no township units (village_chief, rep_*), synthesize township summaries from districts (rep_*) or village rollups (village_chief)
        if not units_by_level["township"]:
            all_tids = set(rollup_town_totals.keys()) | set(districts_by_town.keys())
            for tid in all_tids:
                cid = tid[:5]
                rt = rollup_town_totals[tid]
                if districts_by_town.get(tid):
                    # Use official district totals for rep_general / rep_plain (avoids shared-station double-counting and preserves official electors/ballots/turnout!)
                    d_list = districts_by_town[tid]
                    p_seats_map: dict[str, int] = defaultdict(int)
                    p_votes_map: dict[str, int] = defaultdict(int)
                    d_valid = 0
                    d_ballots = 0
                    d_electors = 0
                    d_elected = 0
                    for d in d_list:
                        d_valid += d["valid"] or 0
                        d_ballots += d["ballots"] or 0
                        d_electors += d["electors"] or 0
                        for c in d["candidates"]:
                            p_votes_map[c["party"]] += c["votes"]
                            if c["elected"]:
                                p_seats_map[c["party"]] += 1
                                d_elected += 1
                    p_votes = dict(sorted(p_votes_map.items(), key=lambda kv: -kv[1]))
                    p_seats = dict(sorted(p_seats_map.items(), key=lambda kv: -kv[1]))
                    total_v = d_valid
                    t_ballots = d_ballots or None
                    t_electors = d_electors or None
                    t_elected = d_elected
                else:
                    p_votes = dict(sorted(rollup_town_votes[tid].items(), key=lambda kv: -kv[1]))
                    p_seats = dict(sorted(rollup_town_seats[tid].items(), key=lambda kv: -kv[1]))
                    total_v = rt["valid"]
                    t_ballots = rt["ballots"] or None
                    t_electors = rt["electors"] or None
                    t_elected = rt["elected"]

                top_party = next(iter(p_seats.keys()), None) or next(iter(p_votes.keys()), None)
                top_v = p_votes.get(top_party, 0) if top_party else 0
                second_v = sorted(p_votes.values(), reverse=True)[1] if len(p_votes) > 1 else 0
                towns_by_county_map[cid][tid] = {
                    "id": tid,
                    "name": town_names.get(tid, tid),
                    "countyId": cid,
                    "districtIds": [d["unitId"] for d in districts_by_town.get(tid, [])],
                    "districtNames": [d["name"] for d in districts_by_town.get(tid, [])],
                    "electors": t_electors,
                    "ballots": t_ballots,
                    "valid": total_v,
                    "invalid": None,
                    "turnout": round((t_ballots / t_electors) * 100, 2) if (t_ballots and t_electors) else None,
                    "provenance": "derived",
                    "leadingParty": top_party,
                    "leadingName": f"{top_party}（{p_seats.get(top_party, 0)} 席）" if top_party else None,
                    "leadingVotes": top_v,
                    "leadingPct": round((top_v / total_v) * 100, 2) if total_v > 0 else 0.0,
                    "margin": max(0, top_v - second_v),
                    "marginPct": round((max(0, top_v - second_v) / total_v) * 100, 2) if total_v > 0 else 0.0,
                    "partyVotes": p_votes,
                    "partySeats": p_seats,
                    "electedTotal": t_elected,
                    "villageCount": rt["villages"],
                    "candidates": [],
                }

        # Build county summaries & national summary
        nat_party_votes: dict[str, int] = defaultdict(int)
        nat_party_seats: dict[str, int] = defaultdict(int)
        nat_valid = 0
        nat_ballots = 0
        nat_electors = 0
        nat_elected = 0

        for cu in units_by_level["county"]:
            cid = unit_to_place.get(cu["id"])
            if not cid:
                cid, _, _, _, _ = parse_code(cu["code"])
            cname = county_names.get(cid, cu["name"])
            c_cands = votes_by_unit.get(cu["id"], [])

            if c_cands:
                # Direct county-level race (mayor)
                valid = cu["valid"] or sum(c["votes"] for c in c_cands)
                summ = summarize_candidates(c_cands, valid)
                p_seats: dict[str, int] = defaultdict(int)
                for c in c_cands:
                    if c["elected"]:
                        p_seats[c["party"]] += 1
                county_summary = {
                    "id": cid,
                    "name": cname,
                    "electors": cu["electors"],
                    "ballots": cu["ballots"],
                    "valid": valid,
                    "invalid": cu["invalid"],
                    "turnout": round((cu["ballots"] / cu["electors"]) * 100, 2) if (cu["ballots"] and cu["electors"]) else None,
                    "provenance": cu["provenance"],
                    "partySeats": dict(p_seats),
                    "electedTotal": sum(p_seats.values()),
                    "candidates": c_cands,
                    **summ,
                }
            else:
                # Aggregated county summary from districts (council) or townships (township_mayor, rep, village_chief)
                p_votes: dict[str, int] = defaultdict(int)
                p_seats: dict[str, int] = defaultdict(int)
                c_valid = 0
                c_ballots = 0
                c_electors = 0
                if vkey.startswith("council_") and districts_by_county.get(cid):
                    for d in districts_by_county[cid]:
                        c_valid += d["valid"] or 0
                        c_ballots += d["ballots"] or 0
                        c_electors += d["electors"] or 0
                        for c in d["candidates"]:
                            p_votes[c["party"]] += c["votes"]
                            if c["elected"]:
                                p_seats[c["party"]] += 1
                else:
                    for t_obj in towns_by_county_map.get(cid, {}).values():
                        c_valid += t_obj["valid"] or 0
                        c_ballots += t_obj["ballots"] or 0
                        c_electors += t_obj["electors"] or 0
                        for p, v in t_obj.get("partyVotes", {}).items():
                            p_votes[p] += v
                        if t_obj.get("partySeats"):
                            for p, s in t_obj["partySeats"].items():
                                p_seats[p] += s
                        else:
                            for c in t_obj.get("candidates", []):
                                if c["elected"]:
                                    p_seats[c["party"]] += 1

                p_votes_sorted = dict(sorted(p_votes.items(), key=lambda kv: -kv[1]))
                p_seats_sorted = dict(sorted(p_seats.items(), key=lambda kv: -kv[1]))
                top_party = next(iter(p_seats_sorted.keys()), None) or next(iter(p_votes_sorted.keys()), None)
                top_v = p_votes_sorted.get(top_party, 0) if top_party else 0
                second_v = sorted(p_votes_sorted.values(), reverse=True)[1] if len(p_votes_sorted) > 1 else 0
                county_summary = {
                    "id": cid,
                    "name": cname,
                    "electors": c_electors or None,
                    "ballots": c_ballots or None,
                    "valid": c_valid,
                    "invalid": None,
                    "turnout": round((c_ballots / c_electors) * 100, 2) if (c_ballots and c_electors) else None,
                    "provenance": "derived",
                    "leadingParty": top_party,
                    "leadingName": f"{top_party}（{p_seats_sorted.get(top_party, 0)} 席）" if top_party else None,
                    "leadingVotes": top_v,
                    "leadingPct": round((top_v / c_valid) * 100, 2) if c_valid > 0 else 0.0,
                    "margin": max(0, top_v - second_v),
                    "marginPct": round((max(0, top_v - second_v) / c_valid) * 100, 2) if c_valid > 0 else 0.0,
                    "partyVotes": p_votes_sorted,
                    "partySeats": p_seats_sorted,
                    "electedTotal": sum(p_seats_sorted.values()),
                    "districtCount": len(districts_by_county.get(cid, [])),
                    "townshipCount": len(towns_by_county_map.get(cid, {})),
                    "candidates": [],
                }

            national_counties[cid] = county_summary
            nat_valid += county_summary["valid"] or 0
            nat_ballots += county_summary["ballots"] or 0
            nat_electors += county_summary["electors"] or 0
            nat_elected += county_summary.get("electedTotal", 0)
            for p, v in county_summary.get("partyVotes", {}).items():
                nat_party_votes[p] += v
            for p, s in county_summary.get("partySeats", {}).items():
                nat_party_seats[p] += s

            # Save county lazy-load JSON
            county_payloads[cid] = {
                "view": vkey,
                "county": county_summary,
                "districts": districts_by_county.get(cid, []),
                "townships": towns_by_county_map.get(cid, {}),
            }

        # Write national/{vkey}.json
        write_json(
            DATA_OUT / "national" / f"{vkey}.json",
            {
                "view": vkey,
                "label": vw["label"],
                "sublabel": vw["sublabel"],
                "hasDistricts": vw["has_districts"],
                "summary": {
                    "electors": nat_electors or None,
                    "ballots": nat_ballots or None,
                    "valid": nat_valid,
                    "turnout": round((nat_ballots / nat_electors) * 100, 2) if (nat_ballots and nat_electors) else None,
                    "electedTotal": nat_elected,
                    "partyVotes": dict(sorted(nat_party_votes.items(), key=lambda kv: -kv[1])),
                    "partySeats": dict(sorted(nat_party_seats.items(), key=lambda kv: -kv[1])),
                },
                "counties": national_counties,
            },
        )

        # Write county/{vkey}/{cid}.json
        for cid, payload in county_payloads.items():
            write_json(DATA_OUT / "county" / vkey / f"{cid}.json", payload)

        # Write town/{vkey}/{tid}.json
        all_town_ids = set(villages_by_town.keys()) | set(unmatched_villages_by_town.keys())
        for tid in all_town_ids:
            cid = tid[:5]
            t_summary = towns_by_county_map.get(cid, {}).get(tid)
            write_json(
                DATA_OUT / "town" / vkey / f"{tid}.json",
                {
                    "view": vkey,
                    "town": t_summary,
                    "districts": districts_by_town.get(tid, []),
                    "villages": villages_by_town.get(tid, {}),
                    "unmatchedVillages": unmatched_villages_by_town.get(tid, []),
                },
            )

    # 5. Build Referendum #22 view
    print("5. Building view: referendum...")
    ref_units_by_level: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in cur.execute("SELECT * FROM ref_units"):
        ref_units_by_level[r["level"]].append(dict(r))

    def fmt_ref(u: dict[str, Any], name: str, uid_str: str) -> dict[str, Any]:
        agree = u["agree"] or 0
        disagree = u["disagree"] or 0
        valid = u["valid"] or (agree + disagree)
        agree_pct = round((agree / valid) * 100, 2) if valid > 0 else 0.0
        disagree_pct = round((disagree / valid) * 100, 2) if valid > 0 else 0.0
        turnout = round((u["ballots"] / u["electors"]) * 100, 2) if (u["ballots"] and u["electors"]) else None
        margin = abs(agree - disagree)
        return {
            "id": uid_str,
            "code": uid_str,
            "name": name,
            "electors": u["electors"],
            "ballots": u["ballots"],
            "valid": valid,
            "invalid": u["invalid"],
            "agree": agree,
            "disagree": disagree,
            "agreePct": agree_pct,
            "disagreePct": disagree_pct,
            "turnout": turnout,
            "leadingSide": "agree" if agree >= disagree else "disagree",
            "margin": margin,
            "marginPct": round((margin / valid) * 100, 2) if valid > 0 else 0.0,
            "provenance": u["provenance"],
        }

    ref_stations_by_parent: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for su in ref_units_by_level["station"]:
        ref_stations_by_parent[su["parent_id"]].append(fmt_ref(su, su["name"], su["code"].split(",")[-1]))

    ref_counties: dict[str, Any] = {}
    for cu in ref_units_by_level["county"]:
        cid, _, _, _, _ = parse_code(cu["code"])
        ref_counties[cid] = fmt_ref(cu, county_names.get(cid, cu["name"]), cid)

    ref_towns_by_county: dict[str, dict[str, Any]] = defaultdict(dict)
    for tu in ref_units_by_level["township"]:
        cid, _, tid, _, _ = parse_code(tu["code"])
        ref_towns_by_county[cid][tid] = fmt_ref(tu, town_names.get(tid, tu["name"]), tid)

    ref_villages_by_town: dict[str, dict[str, Any]] = defaultdict(dict)
    ref_unmatched_by_town: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for vu in ref_units_by_level["village"]:
        cid, _, tid, db_vid, _ = parse_code(vu["code"])
        if db_vid in places_village:
            _, _, v_short, topo_vid = places_village[db_vid]
            if topo_vid not in topo_village_ids:
                topo_vid = ""
        else:
            v_short = vu["name"]
            topo_vid = db_vid if db_vid in topo_village_ids else ""
        sts = ref_stations_by_parent.get(vu["id"], [])
        if sts:
            if vu["electors"] is None and all(s["electors"] is not None for s in sts):
                vu["electors"] = sum(s["electors"] for s in sts)
            if vu["ballots"] is None and all(s["ballots"] is not None for s in sts):
                vu["ballots"] = sum(s["ballots"] for s in sts)
            if vu["invalid"] is None and all(s["invalid"] is not None for s in sts):
                vu["invalid"] = sum(s["invalid"] for s in sts)
        obj = fmt_ref(vu, v_short, topo_vid or db_vid)
        obj["dbId"] = db_vid
        obj["sharedStation"] = db_vid in shared_villages
        obj["stations"] = sts
        if topo_vid and topo_vid not in ref_villages_by_town[tid]:
            ref_villages_by_town[tid][topo_vid] = obj
        else:
            ref_unmatched_by_town[tid].append(obj)

    write_json(
        DATA_OUT / "national" / "referendum.json",
        {
            "view": "referendum",
            "label": "公投第 22 案",
            "sublabel": "全國性公民投票",
            "hasDistricts": False,
            "summary": {
                "title": ref_row["title"],
                "electors": ref_row["electors"],
                "ballots": ref_row["ballots"],
                "valid": ref_row["valid"],
                "invalid": ref_row["invalid"],
                "agree": ref_row["agree"],
                "disagree": ref_row["disagree"],
                "agreePct": ref_row["agree_pct"],
                "disagreePct": round(100 - ref_row["agree_pct"], 2),
                "agreeToElectors": ref_row["agree_to_electors"],
                "threshold": ref_row["threshold"],
                "passed": bool(ref_row["passed"]),
                "turnout": ref_row["turnout"],
            },
            "counties": ref_counties,
        },
    )
    for cid, c_obj in ref_counties.items():
        write_json(
            DATA_OUT / "county" / "referendum" / f"{cid}.json",
            {"view": "referendum", "county": c_obj, "districts": [], "townships": ref_towns_by_county.get(cid, {})},
        )
    for tid in set(ref_villages_by_town.keys()) | set(ref_unmatched_by_town.keys()):
        cid = tid[:5]
        write_json(
            DATA_OUT / "town" / "referendum" / f"{tid}.json",
            {
                "view": "referendum",
                "town": ref_towns_by_county.get(cid, {}).get(tid),
                "districts": [],
                "villages": ref_villages_by_town.get(tid, {}),
                "unmatchedVillages": ref_unmatched_by_town.get(tid, []),
            },
        )

    # Record geo manifest
    manifest_path = ROOT / "data" / "source" / "geo" / "meta" / "manifest.json"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(
        json.dumps(
            {
                "provider": "內政部國土測繪中心",
                "source_datasets": {
                    "county": "https://data.gov.tw/dataset/7442",
                    "town": "https://data.gov.tw/dataset/7441",
                    "village": "https://data.gov.tw/dataset/7438",
                },
                "village_latest": {
                    "filename": "村里界_TWD97經緯度.zip",
                    "shapefile": "VILLAGE_NLSC_1151126.shp + Village_Sanhe.shp",
                    "release_date": "2026-11-26",
                    "sha256": "7bc55401f57c4e942639b97bfcae4dbfa356de43437c71b30454f773d4ae98cb",
                    "simplification": "mapshaper -filter non-empty VILLNAME -simplify 12% keep-shapes quantization=1e5",
                },
                "license": "政府資料開放授權條款－第1版 (data.gov.tw license: 1)",
                "license_url": "https://data.gov.tw/license",
                "attribution": "行政區界線圖資來源：內政部國土測繪中心（政府資料開放平臺），依政府資料開放授權條款－第1版釋出；經簡化處理。",
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    print("Done! Built all lazy-load JSON and TopoJSON assets in web/public/.")


if __name__ == "__main__":
    build_all()
