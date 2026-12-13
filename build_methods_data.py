"""Build the data behind methods.html from the literature review workbook.

Reads Literature review.xlsx
  'Expanded search results'  the articles in scope (those with a research
                             question sub-category), with their category,
                             sub-category, problem types and method types
  'RQ selection'             categories in scope and their guiding questions
  'RQ sub-categories'        guiding sub-questions and matching terms
  'RQ method subgroups'      qualitative profile of the main category and
                             method type pairings
  'Problem terms'            search term -> problem type
  'Method terms'             search term -> specific method -> method type
  'Method selection tree'    the rule inputs (minimum articles, share, lift, z)
                             and the categories that use a problem type check
  'Accuracy data'            how well the tree did on each held-back article
  'Selection accuracy'       only to check the results made here
  'Method associations'      only to check the counts made here

Writes
  data/methods/review.json   the lookups and one compact row per article

The workbook is in manual calculation mode and is read with cached values, so
press F9 and save it in Excel after any change before running this. The counts
are compared with 'Method associations' and the script stops if they differ.
Excel locks the file while it is open: close it first, or run this on a copy.

    python build_methods_data.py "<...>/Literature review.xlsx"
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

import openpyxl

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
    "Control & state estimation": "control",
    "Physics-based & engineering model": "physics",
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

RULES = {
    "Minimum articles behind a recommendation": "minArticles",
    "Minimum share of articles using the method": "minShare",
    "Minimum lift vs comparison group": "minLift",
    "Minimum z for problem-type refinements": "minZ",
    "Minimum share for a distinctive method": "minDistinctive",
    "Minimum test-set top-1 gain for problem-type check": "minGain",
}


def text(value):
    return "" if value is None else str(value).strip()


def rows(sheet, min_row=1):
    return sheet.iter_rows(min_row=min_row, values_only=True)


def split(value):
    return [part.strip() for part in text(value).split(";") if part.strip()]


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def plain(term):
    """A search term as the workbook matches it: hyphens and slashes as spaces."""
    return re.sub(r"[-/\s]+", " ", term.lower()).strip()


def read_rules(book):
    found = {}
    for row in rows(book["Method selection tree"], min_row=4):
        for label, key in RULES.items():
            if text(row[0]).startswith(label):
                found[key] = float(row[1])
    missing = set(RULES.values()) - set(found)
    if missing:
        sys.exit(f"Rule inputs not found on 'Method selection tree': {sorted(missing)}")
    return found


def read_checks(book):
    """The categories where the tree goes on to ask about the problem type."""
    found = {}
    for row in rows(book["Method selection tree"], min_row=12):
        if text(row[0]) in CATEGORY_IDS and text(row[6]) in ("Yes", "No"):
            found[CATEGORY_IDS[text(row[0])]] = text(row[6]) == "Yes"
    if len(found) != len(CATEGORY_IDS):
        sys.exit("'Method selection tree' does not say Yes or No to a problem-type check for every category.")
    return found


def read_categories(book, checks):
    found = []
    for row in rows(book["RQ selection"], min_row=5):
        if text(row[2]) == "Yes":
            name = text(row[0])
            found.append({"id": CATEGORY_IDS[name], "name": name, "question": text(row[1]),
                          "check": checks[CATEGORY_IDS[name]]})
    if len(found) != len(CATEGORY_IDS):
        sys.exit("The categories set to Yes on 'RQ selection' are not the ten this script knows.")
    return found


def read_profiles(book):
    """Focus, techniques and distinctive features by category and method type."""
    found = {}
    for row in rows(book["RQ method subgroups"], min_row=6):
        if text(row[0]) in CATEGORY_IDS and text(row[1]) in METHOD_IDS:
            key = CATEGORY_IDS[text(row[0])] + "|" + METHOD_IDS[text(row[1])]
            found[key] = [text(row[8]), text(row[9]), text(row[11])]
    return found


def read_subcategories(book):
    subs = []
    for row in rows(book["RQ sub-categories"], min_row=5):
        category = text(row[0])
        if category in CATEGORY_IDS:
            # Drop the trailing "[applied only when ...]" note on one row.
            terms = re.sub(r"\[.*?\]", "", text(row[3]))
            subs.append({
                "category": category,
                "name": text(row[1]),
                "question": text(row[2]),
                "terms": [plain(t) for t in terms.split(";") if plain(t) not in ("", "—")],
            })
    return subs


def read_problem_terms(book):
    terms = {}
    for row in rows(book["Problem terms"], min_row=5):
        if text(row[0]) and text(row[1]):
            terms.setdefault(text(row[1]), []).append(plain(text(row[0])))
    return terms


def read_method_terms(book):
    """Search term -> specific method and method type."""
    terms, methods = [], []
    for row in rows(book["Method terms"], min_row=5):
        term, method, mtype = text(row[0]).lower(), text(row[1]), text(row[2])
        if not term or mtype not in METHOD_IDS:
            continue
        entry = (method, METHOD_IDS[mtype])
        if entry not in methods:
            methods.append(entry)
        terms.append((term, methods.index(entry), METHOD_IDS[mtype]))
    return terms, methods


def shared_methods(group_terms, method_terms):
    """Method types whose search terms overlap a grouping's own terms.

    Where the same words assign both the grouping and the method type, the
    association between them is partly built in, and the page says so.
    """
    shared = set()
    for mine in group_terms:
        starts = re.compile(r"\b" + re.escape(mine))
        for term, _, mtype in method_terms:
            other = plain(term)
            if starts.search(other) or re.search(r"\b" + re.escape(other), mine):
                shared.add(mtype)
    return [METHOD_ORDER.index(m) for m in METHOD_ORDER if m in shared]


def match_specific(search, terms, article_types):
    """Specific methods named in an article.

    Terms are substrings, so 'linear programming' also matches inside
    'mixed-integer linear programming'. A term only counts where it occurs
    outside a longer term already matched, so an MILP paper is not also
    listed as plain LP unless it says LP separately.
    """
    spans = []
    for term, method, mtype in terms:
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
        if any(a <= start and end <= b for a, b in accepted):
            continue
        accepted.append((start, end))
        found.add(method)
    return sorted(found)


def short_authors(authors):
    names = [a.strip() for a in authors.split(";") if a.strip()]
    names = [re.sub(r"\s+[A-Z][\w.\-]*\.?$", "", n).strip() or n for n in names]
    if len(names) > 2:
        return names[0] + " et al."
    return " and ".join(names)


def read_accuracy(book, total, rules, checks):
    """Results on the test set: articles the tree's rules were not learnt from.

    Pairs are [category and sub-category alone, the tree as used]. The tree as
    used asks for the problem type only in the categories set to Yes, which
    'Selection accuracy' does not report, so it is worked out here from the
    results for each article. The sheet's own two models are worked out the
    same way and the script stops if they differ.
    """
    data = rows(book["Accuracy data"], min_row=4)
    groups = [text(v) for v in next(data)]
    headers = [text(v) for v in next(data)]

    def start(title):
        found = [i for i, g in enumerate(groups) if g.startswith(title)]
        if not found:
            sys.exit(f"'Accuracy data' has no columns headed '{title}'.")
        return found[0]

    used_at = start("Methods used")
    share_at = start("Share used, RQ category + sub-category")
    adds_at = start("Problem-type refinement adds method")
    results = {name: i for i, name in enumerate(headers) if i >= start("Per-article results")}
    ids = [METHOD_IDS[name] for name in headers[used_at:used_at + len(METHOD_IDS)]]

    names = ("without", "with", "tree")
    totals = {n: Counter() for n in names}
    by_category = {i: Counter() for i in checks}
    used, recalled = Counter(), Counter()
    extras = {i: [0, 0] for i in ids}
    trained = tested = 0
    for row in data:
        if not text(row[0]):
            continue
        if text(row[5]) != "Test":
            trained += 1
            continue
        tested += 1
        category = CATEGORY_IDS[text(row[1])]
        checked = checks[category]
        for name in names:
            model = "B" if name == "with" or (name == "tree" and checked) else "A"
            correct = row[results[f"Correct ({model})"]]
            totals[name]["used"] += row[results["Methods used"]]
            totals[name]["made"] += row[results[f"Recommended ({model})"]]
            totals[name]["correct"] += correct
            totals[name]["any"] += correct > 0
            totals[name]["first"] += row[results[f"Top-1 correct ({model})"]]
        before, after = row[results["Top-1 correct (A)"]], row[results["Top-1 correct (B)"]]
        by_category[category].update({"tested": 1, "before": before, "after": after,
                                      "gained": int(after > before), "lost": int(after < before)})
        for k, i in enumerate(ids):
            uses = row[used_at + k] == 1
            leads = row[share_at + k] >= rules["minShare"]
            added = checked and row[adds_at + k] == 1 and not leads
            used[i] += uses
            recalled[i] += uses and (leads or added)
            if added:
                extras[i][0] += 1
                extras[i][1] += uses

    if trained + tested != total:
        sys.exit("'Accuracy data' covers a different number of articles. Recalculate the workbook (F9) and save.")

    measures = {
        "precision": ("Precision", lambda t: t["correct"] / t["made"]),
        "recall": ("Recall: methods used", lambda t: t["correct"] / t["used"]),
        "anyCorrect": ("Articles with at least one correct", lambda t: t["any"] / tested),
        "first": ("Top-1 accuracy", lambda t: t["first"] / tested),
    }
    sheet = [list(r) for r in rows(book["Selection accuracy"])]
    for label, measure in measures.values():
        line = next((r for r in sheet if text(r[0]).startswith(label)), None)
        if not line or any(abs(line[col] - measure(totals[name])) > 1e-6
                           for col, name in ((7, "without"), (8, "with"))):
            sys.exit(f"'{label}' on 'Selection accuracy' does not match 'Accuracy data'.")

    # McNemar z: is the change in first suggestions more than chance?
    def z(c):
        changed = c["gained"] + c["lost"]
        return round((c["gained"] - c["lost"]) / changed ** 0.5, 2) if changed else 0

    # Section D's last column holds the same z, which decides the checks.
    for line in sheet:
        if text(line[0]) in CATEGORY_IDS:
            if len(line) < 12 or abs(line[11] - z(by_category[CATEGORY_IDS[text(line[0])]])) > 0.006:
                sys.exit(f"The McNemar z for '{line[0]}' on 'Selection accuracy' does not match 'Accuracy data'.")

    out = {"trained": trained, "tested": tested}
    for key, (_, measure) in measures.items():
        out[key] = [round(measure(totals["without"]), 4), round(measure(totals["tree"]), 4)]
    out["extras"] = extras
    out["methodRecall"] = {i: round(recalled[i] / used[i], 4) for i in ids}
    out["categories"] = {i: {
        "tested": c["tested"],
        "first": [round(c["before"] / c["tested"], 4), round(c["after"] / c["tested"], 4)],
        "z": z(c),
    } for i, c in by_category.items()}
    return out


def check_counts(book, articles, subs, problems):
    """Compare the counts made here with the 'Method associations' sheet."""
    sheet = book["Method associations"]
    header, differences, checked = None, [], 0
    groups = {}
    for a in articles:
        sub = subs[a[6]]
        keys = [("All articles in scope", ""), (sub["category"], ""), (sub["category"], sub["name"])]
        keys += [("problem", problems[p]) for p in a[8]]
        for key in keys:
            n, counts = groups.setdefault(key, [0, Counter()])
            groups[key][0] = n + 1
            counts.update(a[7])
    section = ""
    for row in rows(sheet):
        first, second = text(row[0]), text(row[1])
        if first == "Group":
            header = [text(c) for c in row[3:16]]
            continue
        if re.match(r"[A-C]\. ", first):
            section = first[0]
            continue
        if header is None or not isinstance(row[2], (int, float)):
            continue
        key = ("problem", first) if section == "C" else (first, second)
        n, counts = groups.get(key, (0, Counter()))
        here = [n] + [counts[METHOD_ORDER.index(METHOD_IDS[m])] for m in header]
        checked += 1
        if here != [int(v or 0) for v in row[2:16]]:
            differences.append(" / ".join(k for k in key if k))
    if differences or not checked:
        sys.exit("Counts differ from 'Method associations' (press F9 and save the workbook?): "
                 + "; ".join(differences[:10] or ["sheet not read"]))
    print(f"counts agree with all {checked} rows of 'Method associations'")


def main(review_path, out_path):
    book = openpyxl.load_workbook(review_path, read_only=True, data_only=True)
    rules = read_rules(book)
    subs = read_subcategories(book)
    problem_terms = read_problem_terms(book)
    problems = list(problem_terms)
    method_terms, specific = read_method_terms(book)
    sub_index = {(s["category"], s["name"]): i for i, s in enumerate(subs)}

    sheet = iter(rows(book["Expanded search results"]))
    ix = {text(name): i for i, name in enumerate(next(sheet))}
    articles = []
    for row in sheet:
        get = lambda name: text(row[ix[name]])
        if not get("Research question sub-category"):
            continue
        types = [METHOD_IDS[t] for t in split(row[ix["Matched method types"]])]
        search = " | ".join(get(c) for c in ("Title", "Abstract", "Author Keywords", "Index Keywords")).lower()
        year, cited = get("Year"), get("Cited by")
        articles.append([
            get("Title"),
            int(float(year)) if year else 0,
            get("DOI"),
            short_authors(get("Authors")),
            get("Source title"),
            int(float(cited)) if cited else 0,
            sub_index[(get("Research question category"), get("Research question sub-category"))],
            [METHOD_ORDER.index(t) for t in types],
            [problems.index(p) for p in split(row[ix["Matched problem types"]])],
            match_specific(search, method_terms, set(types)),
        ])

    check_counts(book, articles, subs, problems)
    checks = read_checks(book)

    out = {
        "source": Path(review_path).name,
        "rules": rules,
        "methods": [{"id": i, "name": name} for name, i in METHOD_IDS.items()],
        "categories": read_categories(book, checks),
        "profiles": read_profiles(book),
        "accuracy": read_accuracy(book, len(articles), rules, checks),
        "subcategories": [{
            "id": slug(s["name"]),
            "category": CATEGORY_IDS[s["category"]],
            "name": s["name"],
            "question": s["question"],
            "shared": shared_methods(s["terms"], method_terms),
        } for s in subs],
        "problems": [{
            "id": slug(p),
            "name": p,
            "shared": shared_methods(problem_terms[p], method_terms),
        } for p in problems],
        "specific": [[name, METHOD_ORDER.index(mtype)] for name, mtype in specific],
        "fields": ["title", "year", "doi", "authors", "source", "cited",
                   "subcategory", "methods", "problems", "specific"],
        "articles": articles,
    }
    path = Path(out_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(articles)} articles, {len(subs)} sub-categories, {len(problems)} problem types, "
          f"{len(specific)} specific methods")
    print(f"wrote {out_path} ({path.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "data/methods/review.json")
