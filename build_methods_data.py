"""Build the data behind methods.html from the literature review workbooks.

Reads
  rq_method_matrices.xlsx  'Per article' (category, method types, model role
                           and secondary roles for the 7,271 articles) and
                           'Role keywords' (the weighted cues that set roles)
  Literature review.xlsx   'Method terms' (search term -> specific method ->
                           method type) and 'Expanded search results'
                           (authors, source and citation counts by EID)

Writes
  data/methods/review.json  roles, role cues, method types, specific methods,
                            categories, and one compact row per article

Both workbooks are read with cached values, so save them in Excel after any
change before running this.

    python build_methods_data.py "<...>/rq_method_matrices.xlsx" "<...>/Literature review.xlsx"
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

import openpyxl

ROLES = ["Prescriptive", "Strategic", "Evaluative", "Predictive", "Explanatory"]

# Workbook method type name -> the short id the page uses.
METHOD_IDS = {
    "Mathematical optimisation": "opt",
    "Machine learning & AI": "ml",
    "Simulation": "sim",
    "Metaheuristic & heuristic": "meta",
    "Statistical & econometric": "stat",
    "Economic evaluation": "econ",
    "Discrete choice & behavioural": "dc",
    "Game theory & equilibrium": "game",
    "Stochastic process & queueing": "queue",
    "Spatial & network analysis": "spatial",
    "Multi-criteria decision analysis": "mcda",
}
METHOD_ORDER = list(METHOD_IDS.values())

CATEGORY_IDS = {
    "Renewables, microgrids & integrated energy systems": "renewables",
    "Charging / swap infrastructure planning & siting": "siting",
    "Fleet, routing & transport operations": "fleet",
    "Adoption, user behaviour & policy": "adoption",
    "Grid impact & distribution network": "grid",
    "Charging / swap scheduling & station operations": "scheduling",
    "Charging / swap demand & load forecasting": "demand",
    "Pricing, markets, business models & supply chains": "pricing",
    "Environmental, life-cycle & techno-economic assessment": "environmental",
    "Resilience & reliability": "resilience",
}
CATEGORY_ORDER = list(CATEGORY_IDS.values())


def text(value):
    return "" if value is None or str(value) == "None" else str(value).strip()


def rows(sheet, min_row=1):
    return sheet.iter_rows(min_row=min_row, values_only=True)


def read_role_cues(book):
    sheet = book["Role keywords"]
    cues, definitions, in_cues = [], {}, False
    for row in rows(sheet):
        first = text(row[0])
        if first == "Role" and text(row[1]) == "Cue":
            in_cues = True
            continue
        if not in_cues and first in ROLES and text(row[1]):
            definitions[first] = text(row[1])
        elif in_cues and first in ROLES and text(row[1]):
            cues.append([ROLES.index(first), text(row[1]).lower(), int(row[2]), int(row[3] or 0)])
    settings = {}
    for row in rows(sheet):
        if text(row[0]).startswith("Minimum secondary score as share"):
            settings["secondaryShare"] = float(row[1])
        elif text(row[0]).startswith("Minimum secondary score"):
            settings["secondaryMin"] = float(row[1])
    return cues, definitions, settings


def read_method_terms(book):
    """Search term -> specific method, keeping only the 11 selected types."""
    terms, methods = [], []
    for row in rows(book["Method terms"], min_row=4):
        term, method, mtype = text(row[0]).lower(), text(row[1]), text(row[2])
        if not term or mtype not in METHOD_IDS:
            continue
        if method not in methods:
            methods.append(method)
        terms.append((term, methods.index(method), METHOD_IDS[mtype], text(row[3])))
    return terms, methods


def match_specific(search, terms, article_types):
    """Specific methods named in an article.

    Terms are substrings, so 'linear programming' also matches inside
    'mixed-integer linear programming'. A term only counts where it occurs
    outside a longer term already matched, so an MILP paper is not also
    listed as plain LP unless it says LP separately.
    """
    spans = []
    for term, method, mtype, _ in terms:
        if mtype not in article_types:
            continue
        start = search.find(term)
        while start >= 0:
            # Run on to the end of the word, so the stem 'mixed-integer
            # linear program' covers all of 'linear programming'.
            end = start + len(term)
            while end < len(search) and search[end].isalnum():
                end += 1
            spans.append((start, end, method))
            start = search.find(term, start + 1)
    spans.sort(key=lambda s: (-(s[1] - s[0]), s[0]))
    accepted, found = [], set()
    for start, end, method in spans:
        if any(a <= start and end <= b for a, b, _ in accepted):
            continue
        accepted.append((start, end, method))
        found.add(method)
    return sorted(found)


def short_authors(authors):
    names = [a.strip() for a in authors.split(";") if a.strip()]
    if not names:
        return ""
    surname = re.sub(r"\s+[A-Z][\w.\-]*\.?$", "", names[0]).strip() or names[0]
    if len(names) == 1:
        return surname
    if len(names) == 2:
        second = re.sub(r"\s+[A-Z][\w.\-]*\.?$", "", names[1]).strip() or names[1]
        return surname + " and " + second
    return surname + " et al."


def read_bibliographic(book, wanted):
    sheet = book["Expanded search results"]
    header = [text(h) for h in next(rows(sheet))]
    col = {name: header.index(name) for name in ("Authors", "Source title", "Cited by", "EID")}
    found = {}
    for row in rows(sheet, min_row=2):
        eid = text(row[col["EID"]])
        if eid in wanted:
            cited = text(row[col["Cited by"]])
            found[eid] = (
                short_authors(text(row[col["Authors"]])),
                text(row[col["Source title"]]),
                int(float(cited)) if cited else 0,
            )
    return found


def main(matrices_path, review_path, out_path):
    matrices = openpyxl.load_workbook(matrices_path, read_only=True, data_only=True)
    review = openpyxl.load_workbook(review_path, read_only=True, data_only=True)

    cues, definitions, settings = read_role_cues(matrices)
    terms, specific = read_method_terms(review)

    sheet = matrices["Per article"]
    header = [text(h) for h in next(rows(sheet))]
    ix = {name: header.index(name) for name in header}
    raw = []
    for row in rows(sheet, min_row=2):
        if not text(row[ix["EID"]]):
            continue
        raw.append(row)

    biblio = read_bibliographic(review, {text(r[ix["EID"]]) for r in raw})

    articles, unknown = [], Counter()
    specific_type = {}
    for term, method, mtype, _ in terms:
        specific_type.setdefault(method, mtype)

    for row in raw:
        eid = text(row[ix["EID"]])
        category = text(row[ix["Research question category"]])
        if category not in CATEGORY_IDS:
            unknown["category: " + category] += 1
            continue
        types = [t.strip() for t in text(row[ix["Method types"]]).split(";") if t.strip()]
        type_ids = [METHOD_IDS[t] for t in types if t in METHOD_IDS]
        for t in types:
            if t not in METHOD_IDS:
                unknown["method: " + t] += 1

        role = text(row[ix["Model role"]])
        others = [r.strip() for r in re.split(r"[;,+]", text(row[ix["Secondary / tied roles"]])) if r.strip() in ROLES]
        # -1 = Mixed (tied: the tied roles are in `others`), -2 = Unclassified.
        role_ix = ROLES.index(role) if role in ROLES else (-1 if role == "Mixed" else -2)

        search = " | ".join(
            text(row[ix[c]]) for c in ("Title", "Abstract", "Author Keywords", "Index Keywords")
        ).lower()
        authors, source, cited = biblio.get(eid, ("", "", 0))
        year = text(row[ix["Year"]])

        articles.append([
            text(row[ix["Title"]]),
            int(float(year)) if year else 0,
            text(row[ix["DOI"]]),
            authors,
            source,
            cited,
            CATEGORY_ORDER.index(CATEGORY_IDS[category]),
            [METHOD_ORDER.index(t) for t in type_ids],
            role_ix,
            [ROLES.index(r) for r in others],
            match_specific(search, terms, set(type_ids)),
        ])

    if unknown:
        print("Unrecognised values (rows skipped or types dropped):", dict(unknown))

    out = {
        "source": {
            "matrices": Path(matrices_path).name,
            "review": Path(review_path).name,
        },
        "roles": [{"name": r, "definition": definitions.get(r, "")} for r in ROLES],
        "roleSettings": settings,
        "cues": cues,
        "methods": METHOD_ORDER,
        "categories": CATEGORY_ORDER,
        "specific": [[name, METHOD_ORDER.index(specific_type[i])] for i, name in enumerate(specific)],
        "fields": ["title", "year", "doi", "authors", "source", "cited",
                   "category", "methods", "role", "otherRoles", "specific"],
        "articles": articles,
    }
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    roles = Counter(a[8] for a in articles)
    print(f"{len(articles)} articles, {len(cues)} role cues, {len(specific)} specific methods")
    print("roles:", {(ROLES[k] if k >= 0 else ("Mixed", "Unclassified")[-k - 1]): v for k, v in sorted(roles.items())})
    print("with no specific method:", sum(1 for a in articles if not a[10]))
    print("missing bibliographic data:", sum(1 for a in articles if not a[3]))
    print(f"wrote {out_path} ({Path(out_path).stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "data/methods/review.json")
