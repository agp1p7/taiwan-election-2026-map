#!/usr/bin/env python3
"""Scan all election units (races 1-13 + referendum) on live vote.cec.gov.tw using HTTP keep-alive."""
import json
import re
import sqlite3
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

try:
    import requests
    HAS_REQUESTS = True
except ImportError:
    HAS_REQUESTS = False

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "source" / "election-2026-unofficial.db"

RACE_SCANS = [
    (1, "TC", "county", "直轄市長"),
    (2, "TC", "county", "縣市長"),
    (3, "T1", "district", "直轄市議員(區域)"),
    (4, "T2", "district", "直轄市議員(平原)"),
    (5, "T3", "district", "直轄市議員(山原)"),
    (6, "T1", "district", "縣市議員(區域)"),
    (7, "T2", "district", "縣市議員(平原)"),
    (8, "T3", "district", "縣市議員(山原)"),
    (9, "TD", "township", "原民區長"),
    (10, "TD", "township", "鄉鎮市長"),
    (11, "T6", "district", "原民區代表"),
    (12, "T4", "district", "鄉鎮市代表(區域)"),
    (13, "T5", "district", "鄉鎮市代表(平原)"),
]


def to_cec_code(code: str) -> str:
    p = code.split(",")
    return p[0] + p[1] + p[2] + p[3] + p[4] + "000"


def parse_table(html: str) -> list[tuple[int, str, int, str]]:
    rows = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, re.S):
        tds = [re.sub(r"<[^>]+>", "", td).strip() for td in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        if len(tds) >= 5 and tds[1].isdigit():
            mark = tds[0].strip()
            rows.append((int(tds[1]), tds[2], int(tds[4].replace(",", "")), mark))
    return rows


def main():
    conn = sqlite3.connect(str(DB_PATH))
    cur = conn.cursor()

    tasks = []
    for rid, pref, lvl, label in RACE_SCANS:
        unit_rows = list(cur.execute("SELECT id, code, name FROM units WHERE race_id=? AND level=?", (rid, lvl)))
        for uid, code, name in unit_rows:
            db_rows = [
                (r[0], r[1], r[2], r[3] or "")
                for r in cur.execute(
                    """
                    SELECT c.no, c.name, v.votes, c.mark
                    FROM votes v JOIN candidates c ON c.id=v.candidate_id
                    WHERE v.unit_id=? ORDER BY c.no
                    """,
                    (uid,),
                )
            ]
            tasks.append((rid, label, pref, uid, code, to_cec_code(code), name, db_rows))

    print(f"Scanning {len(tasks)} units (requests={HAS_REQUESTS})...", flush=True)

    session = requests.Session() if HAS_REQUESTS else None
    if session:
        adapter = requests.adapters.HTTPAdapter(pool_connections=20, pool_maxsize=20, max_retries=2)
        session.mount("https://", adapter)

    def fetch(url: str) -> str:
        if session:
            r = session.get(url, timeout=10)
            r.raise_for_status()
            r.encoding = "utf-8"
            return r.text
        return urllib.request.urlopen(url, timeout=10).read().decode("utf-8", errors="ignore")

    def check_one(t):
        rid, label, pref, uid, code, cec_code, name, db_rows = t
        url = f"https://vote.cec.gov.tw/2026-local/zh-TW/{pref}/{cec_code}.html"
        try:
            html = fetch(url)
        except Exception as e:
            return ("ERR", rid, label, uid, code, name, str(e))
        cec_rows = parse_table(html)
        cec_map = {r[0]: (r[1], r[2], r[3]) for r in cec_rows}
        diffs = []
        for no, cname, dv, dmark in db_rows:
            cn, cv, cmark = cec_map.get(no, ("?", -1, ""))
            if cv != dv or cmark != dmark:
                diffs.append({"no": no, "name": cname, "db_votes": dv, "cec_votes": cv, "delta": cv - dv, "db_mark": dmark, "cec_mark": cmark})
        if diffs:
            return ("DIFF", rid, label, uid, code, name, diffs)
        return ("OK", rid, label, uid, code, name, len(cec_rows))

    ok = 0
    errs = []
    diffs_all = []
    done = 0
    with ThreadPoolExecutor(max_workers=16) as ex:
        futs = [ex.submit(check_one, t) for t in tasks]
        for fut in as_completed(futs):
            res = fut.result()
            done += 1
            if res[0] == "OK":
                ok += 1
            elif res[0] == "DIFF":
                diffs_all.append(res)
            else:
                errs.append(res)
            if done % 250 == 0 or done == len(tasks):
                print(f"  Progress: {done}/{len(tasks)} (ok={ok}, diffs={len(diffs_all)}, errs={len(errs)})", flush=True)

    report = {
        "total_scanned": len(tasks),
        "ok": ok,
        "diffs_count": len(diffs_all),
        "errs_count": len(errs),
        "diffs": [
            {"race_id": d[1], "race": d[2], "unit_id": d[3], "code": d[4], "name": d[5], "changes": d[6]}
            for d in sorted(diffs_all, key=lambda x: (x[1], x[4]))
        ],
        "errs": [{"race_id": e[1], "race": e[2], "code": e[4], "name": e[5], "err": e[6]} for e in errs[:20]],
    }
    out_path = ROOT / "data" / "source" / "cec_official" / "scan_report.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved report to {out_path}", flush=True)
    for d in report["diffs"]:
        print("  DIFF:", d["race"], d["name"], d["changes"], flush=True)


if __name__ == "__main__":
    main()
