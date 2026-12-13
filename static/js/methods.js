/* Method selection page: the logic tree on the 'Method selection tree' sheet of
 * the literature review workbook, applied to its 7,271 articles in scope.
 *
 *   1. Research question category      - compared with all articles in scope
 *   2. Research question sub-category  - compared with its category
 *   3. Problem type                    - an optional check, asked only in the
 *                                        categories where it significantly
 *                                        improved the first suggestion when
 *                                        the tree was tested
 *   Result                             - the method types those choices point to,
 *                                        the evidence, and the articles behind it
 *
 * Every step lists its options strongest association first. Everything said
 * about the literature comes from data/methods/review.json, which
 * build_methods_data.py makes from the workbook, including the rule inputs.
 * Shares, lifts and z scores are worked out here from the articles, so they
 * can also be given for combinations the workbook does not tabulate.
 *
 * The answers live in the URL hash (#category/sub-category[/problem]), so a
 * result can be bookmarked or shared and the back button steps back.
 */
(function () {
  "use strict";

  var E = window.EVTRACS;
  var esc = E.escapeHtml;
  var DATA_URL = "data/methods/review.json";

  var PAGE_SIZE = 10;
  var SHORTLIST = 8;

  // z at which a single link survives a Bonferroni-style correction across
  // the ~1,050 cells of 'Method associations', as noted on that sheet.
  var STRONG_Z = 3.9;

  // Path segments that stand for "no narrower choice".
  var NO_CATEGORY = "other";
  var ALL_SUBS = "all";
  var ANY_PROBLEM = "any";

  // --- The review's articles -----------------------------------------------

  var D = null;

  function unpack(payload) {
    var methodIds = payload.methods.map(function (m) { return m.id; });
    var data = {
      rules: payload.rules,
      methodIds: methodIds,
      methodName: {},
      categories: payload.categories,
      subs: payload.subcategories,
      problems: payload.problems,
      profiles: payload.profiles,
      accuracy: payload.accuracy,
      specific: payload.specific.map(function (s) {
        return { name: s[0], method: methodIds[s[1]] };
      })
    };
    payload.methods.forEach(function (m) { data.methodName[m.id] = m.name; });

    data.subs.concat(data.problems).forEach(function (group) {
      group.shared = group.shared.map(function (i) { return methodIds[i]; });
    });

    data.articles = payload.articles.map(function (row) {
      return {
        title: row[0],
        year: row[1],
        doi: row[2],
        authors: row[3],
        source: row[4],
        cited: row[5],
        sub: data.subs[row[6]],
        methods: row[7].map(function (i) { return methodIds[i]; }),
        problems: row[8].map(function (i) { return data.problems[i].id; }),
        specific: row[9]
      };
    });

    data.categories.forEach(function (c) {
      c.articles = data.articles.filter(function (a) { return a.sub.category === c.id; });
    });
    data.subs.forEach(function (s) {
      s.articles = data.articles.filter(function (a) { return a.sub === s; });
    });
    return data;
  }

  function find(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        return list[i];
      }
    }
    return null;
  }

  function subsOf(cat) {
    return D.subs.filter(function (s) { return s.category === cat.id; });
  }

  function withProblem(articles, problem) {
    return articles.filter(function (a) { return a.problems.indexOf(problem.id) >= 0; });
  }

  /* 'Other / general' holds the articles no sub-category term matched. It is a
     remainder rather than a question someone could be asking. */
  function isRemainder(sub) {
    return sub.id === "other-general";
  }

  // --- Associations --------------------------------------------------------

  function countMethods(articles) {
    var counts = {};
    D.methodIds.forEach(function (m) { counts[m] = 0; });
    articles.forEach(function (a) {
      a.methods.forEach(function (m) { counts[m] += 1; });
    });
    return counts;
  }

  /* How each method type's use in a group compares with the parent group it
     is part of: share, lift (share / parent share) and z, the adjusted
     standardised residual the workbook uses. Highest share first. */
  function associations(group, parent) {
    var here = countMethods(group);
    var there = countMethods(parent);
    var n = group.length;
    var N = parent.length;
    return D.methodIds.map(function (m) {
      var p = N ? there[m] / N : 0;
      var share = n ? here[m] / n : 0;
      var spread = Math.sqrt(n * p * (1 - p) * (1 - n / N));
      return {
        id: m,
        n: n,
        count: here[m],
        share: share,
        parentShare: p,
        lift: p ? share / p : 0,
        z: spread > 0 ? (here[m] - n * p) / spread : 0
      };
    }).sort(function (x, y) { return y.share - x.share; });
  }

  /* Column D of the tree: method types in common use at this branch. */
  function isLeading(a) {
    return a.n >= D.rules.minArticles && a.share >= D.rules.minShare;
  }

  /* Column E: clearly more common here than in the parent. */
  function isDistinctive(a) {
    return a.n >= D.rules.minArticles && a.share >= D.rules.minDistinctive &&
      a.lift >= D.rules.minLift && a.z >= D.rules.minZ;
  }

  function byZ(x, y) {
    return y.z - x.z;
  }

  /* Column F: the method types a problem type points to within a category.
     The combination must also say more than the problem type does alone. */
  function refinements(parent, problem) {
    var overall = {};
    associations(withProblem(D.articles, problem), D.articles).forEach(function (a) {
      overall[a.id] = a.share;
    });
    return associations(withProblem(parent, problem), parent).filter(function (a) {
      return isLeading(a) && isDistinctive(a) &&
        a.share > overall[a.id];
    }).sort(byZ);
  }

  // --- State ---------------------------------------------------------------
  //
  // The path is [category, sub-category], with a problem type after it in the
  // categories that check it, or just [other] when no category fits. Walking it validates it, so a stale or hand-edited hash
  // simply stops at the last step that made sense.

  var revealResult = false;

  // The explorer's filters. They reset whenever the result changes.
  var explore = null;
  var exploreKey = "";

  function readPath() {
    var raw = window.location.hash.replace(/^#/, "");
    try {
      return raw ? raw.split("/").map(decodeURIComponent) : [];
    } catch (error) {
      return [];
    }
  }

  function writePath(path) {
    var hash = path.map(encodeURIComponent).join("/");
    if (hash) {
      window.location.hash = hash;
    } else {
      // Clear the hash without leaving a stray "#" or jumping the page.
      window.history.pushState(null, "", window.location.pathname + window.location.search);
      render();
    }
  }

  function walk(path) {
    var state = { steps: [], current: "category", cat: null, sub: null, problem: null };
    var rest = path.slice(1);

    if (path[0] === NO_CATEGORY) {
      state.steps.push({ label: "Research question category", answer: "None of these fits" });
      state.current = "result";
      return state;
    }
    state.cat = find(D.categories, path[0]);
    if (!state.cat) {
      return state;
    }
    state.steps.push({ label: "Research question category", answer: state.cat.name });

    state.current = "sub";
    var subId = rest.shift();
    // Sub-category ids repeat across categories ("other-general"), so look
    // only within this one.
    state.sub = find(subsOf(state.cat), subId);
    if (!state.sub && subId !== ALL_SUBS) {
      return state;
    }
    state.steps.push({
      label: "Sub-category",
      answer: state.sub ? state.sub.name : "The category as a whole"
    });

    if (!state.cat.check) {
      state.current = "result";
      return state;
    }

    state.current = "problem";
    var problemId = rest.shift();
    state.problem = find(D.problems, problemId);
    if (!state.problem && problemId !== ANY_PROBLEM) {
      return state;
    }
    state.steps.push({
      label: "Problem type",
      answer: state.problem ? state.problem.name : "None of these"
    });
    state.current = "result";
    return state;
  }

  /* What the tree suggests for a set of answers.
     - Method types leading at the branch (the category when the sub-category
       has too few articles), plus any the problem type points to.
     - Ordered by the largest share behind each one.
     - Distinctive types that are not common enough to lead are kept apart. */
  function suggest(state) {
    var catArticles = state.cat ? state.cat.articles : D.articles;
    var thin = Boolean(state.sub) && state.sub.articles.length < D.rules.minArticles;
    var useSub = Boolean(state.sub) && !thin;
    var base = useSub ? state.sub.articles : catArticles;
    var parent = useSub ? catArticles : D.articles;
    var branch = associations(base, parent);
    var refined = state.problem ? refinements(catArticles, state.problem) : [];

    var picks = {};
    function pick(a) {
      picks[a.id] = picks[a.id] || { id: a.id, weight: 0, branch: null, refined: null };
      picks[a.id].weight = Math.max(picks[a.id].weight, a.share);
      return picks[a.id];
    }
    branch.filter(isLeading).forEach(pick);
    refined.forEach(function (a) { pick(a).refined = a; });
    branch.forEach(function (a) {
      if (picks[a.id]) {
        picks[a.id].branch = a;
      }
    });

    return {
      thin: thin,
      useSub: useSub,
      base: base,
      branch: branch,
      refined: refined,
      methods: Object.keys(picks)
        .map(function (m) { return picks[m]; })
        .sort(function (x, y) { return y.weight - x.weight; }),
      also: branch.filter(function (a) {
        return isDistinctive(a) && !picks[a.id];
      }).sort(byZ)
    };
  }

  // --- Small helpers -------------------------------------------------------

  function fmt(n) {
    return n.toLocaleString("en-GB");
  }

  function pct(share) {
    return Math.round(share * 100) + "%";
  }

  function times(lift) {
    return lift.toFixed(1) + "&times;";
  }

  function plural(n, word) {
    return fmt(n) + " " + word + (n === 1 ? "" : "s");
  }

  function names(ids) {
    return ids.map(function (m) { return D.methodName[m]; }).join(", ");
  }

  /* "Economic evaluation 49% (3.1x)", already escaped. */
  function link(a) {
    return esc(D.methodName[a.id]) + " " + pct(a.share) + " (" + times(a.lift) + ")";
  }

  function strength(z) {
    return z >= STRONG_Z
      ? { text: "Strong link", cls: "is-info" }
      : { text: "Moderate link", cls: "" };
  }

  // --- Drawing: shared pieces ----------------------------------------------

  function trail(steps) {
    return steps
      .map(function (step, index) {
        return (
          "<li>" +
          '<div class="ap-ms-trail-text"><span class="ap-ms-trail-q">' + esc(step.label) +
          '</span><span class="ap-ms-trail-a">' + esc(step.answer) + "</span></div>" +
          '<button type="button" class="ap-ms-change" data-back="' + index +
          '" aria-label="Change ' + esc(step.label.toLowerCase()) + '">Change</button>' +
          "</li>"
        );
      })
      .join("");
  }

  /* `pick` is added to the path so far; `path` replaces it. `meta` is HTML. */
  function optionButton(spec) {
    return (
      '<button type="button" class="ap-ms-option' + (spec.quiet ? " is-quiet" : "") + '" ' +
      (spec.path ? 'data-path="' + esc(spec.path) + '"' : 'data-pick="' + esc(spec.pick) + '"') + ">" +
      '<span class="ap-ms-option-body"><span class="ap-ms-option-title">' + esc(spec.title) +
      (spec.badge ? ' <span class="ap-pill ' + spec.badge.cls + '">' + esc(spec.badge.text) + "</span>" : "") +
      "</span>" +
      (spec.sub ? '<span class="ap-ms-option-sub">' + esc(spec.sub) + "</span>" : "") +
      (spec.meta ? '<span class="ap-ms-option-meta">' + spec.meta + "</span>" : "") +
      '</span><i class="bi bi-chevron-right ap-ms-option-go"></i></button>'
    );
  }

  function options(buttons) {
    return '<div class="ap-ms-options">' + buttons.join("") + "</div>";
  }

  function stepHead(number, title, hint) {
    return (
      '<p class="ap-eyebrow mb-1">Step ' + esc(number) + "</p>" +
      '<h2 class="ap-ms-ask">' + esc(title) + "</h2>" +
      '<p class="ap-hint">' + hint + "</p>"
    );
  }

  /* Horizontal share bars for a list of associations. */
  function bars(title, total, rows, isOn, foot) {
    return (
      '<div class="ap-ms-panel">' +
      '<p class="ap-ms-panel-title">' + esc(title) + " <span>" + plural(total, "article") + "</span></p>" +
      rows.map(function (a) {
        return (
          '<div class="ap-ms-bar' + (isOn(a) ? " is-on" : "") + '">' +
          '<span class="ap-ms-bar-name">' + esc(D.methodName[a.id]) + "</span>" +
          '<span class="ap-ms-bar-track"><span class="ap-ms-bar-fill" style="width:' +
          Math.max(0.5, a.share * 100).toFixed(1) + '%"></span></span>' +
          '<span class="ap-ms-bar-value" title="' + plural(a.count, "article") + '">' + pct(a.share) + "</span></div>"
        );
      }).join("") +
      '<p class="ap-ms-panel-foot">' + foot + "</p>" +
      "</div>"
    );
  }

  // --- Drawing: the steps --------------------------------------------------

  /* What an option leads to, worked out by suggest() itself so that it always
     agrees with the result: the same method types, in the same order. */
  function suggestion(label, state, plain) {
    var result = suggest(state);
    return '<span class="ap-ms-option-leads"><strong>' + label + (result.thin ? ", from the category" : "") + ":</strong> " +
      result.methods.map(function (m) {
        return esc(D.methodName[m.id]) + (plain ? "" : " " + pct(m.branch.share));
      }).join(", ") + "</span>";
  }

  /* A group's strongest link, which sets its place in the list. The method
     type it names stands out against the parent group, but need not be the
     most used, so it is worded apart from the suggestion. */
  function describeGroup(group, parent) {
    var distinct = associations(group, parent).filter(isDistinctive).sort(byZ);
    var meta = plural(group.length, "article") + " &middot; ";
    if (group.length < D.rules.minArticles) {
      meta += "too few to base a suggestion on";
    } else if (distinct.length) {
      meta += "stands out for: " + distinct.slice(0, 3).map(link).join(", ");
    } else {
      meta += "no method type stands out";
    }
    return {
      z: distinct.length ? distinct[0].z : 0,
      size: group.length,
      badge: distinct.length ? strength(distinct[0].z) : null,
      meta: meta
    };
  }

  function strongestFirst(x, y) {
    return y.info.z - x.info.z || y.info.size - x.info.size;
  }

  /* The sub-categories that best single out a method type anywhere in the
     review: one link each, compared with all articles in scope. */
  function shortlist() {
    return D.subs
      .filter(function (s) { return !isRemainder(s); })
      .map(function (s) {
        return {
          sub: s,
          best: associations(s.articles, D.articles).filter(function (a) {
            return isLeading(a) && isDistinctive(a);
          }).sort(byZ)[0]
        };
      })
      .filter(function (x) { return x.best; })
      .sort(function (x, y) { return y.best.z - x.best.z; })
      .slice(0, SHORTLIST);
  }

  function drawCategory() {
    var items = D.categories.map(function (c) {
      return { cat: c, info: describeGroup(c.articles, D.articles) };
    }).sort(strongestFirst);

    return (
      stepHead("1", "What is your research question about?",
        "Pick the category whose guiding question is closest to yours. Categories are listed by the strength of " +
        "their strongest link to a method type. &ldquo;Most used&rdquo; gives the leading method types by share of articles, which " +
        "the next step narrows. &ldquo;Stands out for&rdquo; gives those used clearly more than in all " +
        fmt(D.articles.length) + " articles, with the ratio in brackets.") +
      options(items.map(function (x) {
        return optionButton({
          pick: x.cat.id,
          title: x.cat.name,
          sub: x.cat.question,
          badge: x.info.badge,
          meta: suggestion("Most used", { cat: x.cat }) + x.info.meta
        });
      }).concat(optionButton({
        pick: NO_CATEGORY,
        title: "None of these fits",
        sub: "Show the method types most used across the whole review",
        quiet: true
      }))) +
      '<h3 class="ap-out-title mt-4">Or start from one of the strongest links</h3>' +
      '<p class="ap-hint">The sub-categories most strongly associated with a single method type across the whole review. ' +
        "Figures in brackets compare the sub-category with all articles.</p>" +
      options(shortlist().map(function (x) {
        return optionButton({
          path: x.sub.category + "/" + x.sub.id,
          title: x.sub.name,
          meta: suggestion("Suggests", { cat: find(D.categories, x.sub.category), sub: x.sub }) +
            esc(find(D.categories, x.sub.category).name) + " &middot; stands out for: " + link(x.best)
        });
      }))
    );
  }

  function drawSub(state) {
    var cat = state.cat;
    var items = subsOf(cat)
      .filter(function (s) { return !isRemainder(s); })
      .map(function (s) {
        return { sub: s, info: describeGroup(s.articles, cat.articles) };
      })
      .sort(strongestFirst);

    return (
      stepHead("2", "Which sub-category is closest?",
        "&ldquo;Suggests&rdquo; gives the method types this choice leads to, most used first. &ldquo;Stands out for&rdquo; gives those " +
        "used clearly more than in &ldquo;" + esc(cat.name) + "&rdquo; as a whole, with the ratio in brackets; they are not always " +
        "the most used. The sub-categories with the strongest links come first.") +
      options(items.map(function (x) {
        return optionButton({
          pick: x.sub.id,
          title: x.sub.name,
          sub: x.sub.question,
          badge: x.info.badge,
          meta: suggestion("Suggests", { cat: cat, sub: x.sub }) + x.info.meta
        });
      }).concat(optionButton({
        pick: ALL_SUBS,
        title: "None of these, or not sure",
        sub: "Use the category as a whole",
        meta: suggestion("Suggests", { cat: cat }) + plural(cat.articles.length, "article"),
        quiet: true
      })))
    );
  }

  /* Economic evaluation is the method type the check helps most with, so the
     tree lists the problem types that point to it first. Problem types that do
     not significantly shift method use here are not offered. */
  function drawProblem(state) {
    var parent = state.cat.articles;
    var test = D.accuracy.categories[state.cat.id];
    var shifts = [];

    function pointsToEcon(x) {
      return x.found.some(function (a) { return a.id === "econ"; }) ? 1 : 0;
    }

    D.problems.forEach(function (p) {
      var found = refinements(parent, p);
      if (found.length) {
        shifts.push({ problem: p, n: found[0].n, found: found });
      }
    });
    shifts.sort(function (x, y) {
      return pointsToEcon(y) - pointsToEcon(x) || y.found[0].z - x.found[0].z;
    });

    return (
      stepHead("3 (optional)", "Does your study also involve one of these problem types?",
        "These shift which method types are used within this category" +
        (shifts.some(pointsToEcon) ? ". Those pointing to economic evaluation come first, then the strongest links" : ", strongest link first") +
        ". &ldquo;Suggests&rdquo; gives the resulting method types, combined with your earlier answers. &ldquo;Stands out for&rdquo; " +
        "compares articles of that problem type with the category as a whole. " +
        "In testing, this check raised the share of correct first suggestions from " + pct(test.first[0]) + " to " + pct(test.first[1]) + ".") +
      options(shifts.map(function (x) {
        return optionButton({
          pick: x.problem.id,
          title: x.problem.name,
          badge: strength(x.found[0].z),
          meta: suggestion("Suggests", { cat: state.cat, sub: state.sub, problem: x.problem }, true) +
            plural(x.n, "article") + " in the category &middot; stands out for: " + x.found.map(link).join(", ")
        });
      }).concat(optionButton({
        pick: ANY_PROBLEM,
        title: "None of these",
        sub: "Show the suggestion without this check",
        meta: suggestion("Suggests", { cat: state.cat, sub: state.sub }, true),
        quiet: true
      })))
    );
  }

  // --- Drawing: the result -------------------------------------------------

  function stat(label, share, detail) {
    return "<div><dt>" + esc(label) + "</dt><dd>" + share + "<small>" + detail + "</small></dd></div>";
  }

  /* The specific methods of one type named most often in a set of articles.
     Entries marked "(general)" only restate the type, so they are left out. */
  function topSpecific(articles, method, limit) {
    var counts = {};
    articles.forEach(function (a) {
      a.specific.forEach(function (i) {
        if (D.specific[i].method === method && !/\(general\)/.test(D.specific[i].name)) {
          counts[i] = (counts[i] || 0) + 1;
        }
      });
    });
    return Object.keys(counts)
      .sort(function (x, y) { return counts[y] - counts[x]; })
      .slice(0, limit)
      .map(function (i) { return D.specific[i].name + " (" + counts[i] + ")"; });
  }

  function methodCard(state, result, item) {
    var id = item.id;
    var all = associations(D.articles, D.articles).filter(function (a) { return a.id === id; })[0];
    var inCat = state.cat && associations(state.cat.articles, D.articles).filter(function (a) { return a.id === id; })[0];
    var leads = isLeading(item.branch);
    var distinct = isDistinctive(item.branch);
    var branchName = result.useSub ? "sub-category" : state.cat ? "category" : "review";

    var why = [];
    if (leads) {
      why.push("widely used in this " + branchName);
    }
    if (distinct) {
      why.push("clearly more common here than in " + (result.useSub ? "the category" : "the review") + " as a whole");
    }
    if (item.refined) {
      why.push("favoured for this problem type");
    }
    var sentence = why.join("; ");

    var stats = "";
    if (result.useSub) {
      stats += stat("Sub-category", pct(item.branch.share),
        "of " + plural(item.branch.n, "article") + ", " + times(item.branch.lift) + " the category");
    }
    if (inCat) {
      stats += stat("Category", pct(inCat.share),
        "of " + plural(inCat.n, "article") + ", " + times(inCat.lift) + " the review");
    } else {
      stats += stat("Review", pct(all.share), "of " + plural(all.n, "article"));
    }
    if (state.problem) {
      var parent = state.cat.articles;
      var here = associations(withProblem(parent, state.problem), parent).filter(function (a) { return a.id === id; })[0];
      stats += stat("Problem type", here.n ? pct(here.share) : "&ndash;",
        here.n
          ? "of " + plural(here.n, "article") + " in the category, " + times(here.lift) + " the category"
          : "no articles in the category");
      if (result.useSub) {
        var both = withProblem(state.sub.articles, state.problem);
        var count = countMethods(both)[id];
        stats += both.length >= D.rules.minArticles
          ? stat("Both together", pct(count / both.length), "of " + plural(both.length, "article"))
          : stat("Both together", fmt(count), "of only " + plural(both.length, "article"));
      }
    }

    // How this kind of suggestion fared in testing, where there were enough.
    var added = D.accuracy.extras[id];
    var usual = D.accuracy.precision[0];
    var weaker = "";
    if (item.refined && !leads && added[0] >= D.rules.minArticles) {
      var held = added[1] / added[0];
      weaker = '<p class="ap-ms-note mb-2"><strong>' +
        (held < usual ? "Weaker evidence." : "Based on the problem type.") +
        "</strong> Only the problem type points to this method type. In testing, " + pct(held) + " of the " + fmt(added[0]) +
        " times it was added this way, the article did use it, compared with " + pct(usual) +
        " for suggestions based on the sub-category.</p>";
    }

    // Where the words that define the group also define the method type, part
    // of the link is there by construction.
    var circular = [];
    if (result.useSub && distinct && state.sub.shared.indexOf(id) >= 0) {
      circular.push("sub-category");
    }
    if (item.refined && state.problem.shared.indexOf(id) >= 0) {
      circular.push("problem type");
    }

    var profile = state.cat && D.profiles[state.cat.id + "|" + id];
    var techniques = topSpecific(result.base, id, 5);

    return (
      '<div class="ap-ms-method">' +
      "<h3>" + esc(D.methodName[id]) + "</h3>" +
      '<p class="ap-ms-fit is-good"><i class="bi bi-check-circle"></i><span>' +
      esc(sentence.charAt(0).toUpperCase() + sentence.slice(1)) + ".</span></p>" +
      '<dl class="ap-ms-stats">' + stats + "</dl>" + weaker +
      (techniques.length
        ? '<p class="ap-ms-note"><strong>Most named here:</strong> ' + esc(techniques.join(", ")) + ".</p>"
        : "") +
      (profile
        ? '<details class="ap-ms-rest"><summary>How it is used across the category</summary>' +
          '<p class="ap-ms-note"><strong>Focus.</strong> ' + esc(profile[0]) + "</p>" +
          '<p class="ap-ms-note"><strong>Techniques.</strong> ' + esc(profile[1]) + "</p>" +
          '<p class="ap-ms-note"><strong>Distinctive features.</strong> ' + esc(profile[2]) + "</p></details>"
        : "") +
      (circular.length
        ? '<p class="ap-ms-fit is-warn"><i class="bi bi-exclamation-circle"></i><span>Some of the same keywords assign both this ' +
          circular.join(" and ") + " and this method type, so the link is partly built in and is likely overstated.</span></p>"
        : "") +
      "</div>"
    );
  }

  /* How often the first suggestion held up for test articles in this category.
     The test always starts from a sub-category, so it says nothing about
     results that skip it. */
  function testedNote(state) {
    if (!state.sub) {
      return "";
    }
    var test = D.accuracy.categories[state.cat.id];
    return (
      '<p class="ap-hint mb-3">When the tree was tested on ' + plural(test.tested, "article") +
      " from this category, its first suggestion was a method type the article used " +
      pct(test.first[state.problem ? 1 : 0]) + " of the time.</p>"
    );
  }

  function drawResult(state) {
    var result = suggest(state);
    var picked = result.methods.map(function (m) { return m.id; });
    var baseName = result.useSub ? state.sub.name : state.cat ? state.cat.name : "All articles in scope";

    var notices = "";
    if (result.thin) {
      notices += "<p>Only " + plural(state.sub.articles.length, "article") + " in this sub-category, below the minimum of " +
        D.rules.minArticles + ", so the suggestion is based on the category as a whole.</p>";
    }
    if (!state.cat) {
      notices += "<p>Without a category there is little to go on: this is simply what is most used across the review. " +
        "Use the filters below to look for articles closer to your question.</p>";
    }
    if (state.problem && !result.refined.length) {
      notices += "<p>&ldquo;" + esc(state.problem.name) + "&rdquo; does not clearly change which method types are used " +
        "in this category, so it has not altered the suggestion.</p>";
    }

    return (
      '<div class="card mb-4 ap-ms-result">' +
      '<div class="card-header d-flex align-items-center gap-2">' +
      '<i class="bi bi-check2-circle text-body-secondary"></i>' +
      '<span class="card-title">Suggested method type' + (picked.length === 1 ? "" : "s") + "</span></div>" +
      '<div class="card-body">' +
      (notices ? '<div class="ap-ms-notice">' + notices + "</div>" : "") +
      testedNote(state) +
      (picked.length > 1
        ? '<p class="ap-hint mb-3">Listed by share of articles, highest first' +
          (result.refined.length ? ", using the larger of the " + (result.useSub ? "sub-category" : "category") + " and problem type shares" : "") +
          ".</p>"
        : "") +
      result.methods.map(function (m) { return methodCard(state, result, m); }).join("") +
      (result.also.length
        ? '<h3 class="ap-out-title mt-4">Less common, but distinctive here</h3><ul class="ap-ms-alts">' +
          result.also.map(function (a) {
            return "<li><strong>" + esc(D.methodName[a.id]) + "</strong>: " + pct(a.share) + " of articles, " + times(a.lift) +
              " the " + (result.useSub ? "category" : "review") + "</li>";
          }).join("") + "</ul>"
        : "") +
      bars(baseName, result.base.length,
        result.branch.filter(function (a) { return a.share >= 0.03 || picked.indexOf(a.id) >= 0; }),
        function (a) { return picked.indexOf(a.id) >= 0; },
        "Share of articles using each method type; those under 3% are left out. An article can use several.") +
      '<p class="ap-hint mt-3 mb-0">Articles often combine method types, so these are not alternatives to choose between. ' +
      "They show what the literature typically uses, not what is necessarily best for a particular study.</p>" +
      "</div></div>" +
      '<div class="card mb-4" id="msExplore"></div>'
    );
  }

  // --- The explorer: specific methods and articles -------------------------

  function resetExplore(state) {
    var key = readPath().join("/");
    if (explore && exploreKey === key) {
      return;
    }
    exploreKey = key;
    var result = suggest(state);
    explore = {
      cat: state.cat,
      sub: state.sub,
      suggested: result.methods.map(function (m) { return m.id; }),
      method: "suggested",
      scope: state.sub ? "sub" : "cat",
      problem: state.problem ? state.problem.id : ANY_PROBLEM,
      since: 0,
      specific: [],
      sort: "cited",
      shown: PAGE_SIZE,
      allSpecific: false
    };
  }

  function exploreMethods() {
    return explore.method === "all" ? D.methodIds
      : explore.method === "suggested" ? explore.suggested
      : [explore.method];
  }

  /* Articles matching every filter except the specific-method one, so the
     specific-method counts show what each choice would leave. */
  function explorePool(methods) {
    var pool = explore.scope === "sub" ? explore.sub.articles
      : explore.cat ? explore.cat.articles
      : D.articles;
    if (explore.problem !== ANY_PROBLEM) {
      pool = withProblem(pool, find(D.problems, explore.problem));
    }
    return pool.filter(function (a) {
      return a.year >= explore.since && a.methods.some(function (m) {
        return methods.indexOf(m) >= 0;
      });
    });
  }

  function select(label, key, choices) {
    return (
      "<label>" + esc(label) + '<select class="form-select form-select-sm" data-x="' + key + '">' +
      choices.map(function (c) {
        return '<option value="' + esc(c[0]) + '"' + (String(explore[key]) === String(c[0]) ? " selected" : "") + ">" +
          esc(c[1]) + "</option>";
      }).join("") + "</select></label>"
    );
  }

  function drawExplore() {
    var host = document.getElementById("msExplore");
    var methods = exploreMethods();
    var pool = explorePool(methods);

    // Specific methods named in the pool, restricted to the chosen types.
    var counts = {};
    pool.forEach(function (a) {
      a.specific.forEach(function (i) {
        if (methods.indexOf(D.specific[i].method) >= 0) {
          counts[i] = (counts[i] || 0) + 1;
        }
      });
    });
    var specificRows = Object.keys(counts)
      .map(function (i) { return { i: Number(i), n: counts[i] }; })
      .sort(function (x, y) { return y.n - x.n; });

    var selected = explore.specific;
    var list = pool.filter(function (a) {
      return !selected.length || selected.some(function (i) { return a.specific.indexOf(i) >= 0; });
    }).sort(explore.sort === "recent"
      ? function (x, y) { return y.year - x.year || y.cited - x.cited; }
      : function (x, y) { return y.cited - x.cited || y.year - x.year; });

    // Keep a selected tag visible even when it falls outside the top list.
    var shownSpecific = specificRows.filter(function (r, at) {
      return explore.allSpecific || at < 18 || selected.indexOf(r.i) >= 0;
    });

    var scopes = explore.sub ? [["sub", explore.sub.name]] : [];
    scopes.push(["cat", explore.cat ? (explore.sub ? "Whole category" : explore.cat.name) : "All categories"]);

    host.innerHTML =
      '<div class="card-header d-flex align-items-center justify-content-between gap-2">' +
      '<span class="card-title d-flex align-items-center gap-2"><i class="bi bi-search text-body-secondary"></i> Specific methods and articles</span>' +
      '<button type="button" class="btn btn-sm btn-secondary" data-x="csv"><i class="bi bi-download"></i> CSV</button>' +
      "</div>" +
      '<div class="card-body">' +
      '<p class="ap-hint">The specific techniques named in matching articles. Pick one or more to see the articles that use them.</p>' +
      '<div class="ap-ms-filters">' +
      select("Method type", "method", [["suggested", "Suggested: " + names(explore.suggested)]]
        .concat(D.methodIds.map(function (m) { return [m, D.methodName[m]]; }))
        .concat([["all", "All method types"]])) +
      (scopes.length > 1 ? select("Research question", "scope", scopes) : "") +
      select("Problem type", "problem", [[ANY_PROBLEM, "Any problem type"]]
        .concat(D.problems.map(function (p) { return [p.id, p.name]; }))) +
      select("Published", "since", [[0, "Any year"], [2020, "2020 or later"], [2023, "2023 or later"], [2025, "2025 or later"]]) +
      "</div>" +
      '<div class="ap-ms-specific mt-3">' +
      shownSpecific.map(function (r) {
        var on = selected.indexOf(r.i) >= 0;
        return '<button type="button" class="ap-ms-tag' + (on ? " is-on" : "") + '" data-specific="' + r.i + '" aria-pressed="' + on + '">' +
          esc(D.specific[r.i].name) + " <span>" + fmt(r.n) + "</span></button>";
      }).join("") +
      (specificRows.length > 18
        ? '<button type="button" class="ap-ms-more-link" data-x="allSpecific">' +
          (explore.allSpecific ? "Show fewer" : "Show all " + specificRows.length) + "</button>"
        : "") +
      (selected.length ? '<button type="button" class="ap-ms-more-link" data-x="clearSpecific">Clear</button>' : "") +
      "</div>" +
      '<div class="d-flex align-items-center justify-content-between gap-2 mt-4 mb-2">' +
      '<h3 class="ap-out-title mb-0">' + plural(list.length, "article") +
      (selected.length > 2
        ? " naming any of the " + selected.length + " selected methods"
        : selected.length
          ? " naming " + esc(selected.map(function (i) { return D.specific[i].name; }).join(" or "))
          : "") + "</h3>" +
      '<select class="form-select form-select-sm w-auto" data-x="sort" aria-label="Sort articles">' +
      '<option value="cited">Most cited</option><option value="recent"' + (explore.sort === "recent" ? " selected" : "") +
      ">Most recent</option></select>" +
      "</div>" +
      (list.length
        ? '<ol class="ap-ms-articles">' + list.slice(0, explore.shown).map(articleItem).join("") + "</ol>"
        : '<p class="ap-hint">No articles match. Try widening the filters.</p>') +
      (list.length > explore.shown
        ? '<button type="button" class="btn btn-sm btn-secondary mt-2" data-x="more">Show ' +
          Math.min(PAGE_SIZE, list.length - explore.shown) + " more</button>"
        : "") +
      "</div>";

    host._list = list;
  }

  function articleItem(a) {
    var title = esc(a.title);
    return (
      "<li>" +
      '<p class="ap-ms-art-title">' +
      (a.doi
        ? '<a href="https://doi.org/' + esc(a.doi) + '" target="_blank" rel="noopener">' + title + "</a>"
        : title) + "</p>" +
      '<p class="ap-ms-art-meta">' + esc(a.authors) + (a.year ? " (" + a.year + ")" : "") +
      (a.source ? " &middot; <em>" + esc(a.source) + "</em>" : "") +
      " &middot; " + plural(a.cited, "citation") + "</p>" +
      '<p class="ap-ms-art-tags">' +
      a.methods.map(function (m) { return '<span class="ap-ms-chip is-type">' + esc(D.methodName[m]) + "</span>"; }).join("") +
      a.specific.map(function (i) {
        return '<span class="ap-ms-chip' + (explore.specific.indexOf(i) >= 0 ? " is-on" : "") + '">' + esc(D.specific[i].name) + "</span>";
      }).join("") +
      "</p></li>"
    );
  }

  function csvCell(value) {
    var s = String(value == null ? "" : value);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function downloadCsv(list) {
    var header = ["Title", "Authors", "Year", "Source", "Citations", "DOI", "Category", "Sub-category", "Problem types", "Method types", "Specific methods"];
    var lines = [header.join(",")].concat(list.map(function (a) {
      return [
        a.title, a.authors, a.year, a.source, a.cited, a.doi,
        find(D.categories, a.sub.category).name, a.sub.name,
        a.problems.map(function (p) { return find(D.problems, p).name; }).join("; "),
        a.methods.map(function (m) { return D.methodName[m]; }).join("; "),
        a.specific.map(function (i) { return D.specific[i].name; }).join("; ")
      ].map(csvCell).join(",");
    }));
    E.download("method-selection-articles.csv", "﻿" + lines.join("\r\n"), "text/csv");
  }

  /* The explorer's card is rebuilt with each result, so it is bound each time. */
  function bindExplore() {
    var host = document.getElementById("msExplore");

    host.addEventListener("change", function (event) {
      var key = event.target.getAttribute("data-x");
      if (!key) {
        return;
      }
      explore[key] = key === "since" ? Number(event.target.value) : event.target.value;
      if (key !== "sort") {
        explore.specific = [];
        explore.allSpecific = false;
      }
      explore.shown = PAGE_SIZE;
      drawExplore();
    });

    host.addEventListener("click", function (event) {
      var tag = event.target.closest("[data-specific]");
      var action = event.target.closest("button[data-x]");
      if (tag) {
        var index = Number(tag.getAttribute("data-specific"));
        var at = explore.specific.indexOf(index);
        if (at >= 0) {
          explore.specific.splice(at, 1);
        } else {
          explore.specific.push(index);
        }
        explore.shown = PAGE_SIZE;
      } else if (action) {
        var x = action.getAttribute("data-x");
        if (x === "csv") {
          downloadCsv(host._list);
          return;
        }
        if (x === "more") {
          explore.shown += PAGE_SIZE;
        } else if (x === "allSpecific") {
          explore.allSpecific = !explore.allSpecific;
        } else if (x === "clearSpecific") {
          explore.specific = [];
        }
      } else {
        return;
      }
      drawExplore();
    });
  }

  // --- Render --------------------------------------------------------------

  function render() {
    var state = walk(readPath());
    var stepHost = document.getElementById("msStep");
    var resultHost = document.getElementById("msResult");

    document.getElementById("msTrail").innerHTML = trail(state.steps);
    document.getElementById("msRestart").hidden = state.steps.length === 0;

    if (state.current === "result") {
      stepHost.innerHTML = "";
      resultHost.innerHTML = drawResult(state);
      resetExplore(state);
      bindExplore();
      drawExplore();
      // Bring the answer into view when it has just been reached, but not on
      // a reload or a shared link, where the page should open at the top.
      if (revealResult) {
        resultHost.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    } else {
      resultHost.innerHTML = "";
      explore = null;
      stepHost.innerHTML =
        state.current === "category" ? drawCategory()
        : state.current === "sub" ? drawSub(state)
        : drawProblem(state);
    }
    revealResult = false;
  }

  /* The page states the rules; keep the figures in step with the workbook. */
  function fillRules() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-rule]"), function (el) {
      var rule = el.getAttribute("data-rule");
      var value = D.rules[rule];
      el.textContent = /Share|Distinctive/.test(rule) ? pct(value) : value;
    });
  }

  /* "How well it does" in the notes at the foot of the page. */
  function drawAccuracy() {
    var t = D.accuracy;
    var seldom = D.methodIds.filter(function (m) { return t.methodRecall[m] < 0.1; });
    var checked = D.categories.filter(function (c) { return c.check; });
    function row(label, values) {
      return "<tr><td>" + label + "</td><td>" + pct(values[0]) + "</td><td>" + pct(values[1]) + "</td></tr>";
    }
    document.getElementById("msAccuracy").innerHTML =
      '<h3 class="ap-out-title mt-4">How accurate is it?</h3>' +
      "<p>The same rules were learnt from " + fmt(t.trained) + " of the articles and tested on the other " + fmt(t.tested) +
      ", by comparing what they suggest with the method types each article used.</p>" +
      '<div class="table-responsive"><table class="table table-sm">' +
      "<thead><tr><th>Test result</th><th>Category and sub-category</th><th>With problem type check</th></tr></thead><tbody>" +
      row("First suggestion is a method type the article used", t.first) +
      row("At least one suggestion is", t.anyCorrect) +
      row("Share of suggestions that are", t.precision) +
      row("Share of the method types used that were suggested", t.recall) +
      "</tbody></table></div>" +
      "<p>Treat the suggestions as a starting point. The problem type is only checked where it raised the share of correct first " +
      "suggestions by at least " + Math.round(D.rules.minGain * 100) + " percentage points and the gain is statistically significant" +
      (checked.length
        ? ": " + esc(checked.map(function (c) { return c.name; }).join("; ")) +
          ". This was decided using the same test articles, so the gain shown is probably a little generous."
        : ". No category currently meets both conditions.") +
      (seldom.length
        ? " Some method types are rarely or never suggested, because few articles in any one group use them: " +
          esc(names(seldom)) + "."
        : "") + "</p>";
  }

  // --- Wiring --------------------------------------------------------------

  function bind() {
    var card = document.getElementById("msStep").closest(".card");

    card.addEventListener("click", function (event) {
      var button = event.target.closest("[data-pick], [data-path], [data-back]");
      if (!button) {
        return;
      }
      // Only keep the answers that were valid, so a stale hash cannot linger.
      var path = readPath();
      path = path.slice(0, walk(path).steps.length);
      if (button.hasAttribute("data-back")) {
        path = path.slice(0, Number(button.getAttribute("data-back")));
      } else if (button.hasAttribute("data-path")) {
        path = button.getAttribute("data-path").split("/");
      } else {
        path.push(button.getAttribute("data-pick"));
      }
      revealResult = walk(path).current === "result";
      writePath(path);
      if (!revealResult) {
        card.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });

    document.getElementById("msRestart").addEventListener("click", function () {
      writePath([]);
    });

    // Back and forward between two hashes fire both events, but clearing the
    // hash with pushState only ever gives a popstate on the way back.
    window.addEventListener("popstate", render);
  }

  E.boot("methods.html", function () {
    document.getElementById("msStep").innerHTML =
      '<p class="ap-hint mb-0"><span class="spinner-border spinner-border-sm me-2"></span>Loading the review&rsquo;s articles&hellip;</p>';
    return E.fetchJson(DATA_URL).then(function (payload) {
      D = unpack(payload);
      bind();
      fillRules();
      drawAccuracy();
      render();
    });
  });
})();
