/* Method selection page: a step-by-step version of the decision tree in the
 * systematic review "Aligning methods to questions" (Figure 4), driven by the
 * review's own classification of 7,271 articles (data/methods/review.json,
 * built from rq_method_matrices.xlsx by build_methods_data.py).
 *
 *   1. Research question category  - leading method types from the articles
 *   2. Role of the model           - typical roles from the articles' role
 *                                    classification; the same weighted role
 *                                    cues can score a description of the study
 *   3. Deciding criterion          - the Figure 4 branches, each annotated with
 *                                    how many matching articles take it
 *   Result                         - the method type, how well it aligns with
 *                                    the category and role, and the specific
 *                                    methods and articles behind it
 *
 * The answers so far live in the URL hash (#category/role/answer/...), so a
 * result can be bookmarked or shared and the back button steps back.
 */
(function () {
  "use strict";

  var E = window.EVTRACS;
  var esc = E.escapeHtml;
  var DATA_URL = "data/methods/review.json";

  // Share of a category's articles at which a method type or role counts as
  // leading or typical - the review's own subgroup threshold.
  var THRESHOLD = 0.2;
  var PAGE_SIZE = 10;

  // --- Method types --------------------------------------------------------

  var METHODS = {
    opt: {
      name: "Mathematical optimisation",
      about: "Exact formulations (linear, mixed-integer, bi-level, robust and stochastic programmes) used to decide where to place infrastructure, when to charge and how to route vehicles."
    },
    ml: {
      name: "Machine learning & AI",
      about: "Prediction and model-free control: charging demand prediction and reinforcement-learning control."
    },
    sim: {
      name: "Simulation",
      about: "Models vehicles, charging and power systems under scenarios rather than optimising a single decision: grid impact, renewable integration, fleet and activity-based scenarios."
    },
    meta: {
      name: "Metaheuristics & heuristics",
      about: "Used where exact optimisation becomes intractable: large or non-convex routing, siting and dispatch problems."
    },
    stat: {
      name: "Statistical & econometric",
      about: "Drivers of adoption from observed behaviour, and interpretable time-series forecasts of charging demand."
    },
    econ: {
      name: "Economic evaluation",
      about: "Techno-economic, cost-benefit and life-cycle cost assessment: whether a design is worth the investment."
    },
    dc: {
      name: "Discrete choice & behavioural",
      about: "Vehicle and charging preferences and willingness to pay, estimated from individual trade-offs."
    },
    game: {
      name: "Game theory & equilibrium",
      about: "Interactions between drivers, charging operators, utilities and policy makers: network equilibrium siting, pricing and market interactions."
    },
    queue: {
      name: "Stochastic process & queueing",
      about: "Random arrivals, waiting times and uncertain driving or generation; increasingly paired with reinforcement learning."
    },
    spatial: {
      name: "Spatial & network analysis",
      about: "GIS-based siting, network coverage and corridor planning, through GIS and flow-based models."
    },
    mcda: {
      name: "Multi-criteria decision analysis",
      about: "Ranking of sites and technologies against several criteria, often sustainability criteria."
    }
  };

  // --- Roles (Section 3.5, Figure 4; definitions come from the workbook) ---

  var ROLE_IDS = ["prescriptive", "strategic", "evaluative", "predictive", "explanatory"];

  var ROLES = {
    prescriptive: {
      name: "Prescriptive",
      icon: "bi-bullseye",
      short: "Find the best decision",
      eg: "Siting, fleet and routing, scheduling, grid, renewables, resilience"
    },
    strategic: {
      name: "Strategic",
      icon: "bi-people",
      short: "Represent actors who respond to each other's decisions",
      eg: "Pricing, markets and business models"
    },
    evaluative: {
      name: "Evaluative",
      icon: "bi-clipboard-check",
      short: "Assess the performance, cost or ranking of a given design",
      eg: "Grid impact, renewables, environmental and techno-economic, resilience"
    },
    predictive: {
      name: "Predictive",
      icon: "bi-graph-up-arrow",
      short: "Forecast demand or control operations in real time",
      eg: "Demand and load forecasting, scheduling (real-time control)"
    },
    explanatory: {
      name: "Explanatory",
      icon: "bi-lightbulb",
      short: "Identify the drivers of behaviour",
      eg: "Adoption, user behaviour and policy"
    }
  };

  // --- Research question categories (Table 3) ------------------------------
  //
  // Article counts, leading method types and typical roles are computed from
  // the article data; what is written here is the guiding question and the
  // Section 3.4 subgroup findings, keyed by method type, with the review's
  // illustrative citations.

  var CATEGORIES = [
    {
      id: "renewables",
      name: "Renewables, microgrids & integrated energy systems",
      question: "How can EVs and charging/swap stations be integrated with renewables, storage, buildings and multi-energy systems?",
      notes: {
        opt: "The subgroup that treats uncertainty most explicitly, through robust, stochastic and distributionally robust formulations. It has moved from single-site scheduling of smart homes and microgrids to multi-energy, multi-actor and multi-stage planning under uncertainty (Li et al., 2021b; Wu et al., 2016; Bu et al., 2027; Pan et al., 2027).",
        sim: "Evaluative rather than prescriptive: tests how well a configuration performs against variable generation rather than identifying the best one, often with tools such as HOMER (Ekren et al., 2021; Domínguez-Navarro et al., 2019).",
        ml: "Model-free control that increasingly replaces explicit uncertainty modelling, moving from forecasting accuracy to decision-focused learning with uncertainty quantification (Dorokhova et al., 2021; Armghan et al., 2027).",
        meta: "Addresses non-convex versions of similar problems, often with a new or hybrid algorithm as part of the contribution (Mozafar et al., 2017; Li et al., 2018)."
      }
    },
    {
      id: "siting",
      name: "Charging / swap infrastructure planning & siting",
      question: "Where, how many and what type of chargers and battery-swap stations should be deployed, and how should they be sized?",
      notes: {
        opt: "Facility location models have added uncertainty, staging and new vehicle segments, such as robust multistage siting of swap stations (Wang et al., 2027) and temperature-aware siting for long-haul trucks (Cheng et al., 2027). The choice against metaheuristics is driven more by problem size and non-linearity than by uncertainty.",
        meta: "Addresses similar problems to optimisation; the choice between them is driven more by problem size and non-linearity than by uncertainty (Sadeghi-Barzani et al., 2014; Zhou et al., 2022)."
      }
    },
    {
      id: "fleet",
      name: "Fleet, routing & transport operations",
      question: "How should electric fleets and transport services be planned, routed and operated, including routing with charge/swap stops and swap-van battery logistics?",
      notes: {
        opt: "The trend is from range constraints towards congestion, queueing and uncertainty at the charging step itself (Bruglieri et al., 2027; Davis and Keyvan-Ekbatani, 2027).",
        meta: "Most-cited for routing with recharging stations and nonlinear charging functions; the choice against exact optimisation is driven by problem size and non-linearity (Schneider et al., 2014; Montoya et al., 2017)."
      }
    },
    {
      id: "adoption",
      name: "Adoption, user behaviour & policy",
      question: "What drives adoption of EVs and charging/swapping services, how do users behave, and which policies work?",
      notes: {
        dc: "Estimates individual trade-offs. Almost synonymous with the adoption question; recent studies have shifted from buying a vehicle to choosing services and access (Hidrue et al., 2011; Jensen et al., 2013; Kim et al., 2027).",
        stat: "Population-level and policy-oriented, focusing on observed rather than stated behaviour. Recent work extends the evidence to emerging markets and two-wheelers (Sierzchula et al., 2014; Wang et al., 2019; Rao et al., 2027)."
      }
    },
    {
      id: "grid",
      name: "Grid impact & distribution network",
      question: "What is the impact of EV charging and swap-station load on power networks and how can it be mitigated?",
      notes: {
        opt: "Distinguished by explicit power-flow constraints and convex relaxations (Liu et al., 2013; Richardson et al., 2012).",
        meta: "Standardised formulations in which the algorithm variant is usually the main contribution (Awasthi et al., 2017; Gampa et al., 2020).",
        sim: "Descriptive, typically Monte Carlo, assessment of voltage, transformer loading and hosting capacity (Gray and Morsi, 2015; Leou et al., 2014)."
      }
    },
    {
      id: "scheduling",
      name: "Charging / swap scheduling & station operations",
      question: "How should EV charging and swap-station operations be scheduled and coordinated to meet user and system objectives?",
      notes: {
        opt: "Prescriptive control of charging and swap-station operations (Moghaddam et al., 2017; Sarker et al., 2015).",
        ml: "Deep and multi-agent reinforcement learning for real-time control, with safe reinforcement learning emerging to handle grid constraints (Frendo et al., 2020; Tuchnitz et al., 2021; Liao et al., 2027)."
      }
    },
    {
      id: "demand",
      name: "Charging / swap demand & load forecasting",
      question: "How much charging and battery-swap demand will occur, where and when?",
      notes: {
        ml: "Short-term forecasts of charging load and sessions at station, regional and network level (Wang et al., 2023; Zhu et al., 2019).",
        stat: "Interpretable time-series forecasts and distributions of charging sessions (Amini et al., 2016; Lojowska et al., 2012).",
        sim: "Generates load profiles bottom-up from travel behaviour, demographics and land use; suited to data-poor settings and future scenarios (Dai et al., 2014; Zhang et al., 2020)."
      }
    },
    {
      id: "pricing",
      name: "Pricing, markets, business models & supply chains",
      question: "How should charging and swapping services be priced, traded, monetised and organised along the supply chain (including Battery-as-a-Service)?",
      notes: {
        game: "Models the strategic interaction between operators, aggregators, manufacturers, government and users; battery-swapping business models are over-represented and recent work is dominated by Stackelberg formulations (Hu et al., 2016; Hu et al., 2023; Tang et al., 2027).",
        opt: "Market-facing price-taker or price-maker formulations rather than multi-player games (Gonzalez Vaya and Andersson, 2015; Vagropoulos and Bakirtzis, 2013)."
      }
    },
    {
      id: "environmental",
      name: "Environmental, life-cycle & techno-economic assessment",
      question: "What are the environmental and economic costs and benefits of electrification and of alternative energy-replenishment modes (charging vs swapping)?",
      notes: {
        econ: "Relies on monetary metrics, and has shifted towards end-of-life and system design, including battery recycling and degradation-aware planning of electric bus systems (Borlaug et al., 2020; Onat et al., 2016; Binder et al., 2026; Dindar et al., 2026).",
        sim: "Focuses on life-cycle and operational CO₂ footprints under different electricity mixes (Canals Casals et al., 2016; Hollingsworth et al., 2019)."
      }
    },
    {
      id: "resilience",
      name: "Resilience & reliability",
      question: "How can EVs, charging and swap stations support or withstand disruptions?",
      notes: {
        opt: "One of three small and recent subgroups in this category (Gan et al., 2022; Li et al., 2021a).",
        sim: "One of three small and recent subgroups in this category.",
        ml: "Heterogeneous (all since 2023) and should be interpreted with caution (Fan et al., 2026; Sridharan et al., 2023)."
      }
    }
  ];

  var NO_CATEGORY = "other";

  // --- Deciding criteria (Figure 4, step 3) --------------------------------
  //
  // Each role asks one question. An option either ends in a `result` or asks
  // a follow-up `next` question. A result names one or more method types and
  // the variant of the method the branch points at.

  var CRITERIA = {
    prescriptive: {
      ask: "Is an exact formulation tractable at the required size and non-linearity?",
      hint: "Metaheuristics are used where exact optimisation becomes intractable: large or non-convex routing, siting and dispatch problems. In siting and routing the choice is driven more by problem size and non-linearity than by uncertainty.",
      options: [
        {
          id: "exact",
          label: "Yes, it can be solved exactly",
          sub: "A linear, mixed-integer or convex model of manageable size",
          next: {
            ask: "Does uncertainty (in demand, prices or generation) materially affect the decision?",
            hint: "Recent work increasingly extends exact formulations to uncertainty and multi-stage decisions.",
            options: [
              {
                id: "uncertain",
                label: "Yes, uncertainty matters",
                sub: "The best decision changes with how demand, prices or generation turn out",
                result: {
                  methods: ["opt"],
                  variant: "Robust or stochastic optimisation (e.g. two-stage stochastic, robust, distributionally robust or chance-constrained programming)",
                  specific: ["Stochastic programming", "Two-stage stochastic programming", "Stochastic optimisation", "Robust optimisation", "Distributionally robust optimisation (DRO)", "Chance-constrained programming"]
                }
              },
              {
                id: "certain",
                label: "No, a deterministic model is enough",
                sub: "Inputs can be treated as known",
                result: { methods: ["opt"], variant: "A deterministic formulation (e.g. linear or mixed-integer programming)" }
              }
            ]
          }
        },
        {
          id: "heuristic",
          label: "No, it is too large or non-convex",
          sub: "Exact solvers are too slow, or the problem is non-linear",
          result: { methods: ["meta"], variant: "A metaheuristic or heuristic search (e.g. genetic algorithm, particle swarm, simulated annealing, tabu or large neighbourhood search)" }
        }
      ]
    },
    strategic: {
      ask: "Do operators, utilities, government or users respond to each other's decisions?",
      hint: "Strategic models represent several decision makers, each reacting to the others. Where only one actor decides against a market, the problem is prescriptive.",
      options: [
        {
          id: "interact",
          label: "Yes, they respond to each other",
          sub: "e.g. operator sets prices, users choose stations, the operator anticipates this",
          result: { methods: ["game"], variant: "e.g. Stackelberg (leader-follower) games or network equilibrium models" }
        },
        {
          id: "single",
          label: "No, one actor decides against given market conditions",
          sub: "e.g. an aggregator bidding into a market it cannot move much",
          result: { methods: ["opt"], variant: "A market-facing price-taker or price-maker optimisation rather than a multi-player game" }
        }
      ]
    },
    evaluative: {
      ask: "What outcome is to be assessed?",
      hint: "Evaluative models test how well a given configuration performs rather than identifying the best one.",
      options: [
        {
          id: "performance",
          label: "Operational or physical performance",
          sub: "e.g. voltage, transformer loading, hosting capacity, fleet operation",
          result: { methods: ["sim"], variant: "Scenario or Monte Carlo simulation" }
        },
        {
          id: "waiting",
          label: "Waiting times under random arrivals",
          sub: "e.g. queues at charging or swap stations",
          result: { methods: ["queue"], variant: "Queueing models or stochastic processes (e.g. Markov chains, Poisson arrivals)" }
        },
        {
          id: "costs",
          label: "Costs, benefits or life-cycle impacts",
          sub: "e.g. techno-economic case, levelised cost, CO₂ footprint",
          result: { methods: ["econ"], variant: "Techno-economic, cost-benefit or life-cycle cost assessment" }
        },
        {
          id: "ranking",
          label: "Ranking of sites or options against several criteria",
          sub: "e.g. sustainability criteria, GIS layers",
          result: { methods: ["mcda", "spatial"], variant: "Multi-criteria ranking (e.g. AHP, TOPSIS), typically combined with GIS-based spatial analysis" }
        }
      ]
    },
    predictive: {
      ask: "What data are available?",
      hint: "The choice of predictive method is driven by data availability and the need for interpretability.",
      options: [
        {
          id: "rich",
          label: "Rich historical data",
          sub: "e.g. large records of charging sessions or station load",
          next: {
            ask: "Is the model to forecast, or to control operations in real time?",
            options: [
              {
                id: "forecast",
                label: "Forecast",
                sub: "Predict load or sessions ahead of time",
                result: { methods: ["ml"], variant: "Supervised learning for short-term forecasts of load and sessions at station, regional or network level" }
              },
              {
                id: "control",
                label: "Control in real time",
                sub: "Decide charging or dispatch actions as conditions change",
                result: {
                  methods: ["ml"],
                  variant: "Deep or multi-agent reinforcement learning; safe reinforcement learning where grid constraints apply",
                  specific: ["Reinforcement learning (RL)", "Deep reinforcement learning (DRL)", "Multi-agent reinforcement learning (MARL)", "Q-learning / deep Q-network (DQN)", "Actor-critic (e.g. SAC, A3C)", "Deep deterministic policy gradient (DDPG)", "Proximal policy optimisation (PPO)"]
                }
              }
            ]
          }
        },
        {
          id: "limited",
          label: "Limited data, and interpretability is needed",
          sub: "e.g. a modest time series, results to be explained to decision makers",
          result: { methods: ["stat"], variant: "Interpretable time-series forecasting (e.g. ARIMA) and distributions of charging sessions" }
        },
        {
          id: "none",
          label: "No usage data, or future scenarios",
          sub: "e.g. a new market, or demand under a future fleet",
          result: { methods: ["sim"], variant: "Bottom-up simulation of load profiles from travel behaviour, demographics and land use" }
        }
      ]
    },
    explanatory: {
      ask: "Are you explaining individual choices or population-level drivers?",
      hint: "Discrete choice uses stated or revealed choices of individuals; statistical and econometric studies use observed, aggregate behaviour.",
      options: [
        {
          id: "individual",
          label: "Individual trade-offs",
          sub: "e.g. willingness to pay, preferences between charging options",
          result: { methods: ["dc"], variant: "Discrete choice models (e.g. multinomial, mixed or latent class logit) from stated or revealed preferences" }
        },
        {
          id: "population",
          label: "Population-level drivers and policy",
          sub: "e.g. which incentives raise adoption across regions",
          result: { methods: ["stat"], variant: "Regression and econometric analysis of observed behaviour" }
        }
      ]
    }
  };

  // --- The review's articles -----------------------------------------------
  //
  // Loaded once. Each article is unpacked into an object whose role is held
  // as a set: its primary role, or every tied role for a Mixed article. The
  // secondary roles are kept apart so they can be counted on request.

  var D = null;

  function unpack(payload) {
    var methodIds = payload.methods;
    var catIds = payload.categories;
    var roleIds = ROLE_IDS;

    var articles = payload.articles.map(function (row) {
      var role = row[8];
      var others = row[9].map(function (i) { return roleIds[i]; });
      var roles = role >= 0 ? [roleIds[role]] : role === -1 ? others.slice() : [];
      return {
        title: row[0],
        year: row[1],
        doi: row[2],
        authors: row[3],
        source: row[4],
        cited: row[5],
        cat: catIds[row[6]],
        methods: row[7].map(function (i) { return methodIds[i]; }),
        primary: role >= 0 ? roleIds[role] : role === -1 ? "mixed" : "unclassified",
        roles: roles,
        secondary: role >= 0 ? others : [],
        specific: row[10]
      };
    });

    var cues = payload.cues.map(function (c) {
      return { role: roleIds[c[0]], cue: c[1], weight: c[2], articles: c[3] };
    });

    payload.roles.forEach(function (r, i) {
      ROLES[roleIds[i]].definition = r.definition;
    });

    return {
      articles: articles,
      cues: cues,
      settings: payload.roleSettings || {},
      specific: payload.specific.map(function (s) {
        return { name: s[0], method: methodIds[s[1]] };
      }),
      liftTable: methodRoleLift(articles)
    };
  }

  /* Method type x primary role lift over all articles, as on the workbook's
     'Method x role' sheet: count x total / (method total x role total). */
  function methodRoleLift(articles) {
    var total = articles.length;
    var byMethod = {}, byRole = {}, both = {};
    articles.forEach(function (a) {
      byRole[a.primary] = (byRole[a.primary] || 0) + 1;
      a.methods.forEach(function (m) {
        byMethod[m] = (byMethod[m] || 0) + 1;
        var key = m + "|" + a.primary;
        both[key] = (both[key] || 0) + 1;
      });
    });
    return function (method, role) {
      var n = both[method + "|" + role] || 0;
      return {
        count: n,
        methodTotal: byMethod[method] || 0,
        share: byMethod[method] ? n / byMethod[method] : 0,
        lift: byMethod[method] && byRole[role] ? (n * total) / (byMethod[method] * byRole[role]) : 0
      };
    };
  }

  function hasRole(article, role, withSecondary) {
    return article.roles.indexOf(role) >= 0 ||
      (withSecondary && article.secondary.indexOf(role) >= 0);
  }

  function inCategory(cat) {
    return D.articles.filter(function (a) {
      return !cat || a.cat === cat.id;
    });
  }

  function inCategoryRole(cat, role, withSecondary) {
    return inCategory(cat).filter(function (a) {
      return !role || hasRole(a, role, withSecondary);
    });
  }

  function usesAny(article, methods) {
    for (var i = 0; i < methods.length; i++) {
      if (article.methods.indexOf(methods[i]) >= 0) {
        return true;
      }
    }
    return false;
  }

  /* Method type shares within a set of articles, largest first. */
  function methodShares(articles) {
    var counts = {};
    articles.forEach(function (a) {
      a.methods.forEach(function (m) {
        counts[m] = (counts[m] || 0) + 1;
      });
    });
    return Object.keys(counts)
      .map(function (m) {
        return { id: m, count: counts[m], share: counts[m] / articles.length };
      })
      .sort(function (x, y) { return y.count - x.count; });
  }

  function roleShares(articles) {
    return ROLE_IDS.map(function (r) {
      var n = articles.filter(function (a) { return hasRole(a, r, false); }).length;
      return { id: r, count: n, share: articles.length ? n / articles.length : 0 };
    });
  }

  function leading(cat) {
    return methodShares(inCategory(cat)).filter(function (m) {
      return m.share >= THRESHOLD;
    });
  }

  function typicalRoles(cat) {
    return roleShares(inCategory(cat))
      .filter(function (r) { return r.share >= THRESHOLD; })
      .sort(function (x, y) { return y.count - x.count; })
      .map(function (r) { return r.id; });
  }

  /* Every method type a criterion option can end in. */
  function optionMethods(opt) {
    if (opt.result) {
      return opt.result.methods;
    }
    var all = [];
    opt.next.options.forEach(function (o) {
      optionMethods(o).forEach(function (m) {
        if (all.indexOf(m) < 0) {
          all.push(m);
        }
      });
    });
    return all;
  }

  // --- Scoring a description with the role cues ----------------------------
  //
  // The rule the workbook applies to every article: each cue found (case-
  // insensitive, partial words match) adds its weight to its role; the top
  // score is the primary role, a tie is Mixed, and another role is secondary
  // when it reaches both the minimum score and a share of the primary.

  function scoreText(textValue) {
    var lower = String(textValue || "").toLowerCase();
    var scores = {}, hits = {};
    ROLE_IDS.forEach(function (r) {
      scores[r] = 0;
      hits[r] = [];
    });
    if (!lower.trim()) {
      return null;
    }
    D.cues.forEach(function (c) {
      if (lower.indexOf(c.cue) >= 0) {
        scores[c.role] += c.weight;
        hits[c.role].push(c.cue);
      }
    });
    var top = Math.max.apply(null, ROLE_IDS.map(function (r) { return scores[r]; }));
    var leaders = ROLE_IDS.filter(function (r) { return top > 0 && scores[r] === top; });
    var minScore = D.settings.secondaryMin || 2;
    var minShare = D.settings.secondaryShare || 0.5;
    var secondary = leaders.length === 1
      ? ROLE_IDS.filter(function (r) {
          return r !== leaders[0] && scores[r] >= minScore && scores[r] >= minShare * top;
        })
      : [];
    return { scores: scores, hits: hits, top: top, leaders: leaders, secondary: secondary };
  }

  // --- Small helpers -------------------------------------------------------

  function category(id) {
    for (var i = 0; i < CATEGORIES.length; i++) {
      if (CATEGORIES[i].id === id) {
        return CATEGORIES[i];
      }
    }
    return null;
  }

  function option(question, id) {
    for (var i = 0; i < question.options.length; i++) {
      if (question.options[i].id === id) {
        return question.options[i];
      }
    }
    return null;
  }

  function fmt(n) {
    return n.toLocaleString("en-GB");
  }

  function pct(share) {
    return Math.round(share * 100) + "%";
  }

  function methodList(ids) {
    return ids.map(function (m) { return METHODS[m].name; }).join(" and ");
  }

  // --- State ---------------------------------------------------------------
  //
  // The path is [category, role, answer, answer, ...]. Walking it from the
  // start both validates it and collects what each step needs to draw, so a
  // hand-edited or stale hash simply stops at the last step that made sense.

  var revealResult = false;

  // The explorer's filters. They reset whenever the result changes.
  var explore = null;
  var exploreKey = "";

  function readPath() {
    var raw = window.location.hash.replace(/^#/, "");
    return raw ? raw.split("/").map(decodeURIComponent) : [];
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
    var state = { steps: [], current: null, result: null, cat: null, role: null };

    var catId = path[0];
    var cat = catId === NO_CATEGORY ? null : category(catId);
    if (!catId || (!cat && catId !== NO_CATEGORY)) {
      state.current = { kind: "category" };
      return state;
    }
    state.cat = cat;
    state.steps.push({
      label: "Research question",
      answer: cat ? cat.name : "None of these categories fits"
    });

    var roleId = path[1];
    if (!roleId || !ROLES[roleId]) {
      state.current = { kind: "role" };
      return state;
    }
    state.role = roleId;
    state.steps.push({ label: "Role of the model", answer: ROLES[roleId].name });

    var question = CRITERIA[roleId];
    for (var i = 2; ; i++) {
      var picked = path[i] ? option(question, path[i]) : null;
      if (!picked) {
        state.current = { kind: "criterion", question: question };
        return state;
      }
      state.steps.push({ label: question.ask, answer: picked.label });
      if (picked.result) {
        state.result = picked.result;
        return state;
      }
      question = picked.next;
    }
  }

  // --- Drawing: shared pieces ----------------------------------------------

  function trail(steps) {
    return steps
      .map(function (step, index) {
        return (
          "<li>" +
          '<div class="ap-ms-trail-text"><span class="ap-ms-trail-q">' + esc(step.label) +
          '</span><span class="ap-ms-trail-a">' + esc(step.answer) + "</span></div>" +
          '<button type="button" class="ap-ms-change" data-back="' + index + '">Change</button>' +
          "</li>"
        );
      })
      .join("");
  }

  function optionButton(id, title, sub, extra) {
    extra = extra || {};
    return (
      '<button type="button" class="ap-ms-option' + (extra.cls ? " " + extra.cls : "") +
      '" data-pick="' + esc(id) + '">' +
      (extra.icon ? '<i class="bi ' + extra.icon + ' ap-ms-option-icon"></i>' : "") +
      '<span class="ap-ms-option-body"><span class="ap-ms-option-title">' + esc(title) +
      (extra.badge ? ' <span class="ap-pill ' + (extra.badgeCls == null ? "is-info" : extra.badgeCls) + '">' + esc(extra.badge) + "</span>" : "") +
      "</span>" +
      (sub ? '<span class="ap-ms-option-sub">' + esc(sub) + "</span>" : "") +
      (extra.meta ? '<span class="ap-ms-option-meta">' + extra.meta + "</span>" : "") +
      (extra.after || "") +
      '</span><i class="bi bi-chevron-right ap-ms-option-go"></i></button>'
    );
  }

  function stepHead(number, title, hint) {
    return (
      '<p class="ap-eyebrow mb-1">Step ' + number + "</p>" +
      '<h2 class="ap-ms-ask">' + esc(title) + "</h2>" +
      (hint ? '<p class="ap-hint">' + hint + "</p>" : "")
    );
  }

  /* Horizontal share bars. `rows` are {label, share, count, on}. */
  function bars(title, total, rows, foot) {
    return (
      '<div class="ap-ms-panel">' +
      '<p class="ap-ms-panel-title">' + esc(title) + " <span>" + fmt(total) + " articles</span></p>" +
      rows.map(function (r) {
        return (
          '<div class="ap-ms-bar' + (r.on ? " is-on" : "") + (r.dim ? " is-dim" : "") + '">' +
          '<span class="ap-ms-bar-name">' + esc(r.label) + "</span>" +
          '<span class="ap-ms-bar-track"><span class="ap-ms-bar-fill" style="width:' +
          Math.max(0.5, r.share * 100).toFixed(1) + '%"></span></span>' +
          '<span class="ap-ms-bar-value" title="' + fmt(r.count) + ' articles">' + pct(r.share) + "</span></div>"
        );
      }).join("") +
      (foot ? '<p class="ap-ms-panel-foot">' + foot + "</p>" : "") +
      "</div>"
    );
  }

  function cueChips(role, limit) {
    return D.cues
      .filter(function (c) { return c.role === role && c.weight >= 2; })
      .sort(function (x, y) { return y.articles - x.articles; })
      .slice(0, limit)
      .map(function (c) { return '<span class="ap-ms-chip">' + esc(c.cue) + "</span>"; })
      .join("");
  }

  // --- Drawing: the steps --------------------------------------------------

  function drawCategory() {
    return (
      stepHead(1, "What is your research question about?",
        "Pick the category whose guiding question is closest to yours. Battery swapping is not a category of its own: it runs through several of them.") +
      '<div class="ap-ms-options">' +
      CATEGORIES.map(function (cat) {
        var roles = typicalRoles(cat).map(function (r) { return ROLES[r].name.toLowerCase(); });
        return optionButton(cat.id, cat.name, cat.question, {
          meta: fmt(inCategory(cat).length) + " articles &middot; " +
            leading(cat).map(function (m) {
              return esc(METHODS[m.id].name) + " " + pct(m.share);
            }).join(" &middot; ") +
            '<br>Mostly ' + esc(roles.join(" or ")) + " models"
        });
      }).join("") +
      optionButton(NO_CATEGORY, "None of these fits", "Go straight to the role of the model, without a category to narrow the choice", { cls: "is-quiet" }) +
      "</div>"
    );
  }

  function drawRole(cat) {
    var arts = inCategory(cat);
    var shares = roleShares(arts);
    var typical = cat ? typicalRoles(cat) : [];
    var ordered = typical.concat(ROLE_IDS.filter(function (r) {
      return typical.indexOf(r) < 0;
    }));
    var shareOf = {};
    shares.forEach(function (s) { shareOf[s.id] = s; });

    var hint = cat
      ? "Roles marked typical are taken by at least 20% of this category&rsquo;s articles in the review&rsquo;s keyword-based role classification. The others remain open if your study is unusual."
      : "Without a category, every role is open.";

    var context = cat
      ? '<div class="ap-ms-panels">' +
        bars("Leading method types in this category", arts.length,
          leading(cat).map(function (m) {
            return { label: METHODS[m.id].name, share: m.share, count: m.count };
          }),
          "Share of the category&rsquo;s articles using each method type (types used by at least 20%). An article can use several.") +
        bars("Model roles in this category", arts.length,
          shares.slice().sort(function (x, y) { return y.count - x.count; }).map(function (s) {
            return { label: ROLES[s.id].name, share: s.share, count: s.count, dim: s.share < THRESHOLD };
          }),
          "Articles whose primary or tied role this is.") +
        "</div>"
      : "";

    return (
      context +
      stepHead(2, "What role is the model to play?", hint) +
      describeBox() +
      '<div class="ap-ms-options">' +
      ordered.map(function (id) {
        var role = ROLES[id];
        var isTypical = typical.indexOf(id) >= 0;
        var s = shareOf[id];
        return optionButton(id, role.name, role.definition || role.short, {
          icon: role.icon,
          badge: cat ? (isTypical ? "Typical · " : "") + pct(s.share) + " of articles" : fmt(s.count) + " articles",
          badgeCls: isTypical ? "is-info" : "",
          meta: "e.g. " + esc(role.eg),
          after: '<span class="ap-ms-chips" aria-label="Keyword cues">' + cueChips(id, 6) + "</span>",
          cls: cat && !isTypical ? "is-quiet" : ""
        });
      }).join("") +
      "</div>"
    );
  }

  /* "Not sure?" - score the user's own words with the review's role cues. */
  function describeBox() {
    return (
      '<details class="ap-ms-describe" id="msDescribe">' +
      '<summary><i class="bi bi-magic"></i> Not sure? Describe your study and match it against the role keywords</summary>' +
      '<p class="ap-hint mt-2">Paste an aim, abstract or a few sentences. Each phrase is checked against the ' +
      D.cues.length + ' weighted keyword cues the review used to assign a role to every article, the same way.</p>' +
      '<textarea class="form-control" id="msDescribeText" rows="4" placeholder="e.g. We formulate a mixed-integer linear programming model to minimise the total cost of locating battery swap stations&hellip;"></textarea>' +
      '<div id="msDescribeOut" class="mt-3"></div>' +
      "</details>"
    );
  }

  function drawScore(result) {
    if (!result) {
      return "";
    }
    if (!result.top) {
      return '<p class="ap-hint mb-0">No role keywords found yet. Try naming the technique, the objective or the data you will use.</p>';
    }
    var rows = ROLE_IDS.map(function (r) {
      return {
        label: ROLES[r].name,
        share: result.scores[r] / result.top,
        count: result.scores[r],
        on: result.leaders.indexOf(r) >= 0
      };
    }).sort(function (x, y) { return y.count - x.count; });

    var verdict = result.leaders.length === 1
      ? "Suggested role: <strong>" + esc(ROLES[result.leaders[0]].name) + "</strong>" +
        (result.secondary.length
          ? ", with a secondary " + esc(result.secondary.map(function (r) { return ROLES[r].name.toLowerCase(); }).join(" and ")) + " role"
          : "")
      : "Tied between " + esc(result.leaders.map(function (r) { return ROLES[r].name.toLowerCase(); }).join(" and ")) + ": the review would classify this as Mixed";

    return (
      '<div class="ap-ms-score">' +
      rows.map(function (r) {
        return (
          '<div class="ap-ms-bar' + (r.on ? " is-on" : "") + '">' +
          '<span class="ap-ms-bar-name">' + esc(r.label) + "</span>" +
          '<span class="ap-ms-bar-track"><span class="ap-ms-bar-fill" style="width:' + (r.share * 100).toFixed(1) + '%"></span></span>' +
          '<span class="ap-ms-bar-value">' + r.count + "</span></div>"
        );
      }).join("") +
      '<p class="mt-2 mb-2">' + verdict + ".</p>" +
      ROLE_IDS.filter(function (r) { return result.hits[r].length; }).map(function (r) {
        return '<p class="ap-ms-hits"><span>' + esc(ROLES[r].name) + "</span>" +
          result.hits[r].map(function (h) { return '<span class="ap-ms-chip">' + esc(h) + "</span>"; }).join("") + "</p>";
      }).join("") +
      '<div class="d-flex flex-wrap gap-2 mt-2">' +
      result.leaders.map(function (r) {
        return '<button type="button" class="btn btn-sm btn-primary" data-pick="' + r + '">Use ' + esc(ROLES[r].name.toLowerCase()) + "</button>";
      }).join("") +
      "</div></div>"
    );
  }

  function drawCriterion(state, question, number) {
    var pool = inCategoryRole(state.cat, state.role, false);
    var where = (state.cat ? "this category&rsquo;s " : "") + esc(ROLES[state.role].name.toLowerCase()) + " articles";
    return (
      stepHead(number, question.ask, question.hint ? esc(question.hint) : "") +
      '<div class="ap-ms-options">' +
      question.options.map(function (opt) {
        var methods = optionMethods(opt);
        var n = pool.filter(function (a) { return usesAny(a, methods); }).length;
        return optionButton(opt.id, opt.label, opt.sub, {
          meta: esc(methodList(methods)) + " &middot; " + fmt(n) + " of " + fmt(pool.length) + " " + where +
            (pool.length ? " (" + pct(n / pool.length) + ")" : "")
        });
      }).join("") +
      "</div>"
    );
  }

  // --- Drawing: the result -------------------------------------------------

  function drawResult(state) {
    var cat = state.cat;
    var result = state.result;
    var role = state.role;
    var pool = inCategoryRole(cat, role, false);
    var shares = methodShares(pool);
    var shareOf = {};
    shares.forEach(function (s) { shareOf[s.id] = s; });
    var catShares = {};
    methodShares(inCategory(cat)).forEach(function (s) { catShares[s.id] = s; });
    var roleName = ROLES[role].name.toLowerCase();
    var poolLabel = (cat ? cat.name.toLowerCase() + " " : "") + roleName + " articles";

    var cards = result.methods.map(function (id) {
      var m = METHODS[id];
      var here = shareOf[id] || { count: 0, share: 0 };
      var inCat = catShares[id] || { count: 0, share: 0 };
      var align = D.liftTable(id, role);

      var fit;
      if (here.share >= THRESHOLD) {
        fit = '<p class="ap-ms-fit is-good"><i class="bi bi-check-circle"></i><span>Well aligned: used by <strong>' +
          pct(here.share) + "</strong> (" + fmt(here.count) + " of " + fmt(pool.length) + ") of " + esc(poolLabel) + ".</span></p>";
      } else if (here.count) {
        fit = '<p class="ap-ms-fit is-warn"><i class="bi bi-exclamation-circle"></i><span>Used by only ' +
          pct(here.share) + " (" + fmt(here.count) + " of " + fmt(pool.length) + ") of " + esc(poolLabel) +
          ". It may be niche but well-suited: check the articles below for close precedents, and compare the leading method types.</span></p>";
      } else {
        fit = '<p class="ap-ms-fit is-warn"><i class="bi bi-exclamation-circle"></i><span>No ' + esc(poolLabel) +
          " in the review use this method type. Consider the leading method types below, or treat this as a methodological gap.</span></p>";
      }

      var stats =
        '<dl class="ap-ms-stats">' +
        (cat ? "<div><dt>In this category</dt><dd>" + pct(inCat.share) + "<small>of all " + fmt(inCategory(cat).length) + " articles</small></dd></div>" : "") +
        "<div><dt>With this role</dt><dd>" + pct(here.share) + "<small>of " + fmt(pool.length) + " " + esc(roleName) + " articles" + (cat ? " here" : "") + "</small></dd></div>" +
        "<div><dt>Method × role</dt><dd>" + pct(align.share) + "<small>of " + fmt(align.methodTotal) + " " + esc(m.name) + " articles are " + esc(roleName) +
        " (lift " + align.lift.toFixed(1) + ")</small></dd></div>" +
        "</dl>";

      return (
        '<div class="ap-ms-method">' +
        "<h3>" + esc(m.name) + "</h3>" +
        '<p class="ap-ms-method-about">' + esc(m.about) + "</p>" +
        fit + stats +
        (cat && cat.notes[id]
          ? '<p class="ap-ms-note"><strong>What the subgroup looks like.</strong> ' + esc(cat.notes[id]) + "</p>"
          : "") +
        "</div>"
      );
    }).join("");

    var typical = cat ? typicalRoles(cat) : [];
    var roleWarn =
      cat && typical.indexOf(role) < 0
        ? '<div class="alert alert-warning d-flex gap-2 mb-3"><i class="bi bi-info-circle"></i><span>Only ' +
          pct(pool.length / inCategory(cat).length) + " of this category&rsquo;s articles are " + esc(roleName) +
          " (typically " + esc(typical.map(function (r) { return ROLES[r].name.toLowerCase(); }).join(" or ")) +
          "), so the evidence below is thin.</span></div>"
        : "";

    var others = shares.filter(function (s) {
      return result.methods.indexOf(s.id) < 0 && s.share >= THRESHOLD;
    });

    var alternatives = others.length
      ? '<h3 class="ap-out-title mt-4">Other method types often used for this question and role</h3>' +
        '<ul class="ap-ms-alts">' +
        others.map(function (s) {
          return (
            "<li><strong>" + esc(METHODS[s.id].name) + "</strong> (" + pct(s.share) + ")" +
            (cat && cat.notes[s.id] ? " &mdash; " + esc(cat.notes[s.id]) : " &mdash; " + esc(METHODS[s.id].about)) +
            "</li>"
          );
        }).join("") +
        "</ul>" +
        '<p class="ap-hint">Articles often combine method types: coupling, such as simulation with optimisation, is a growing trend.</p>'
      : "";

    return (
      '<div class="card mb-4 ap-ms-result">' +
      '<div class="card-header d-flex align-items-center justify-content-between gap-2">' +
      '<span class="card-title d-flex align-items-center gap-2"><i class="bi bi-check2-circle text-body-secondary"></i> Suggested method type</span>' +
      '<span class="ap-eyebrow">' + esc(ROLES[role].name) + " model</span></div>" +
      '<div class="card-body">' +
      roleWarn +
      cards +
      (result.variant ? '<p class="ap-ms-variant"><span>Typical form</span>' + esc(result.variant) + "</p>" : "") +
      (pool.length
        ? '<div class="mt-4">' + bars("Method types used by " + poolLabel, pool.length,
            shares.filter(function (s) { return s.share >= 0.03 || result.methods.indexOf(s.id) >= 0; }).map(function (s) {
              return { label: METHODS[s.id].name, share: s.share, count: s.count, on: result.methods.indexOf(s.id) >= 0, dim: s.share < THRESHOLD };
            }),
            "Articles whose primary or tied role is " + esc(roleName) + ". Types used by fewer than 3% are left out; an article can use several.") + "</div>"
        : "") +
      alternatives +
      '<h3 class="ap-out-title mt-4">Before you finalise the choice</h3>' +
      '<ul class="ap-ms-alts">' +
      "<li>Treat uncertainty explicitly where it affects the decision: robust or stochastic optimisation, Monte Carlo simulation, or uncertainty quantification in machine learning.</li>" +
      "<li>Consider coupling methods, such as simulation with optimisation or queueing with reinforcement learning.</li>" +
      "<li>Check problem size, data availability and the need for interpretability.</li>" +
      "</ul>" +
      '<p class="ap-hint mb-0">This reflects how methods are applied in the reviewed literature: which are typically used for a given purpose, not which is necessarily best for a particular study.</p>' +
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
    var wanted = state.result.specific || [];
    explore = {
      cat: state.cat,
      role: state.role,
      method: state.result.methods.length === 1 ? state.result.methods[0] : "any:" + state.result.methods.join(","),
      suggested: state.result.methods,
      roleScope: "role",
      since: 0,
      specific: wanted.slice(),
      sort: "cited",
      shown: PAGE_SIZE,
      allSpecific: false
    };
  }

  function exploreMethods() {
    if (explore.method === "all") {
      return null;
    }
    if (explore.method.indexOf("any:") === 0) {
      return explore.method.slice(4).split(",");
    }
    return [explore.method];
  }

  /* Articles matching every filter except the specific-method one, so the
     specific-method counts show what each choice would leave. */
  function explorePool() {
    var methods = exploreMethods();
    return inCategory(explore.cat).filter(function (a) {
      if (explore.roleScope !== "any" && !hasRole(a, explore.role, explore.roleScope === "secondary")) {
        return false;
      }
      if (methods && !usesAny(a, methods)) {
        return false;
      }
      return !explore.since || a.year >= explore.since;
    });
  }

  function specificIndexByName(name) {
    for (var i = 0; i < D.specific.length; i++) {
      if (D.specific[i].name === name) {
        return i;
      }
    }
    return -1;
  }

  function drawExplore() {
    var host = document.getElementById("msExplore");
    if (!host) {
      return;
    }
    var pool = explorePool();
    var methods = exploreMethods();

    // Specific methods named in the pool, restricted to the chosen types.
    var counts = {};
    pool.forEach(function (a) {
      a.specific.forEach(function (i) {
        if (!methods || methods.indexOf(D.specific[i].method) >= 0) {
          counts[i] = (counts[i] || 0) + 1;
        }
      });
    });
    var specificRows = Object.keys(counts)
      .map(function (i) { return { i: Number(i), n: counts[i] }; })
      .sort(function (x, y) { return y.n - x.n; });

    var selected = explore.specific.map(specificIndexByName).filter(function (i) { return i >= 0; });
    var list = selected.length
      ? pool.filter(function (a) {
          for (var k = 0; k < selected.length; k++) {
            if (a.specific.indexOf(selected[k]) >= 0) {
              return true;
            }
          }
          return false;
        })
      : pool;

    list = list.slice().sort(explore.sort === "recent"
      ? function (x, y) { return y.year - x.year || y.cited - x.cited; }
      : function (x, y) { return y.cited - x.cited || y.year - x.year; });

    var shownSpecific = explore.allSpecific ? specificRows : specificRows.slice(0, 18);
    // Keep a selected chip visible even when it falls outside the top list.
    selected.forEach(function (i) {
      if (!shownSpecific.some(function (r) { return r.i === i; })) {
        shownSpecific.push({ i: i, n: counts[i] || 0 });
      }
    });

    var methodOptions =
      (explore.suggested.length > 1
        ? '<option value="any:' + explore.suggested.join(",") + '">' + esc(methodList(explore.suggested)) + "</option>"
        : "") +
      Object.keys(METHODS).map(function (m) {
        return '<option value="' + m + '">' + esc(METHODS[m].name) +
          (explore.suggested.indexOf(m) >= 0 ? " (suggested)" : "") + "</option>";
      }).join("") +
      '<option value="all">All method types</option>';

    var roleName = ROLES[explore.role].name.toLowerCase();

    host.innerHTML =
      '<div class="card-header d-flex align-items-center justify-content-between gap-2">' +
      '<span class="card-title d-flex align-items-center gap-2"><i class="bi bi-search text-body-secondary"></i> Specific methods and articles</span>' +
      '<button type="button" class="btn btn-sm btn-secondary" data-x="csv"><i class="bi bi-download"></i> CSV</button>' +
      "</div>" +
      '<div class="card-body">' +
      '<p class="ap-hint">The specific techniques named in matching articles, from the review&rsquo;s method terms lookup. Pick one or more to see the articles that use them.</p>' +
      '<div class="ap-ms-filters">' +
      '<label>Method type<select class="form-select form-select-sm" data-x="method">' + methodOptions + "</select></label>" +
      '<label>Role<select class="form-select form-select-sm" data-x="roleScope">' +
      '<option value="role">' + esc(ROLES[explore.role].name) + " (primary or tied)</option>" +
      '<option value="secondary">' + esc(ROLES[explore.role].name) + " incl. secondary</option>" +
      '<option value="any">Any role</option></select></label>' +
      '<label>Published<select class="form-select form-select-sm" data-x="since">' +
      '<option value="0">Any year</option><option value="2020">2020 or later</option>' +
      '<option value="2023">2023 or later</option><option value="2025">2025 or later</option></select></label>' +
      "</div>" +
      '<p class="ap-ms-pool">' + fmt(pool.length) + " articles in " +
      esc(explore.cat ? explore.cat.name.toLowerCase() : "all categories") +
      (explore.roleScope === "any" ? "" : " with a " + esc(roleName) + " role") +
      (methods ? " using " + esc(methodList(methods)) : "") + "</p>" +
      (shownSpecific.length
        ? '<div class="ap-ms-specific">' +
          shownSpecific.map(function (r) {
            var on = selected.indexOf(r.i) >= 0;
            return '<button type="button" class="ap-ms-tag' + (on ? " is-on" : "") + '" data-specific="' + esc(D.specific[r.i].name) + '" aria-pressed="' + on + '">' +
              esc(D.specific[r.i].name) + " <span>" + fmt(r.n) + "</span></button>";
          }).join("") +
          (specificRows.length > 18
            ? '<button type="button" class="ap-ms-more-link" data-x="allSpecific">' +
              (explore.allSpecific ? "Show fewer" : "Show all " + specificRows.length) + "</button>"
            : "") +
          (selected.length ? '<button type="button" class="ap-ms-more-link" data-x="clearSpecific">Clear</button>' : "") +
          "</div>"
        : '<p class="ap-hint">No specific methods named.</p>') +
      '<div class="d-flex align-items-center justify-content-between gap-2 mt-4 mb-2">' +
      '<h3 class="ap-out-title mb-0">' + fmt(list.length) + " article" + (list.length === 1 ? "" : "s") +
      (selected.length > 2
        ? " naming any of the " + selected.length + " selected methods"
        : selected.length
          ? " naming " + esc(selected.map(function (i) { return D.specific[i].name; }).join(" or "))
          : "") + "</h3>" +
      '<select class="form-select form-select-sm w-auto" data-x="sort"><option value="cited">Most cited</option><option value="recent">Most recent</option></select>' +
      "</div>" +
      '<ol class="ap-ms-articles">' +
      list.slice(0, explore.shown).map(function (a) { return articleItem(a, selected); }).join("") +
      "</ol>" +
      (list.length > explore.shown
        ? '<button type="button" class="btn btn-sm btn-secondary mt-2" data-x="more">Show ' +
          Math.min(PAGE_SIZE, list.length - explore.shown) + " more</button>"
        : "") +
      '<p class="ap-hint mt-3 mb-0">Citation counts as recorded on 11 December 2026; articles dated 2027 are early-access publications.</p>' +
      "</div>";

    host.querySelector('[data-x="method"]').value = explore.method;
    host.querySelector('[data-x="roleScope"]').value = explore.roleScope;
    host.querySelector('[data-x="since"]').value = String(explore.since);
    host.querySelector('[data-x="sort"]').value = explore.sort;
    host._list = list;
  }

  function roleLabel(a) {
    if (a.primary === "mixed") {
      return "Mixed: " + a.roles.map(function (r) { return ROLES[r].name.toLowerCase(); }).join(", ");
    }
    if (a.primary === "unclassified") {
      return "Unclassified";
    }
    return ROLES[a.primary].name + (a.secondary.length
      ? " + " + a.secondary.map(function (r) { return ROLES[r].name.toLowerCase(); }).join(", ")
      : "");
  }

  function articleItem(a, selected) {
    var title = esc(a.title);
    var link = a.doi
      ? '<a href="https://doi.org/' + esc(a.doi) + '" target="_blank" rel="noopener">' + title + "</a>"
      : title;
    return (
      "<li>" +
      '<p class="ap-ms-art-title">' + link + "</p>" +
      '<p class="ap-ms-art-meta">' + esc(a.authors) + (a.year ? " (" + a.year + ")" : "") +
      (a.source ? " &middot; <em>" + esc(a.source) + "</em>" : "") +
      " &middot; " + fmt(a.cited) + " citation" + (a.cited === 1 ? "" : "s") + "</p>" +
      '<p class="ap-ms-art-tags">' +
      '<span class="ap-ms-chip is-role">' + esc(roleLabel(a)) + "</span>" +
      a.methods.map(function (m) { return '<span class="ap-ms-chip is-type">' + esc(METHODS[m].name) + "</span>"; }).join("") +
      a.specific.map(function (i) {
        return '<span class="ap-ms-chip' + (selected.indexOf(i) >= 0 ? " is-on" : "") + '">' + esc(D.specific[i].name) + "</span>";
      }).join("") +
      "</p></li>"
    );
  }

  function csvCell(value) {
    var s = String(value == null ? "" : value);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function downloadCsv(list) {
    var header = ["Title", "Authors", "Year", "Source", "Citations", "DOI", "Category", "Model role", "Method types", "Specific methods"];
    var lines = [header.join(",")].concat(list.map(function (a) {
      var cat = category(a.cat);
      return [
        a.title, a.authors, a.year, a.source, a.cited, a.doi,
        cat ? cat.name : a.cat, roleLabel(a),
        a.methods.map(function (m) { return METHODS[m].name; }).join("; "),
        a.specific.map(function (i) { return D.specific[i].name; }).join("; ")
      ].map(csvCell).join(",");
    }));
    E.download("method-selection-articles.csv", "﻿" + lines.join("\r\n"), "text/csv");
  }

  function bindExplore() {
    var host = document.getElementById("msExplore");
    if (!host || host._bound) {
      return;
    }
    host._bound = true;

    host.addEventListener("change", function (event) {
      var key = event.target.getAttribute("data-x");
      if (!key) {
        return;
      }
      var value = event.target.value;
      explore[key] = key === "since" ? Number(value) : value;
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
        var name = tag.getAttribute("data-specific");
        var at = explore.specific.indexOf(name);
        if (at >= 0) {
          explore.specific.splice(at, 1);
        } else {
          explore.specific.push(name);
        }
        explore.shown = PAGE_SIZE;
        drawExplore();
      } else if (action) {
        var x = action.getAttribute("data-x");
        if (x === "more") {
          explore.shown += PAGE_SIZE;
        } else if (x === "allSpecific") {
          explore.allSpecific = !explore.allSpecific;
        } else if (x === "clearSpecific") {
          explore.specific = [];
        } else if (x === "csv") {
          downloadCsv(host._list || []);
          return;
        }
        drawExplore();
      }
    });
  }

  // --- Render --------------------------------------------------------------

  function render() {
    var path = readPath();
    var state = walk(path);
    var stepHost = document.getElementById("msStep");
    var resultHost = document.getElementById("msResult");

    document.getElementById("msTrail").innerHTML = trail(state.steps);
    document.getElementById("msRestart").hidden = state.steps.length === 0;

    if (state.result) {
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
      var kind = state.current.kind;
      stepHost.innerHTML =
        kind === "category" ? drawCategory()
        : kind === "role" ? drawRole(state.cat)
        : drawCriterion(state, state.current.question, state.steps.length + 1);
    }
    revealResult = false;
  }

  // --- Wiring --------------------------------------------------------------

  function bind() {
    var card = document.getElementById("msStep").closest(".card");

    card.addEventListener("click", function (event) {
      var pick = event.target.closest("[data-pick]");
      var back = event.target.closest("[data-back]");
      // Only keep the answers that were valid, so a stale hash cannot linger.
      var path = readPath();
      path = path.slice(0, walk(path).steps.length);
      if (pick) {
        path.push(pick.getAttribute("data-pick"));
        revealResult = true;
        writePath(path);
      } else if (back) {
        writePath(path.slice(0, Number(back.getAttribute("data-back"))));
        card.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });

    card.addEventListener("input", function (event) {
      if (event.target.id === "msDescribeText") {
        document.getElementById("msDescribeOut").innerHTML = drawScore(scoreText(event.target.value));
      }
    });

    document.getElementById("msRestart").addEventListener("click", function () {
      writePath([]);
    });

    window.addEventListener("hashchange", render);
    window.addEventListener("popstate", render);
  }

  E.boot("methods.html", function () {
    var stepHost = document.getElementById("msStep");
    stepHost.innerHTML = '<p class="ap-hint mb-0"><span class="spinner-border spinner-border-sm me-2"></span>Loading the review&rsquo;s 7,271 articles&hellip;</p>';
    return E.fetchJson(DATA_URL).then(function (payload) {
      D = unpack(payload);
      bind();
      render();
    });
  });
})();
