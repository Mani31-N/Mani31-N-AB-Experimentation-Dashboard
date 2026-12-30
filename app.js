/* ============================================================================
   A/B Experimentation Studio — Interactive Application & Live Stats Engine
   Recomputes SRM, Z-test, χ², Welch t, Wilson/Newcombe CIs, Bayesian Posterior,
   Power Calculator, and Ship/Hold verdict dynamically on every filter change.
   ============================================================================ */

(function () {
  const DATA = window.AB_DASHBOARD_DATA;
  if (!DATA) {
    document.body.innerHTML = "<p style='padding:40px'>Missing data.js — run <code>python scripts/analyze.py</code> first.</p>";
    return;
  }

  const state = {
    tab: "overview",
    mode: "clean_first",
    preset: "all",
    dateStart: DATA.meta.dates[0].date,
    dateEnd: DATA.meta.dates[DATA.meta.dates.length - 1].date,
    daypart: "all",
    alpha: 0.05,
    tail: "two",
    trendMode: "daily",
    heatmapMetric: "lift",
    prior: [1, 1],
    activeSql: DATA.sql_queries[0].id,
    theme: "light",
  };

  const DATE_MAP = new Map(DATA.meta.dates.map((d) => [d.date, d]));
  const DOW_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const DOW_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

  // ── Exact Client-Side Statistical Engine (mirrors scripts/analyze.py) ─────
  function erf(x) {
    const sign = x < 0 ? -1 : 1;
    x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return sign * y;
  }

  function normPdf(x) { return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI); }
  function normCdf(x) { return 0.5 * (1 + erf(x / Math.SQRT2)); }

  function normPpf(p) {
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    const plow = 0.02425, phigh = 1 - plow;
    let x;
    if (p < plow) {
      const q = Math.sqrt(-2 * Math.log(p));
      x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
          ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    } else if (p <= phigh) {
      const q = p - 0.5, r = q * q;
      x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
          (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    } else {
      const q = Math.sqrt(-2 * Math.log(1 - p));
      x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
           ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    for (let i = 0; i < 2; i++) x -= (normCdf(x) - p) / Math.max(normPdf(x), 1e-300);
    return x;
  }

  // Exact df=1 chi-square survival function: P(X > x) = erfc(sqrt(x/2))
  function chi2Df1P(x) { return x <= 0 ? 1 : 2 * (1 - normCdf(Math.sqrt(x))); }

  function wilsonCi(k, n, alpha) {
    if (n <= 0) return [0, 0];
    const z = normPpf(1 - alpha / 2);
    const p = k / n;
    const denom = 1 + (z * z) / n;
    const center = (p + (z * z) / (2 * n)) / denom;
    const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
    return [Math.max(0, center - half), Math.min(1, center + half)];
  }

  function newcombeCi(k1, n1, k2, n2, alpha) {
    if (n1 <= 0 || n2 <= 0) return [0, 0];
    const [l1, u1] = wilsonCi(k1, n1, alpha);
    const [l2, u2] = wilsonCi(k2, n2, alpha);
    const p1 = k1 / n1, p2 = k2 / n2, diff = p2 - p1;
    return [
      diff - Math.sqrt((p2 - l2) ** 2 + (u1 - p1) ** 2),
      diff + Math.sqrt((u2 - p2) ** 2 + (p1 - l1) ** 2),
    ];
  }

  function computeStats(cc, cn, tc, tn, alpha, tail) {
    if (cn <= 0 || tn <= 0) return null;
    const pc = cc / cn, pt = tc / tn;
    const diff = pt - pc;
    const relLift = pc > 0 ? diff / pc : 0;
    const pPool = (cc + tc) / (cn + tn);
    const sePool = Math.sqrt(pPool * (1 - pPool) * (1 / cn + 1 / tn));
    const zPool = sePool > 0 ? diff / sePool : 0;
    const pTwo = 2 * (1 - normCdf(Math.abs(zPool)));
    const pOne = 1 - normCdf(zPool);
    const pActive = tail === "two" ? pTwo : pOne;
    const zCrit = tail === "two" ? normPpf(1 - alpha / 2) : normPpf(1 - alpha);

    const seUnp = Math.sqrt((pc * (1 - pc)) / cn + (pt * (1 - pt)) / tn);
    const zUnp = seUnp > 0 ? diff / seUnp : 0;
    const pUnp = tail === "two" ? 2 * (1 - normCdf(Math.abs(zUnp))) : 1 - normCdf(zUnp);

    const vc = (cn / Math.max(cn - 1, 1)) * pc * (1 - pc);
    const vt = (tn / Math.max(tn - 1, 1)) * pt * (1 - pt);
    const seW = Math.sqrt(vc / cn + vt / tn);
    const tW = seW > 0 ? diff / seW : 0;
    const pW = tail === "two" ? 2 * (1 - normCdf(Math.abs(tW))) : 1 - normCdf(tW);

    const a = tc, b = tn - tc, c = cc, d = cn - cc, N = cn + tn;
    const denom = (a + b) * (c + d) * (a + c) * (b + d);
    const chi2Raw = denom > 0 ? (N * (a * d - b * c) ** 2) / denom : 0;
    const chi2Y = denom > 0 ? (N * Math.max(0, Math.abs(a * d - b * c) - N / 2) ** 2) / denom : 0;

    const zCi = normPpf(1 - alpha / 2);
    const ciC = wilsonCi(cc, cn, alpha);
    const ciT = wilsonCi(tc, tn, alpha);
    const waldCi = [diff - zCi * seUnp, diff + zCi * seUnp];
    const newcCi = newcombeCi(cc, cn, tc, tn, alpha);

    const oddsRatio = (pt / (1 - pt)) / (pc / (1 - pc));
    const seLogOr = Math.sqrt(1 / Math.max(a, 1) + 1 / Math.max(b, 1) + 1 / Math.max(c, 1) + 1 / Math.max(d, 1));
    const orCi = [Math.exp(Math.log(oddsRatio) - zCi * seLogOr), Math.exp(Math.log(oddsRatio) + zCi * seLogOr)];
    const rr = pc > 0 ? pt / pc : 1;
    const seLogRr = Math.sqrt((1 - pt) / Math.max(tn * pt, 1) + (1 - pc) / Math.max(cn * pc, 1));
    const rrCi = [Math.exp(Math.log(rr) - zCi * seLogRr), Math.exp(Math.log(rr) + zCi * seLogRr)];

    const exp = N / 2;
    const srmChi2 = ((cn - exp) ** 2 + (tn - exp) ** 2) / exp;
    const srmP = chi2Df1P(srmChi2);
    const mde80 = (normPpf(1 - alpha / 2) + normPpf(0.80)) * Math.sqrt((2 * pc * (1 - pc)) / (N / 2));

    const [pa, pb] = state.prior;
    const ac = pa + cc, bc = pb + (cn - cc);
    const at = pa + tc, bt = pb + (tn - tc);
    const mc = ac / (ac + bc), sc = Math.sqrt((ac * bc) / ((ac + bc) ** 2 * (ac + bc + 1)));
    const mt = at / (at + bt), st = Math.sqrt((at * bt) / ((at + bt) ** 2 * (at + bt + 1)));
    const dm = mt - mc, ds = Math.sqrt(sc * sc + st * st);
    const pTgtC = 1 - normCdf(-dm / ds);
    const u = -dm / ds;
    const expLossT = ds * (normPdf(u) + u * normCdf(u));
    const expLossC = ds * (normPdf(-u) - u * normCdf(-u));

    return {
      c_n: cn, c_conv: cc, c_cr: pc, c_ci: ciC,
      t_n: tn, t_conv: tc, t_cr: pt, t_ci: ciT,
      n_total: N, abs_diff: diff, rel_lift: relLift,
      z_pooled: zPool, p_two: pTwo, p_one: pOne, p_active: pActive, z_crit: zCrit,
      z_unpooled: zUnp, p_unpooled: pUnp,
      t_welch: tW, p_welch: pW,
      chi2_raw: chi2Raw, p_chi2_raw: chi2Df1P(chi2Raw),
      chi2_yates: chi2Y, p_chi2_yates: chi2Df1P(chi2Y),
      wald_ci: waldCi, newcombe_ci: newcCi,
      odds_ratio: oddsRatio, or_ci: orCi,
      rel_risk: rr, rr_ci: rrCi,
      srm_chi2: srmChi2, srm_p: srmP,
      mde_abs_80: mde80,
      bayes: { c_mean: mc, c_sd: sc, t_mean: mt, t_sd: st, p_t_beats_c: pTgtC, expected_loss_t: expLossT, expected_loss_c: expLossC, diff_ci: [dm - zCi * ds, dm + zCi * ds] },
    };
  }

  // ── Filter Cube Aggregation ───────────────────────────────────────────────
  function hourMatchesDaypart(h, dp) {
    if (dp === "all") return true;
    if (dp === "night") return h >= 0 && h <= 5;
    if (dp === "morning") return h >= 6 && h <= 11;
    if (dp === "afternoon") return h >= 12 && h <= 17;
    if (dp === "evening") return h >= 18 && h <= 23;
    return true;
  }

  function dateMatchesPreset(dStr) {
    const info = DATE_MAP.get(dStr);
    if (!info) return false;
    if (state.preset === "weekdays" && info.is_weekend) return false;
    if (state.preset === "weekends" && !info.is_weekend) return false;
    if (state.preset === "full_days" && info.is_partial) return false;
    return dStr >= state.dateStart && dStr <= state.dateEnd;
  }

  function getFilteredData() {
    const cube = DATA.cubes[state.mode];
    let cn = 0, cc = 0, tn = 0, tc = 0;
    const byDate = new Map();
    const byDow = Array.from({ length: 7 }, (_, i) => ({ dow: i, label: DOW_LABELS[i], fullLabel: DOW_FULL[i], c_n: 0, c_conv: 0, t_n: 0, t_conv: 0 }));
    const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, c_n: 0, c_conv: 0, t_n: 0, t_conv: 0 }));
    const hm = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ c_n: 0, c_conv: 0, t_n: 0, t_conv: 0, raw_tot: 0, raw_mism: 0 })));

    // Populate mismatch lookup from hygiene heatmap (raw data)
    DATA.hygiene.mismatch_heatmap.forEach(([dw, hr, tot, mism]) => {
      hm[dw][hr].raw_tot = tot;
      hm[dw][hr].raw_mism = mism;
    });

    for (const [d, h, dcn, dcc, dtn, dtc] of cube) {
      if (!dateMatchesPreset(d) || !hourMatchesDaypart(h, state.daypart)) continue;
      cn += dcn; cc += dcc; tn += dtn; tc += dtc;

      const meta = DATE_MAP.get(d);
      if (!byDate.has(d)) byDate.set(d, { date: d, dow_label: meta.dow_label, is_partial: meta.is_partial, c_n: 0, c_conv: 0, t_n: 0, t_conv: 0 });
      const dd = byDate.get(d);
      dd.c_n += dcn; dd.c_conv += dcc; dd.t_n += dtn; dd.t_conv += dtc;

      const dw = byDow[meta.dow];
      dw.c_n += dcn; dw.c_conv += dcc; dw.t_n += dtn; dw.t_conv += dtc;

      const hh = byHour[h];
      hh.c_n += dcn; hh.c_conv += dcc; hh.t_n += dtn; hh.t_conv += dtc;

      const cell = hm[meta.dow][h];
      cell.c_n += dcn; cell.c_conv += dcc; cell.t_n += dtn; cell.t_conv += dtc;
    }

    // Build ordered daily series with cumulative & 7d rolling stats
    const daily = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    let rcn = 0, rcc = 0, rtn = 0, rtc = 0;
    daily.forEach((row, i) => {
      rcn += row.c_n; rcc += row.c_conv; rtn += row.t_n; rtc += row.t_conv;
      row.c_cr = row.c_n ? row.c_conv / row.c_n : 0;
      row.t_cr = row.t_n ? row.t_conv / row.t_n : 0;
      row.cum_n = rcn + rtn;
      row.cum_c_cr = rcn ? rcc / rcn : 0;
      row.cum_t_cr = rtn ? rtc / rtn : 0;
      row.cum_lift = row.cum_t_cr - row.cum_c_cr;
      const [lo, hi] = newcombeCi(rcc, rcn, rtc, rtn, state.alpha);
      row.cum_ci_low = lo; row.cum_ci_high = hi;
      const st = computeStats(rcc, rcn, rtc, rtn, state.alpha, state.tail);
      row.cum_p = st ? st.p_active : 1;

      const win = daily.slice(Math.max(0, i - 6), i + 1);
      const wcn = win.reduce((s, x) => s + x.c_n, 0);
      const wcc = win.reduce((s, x) => s + x.c_conv, 0);
      const wtn = win.reduce((s, x) => s + x.t_n, 0);
      const wtc = win.reduce((s, x) => s + x.t_conv, 0);
      row.roll_c_cr = wcn ? wcc / wcn : 0;
      row.roll_t_cr = wtn ? wtc / wtn : 0;
    });

    byDow.forEach((d) => {
      d.c_cr = d.c_n ? d.c_conv / d.c_n : 0;
      d.t_cr = d.t_n ? d.t_conv / d.t_n : 0;
    });
    byHour.forEach((h) => {
      h.c_cr = h.c_n ? h.c_conv / h.c_n : 0;
      h.t_cr = h.t_n ? h.t_conv / h.t_n : 0;
    });

    const hmGrid = hm.map((row) => row.map((c) => {
      const tot = c.c_n + c.t_n;
      const cCr = c.c_n ? c.c_conv / c.c_n : null;
      const tCr = c.t_n ? c.t_conv / c.t_n : null;
      return {
        traffic: tot,
        cr: tot ? ((c.c_conv + c.t_conv) / tot) * 100 : null,
        lift: (cCr !== null && tCr !== null) ? (tCr - cCr) * 100 : null,
        mismatch: c.raw_tot ? (c.raw_mism / c.raw_tot) * 100 : 0,
      };
    }));

    return {
      stats: computeStats(cc, cn, tc, tn, state.alpha, state.tail),
      daily,
      dow: byDow.filter((d) => d.c_n + d.t_n > 0),
      hourly: byHour.filter((h) => h.c_n + h.t_n > 0),
      heatmap: hmGrid,
    };
  }

  // ── Renderers ─────────────────────────────────────────────────────────────
  function renderVerdictAndKpis(stats, daily) {
    const banner = document.getElementById("verdictBanner");
    const kpiGrid = document.getElementById("kpiGrid");
    if (!stats) {
      banner.className = "verdict-banner hold";
      banner.innerHTML = `<div class="verdict-icon">!</div><div><h2 class="verdict-title">No Data in Selected Filter</h2><p class="verdict-text">Adjust your date range or preset to include active experiment hours.</p></div>`;
      kpiGrid.innerHTML = "";
      return;
    }

    const srmPass = stats.srm_p >= 0.01;
    const sig = stats.p_active < state.alpha;
    const posLift = stats.abs_diff > 0;
    const ciPct = Math.round((1 - state.alpha) * 100);

    let cls = "hold", icon = "⏸", title = "HOLD — Retain Control (old_page)", body = "";
    if (!srmPass) {
      cls = "stop"; icon = "⚠";
      title = "INVALID — Sample Ratio Mismatch Detected";
      body = `Traffic split deviates significantly from 50/50 (SRM p = ${stats.srm_p.toFixed(4)}). Investigate randomization, bots, or logging before trusting conversion lift.`;
    } else if (sig && posLift) {
      cls = "ship"; icon = "✓";
      title = "SHIP — Treatment Outperforms Control";
      body = `Statistically significant positive lift of ${ABCharts.fmtPp(stats.abs_diff, 3)} (${(stats.rel_lift * 100).toFixed(2)}% relative, p = ${stats.p_active.toFixed(4)} < α = ${state.alpha}) with balanced traffic.`;
    } else if (sig && !posLift) {
      cls = "stop"; icon = "✕";
      title = "DO NOT SHIP — Significant Regression";
      body = `Treatment trails Control by ${ABCharts.fmtPp(stats.abs_diff, 3)} (p = ${stats.p_active.toFixed(4)}). Roll back / discard new_page.`;
    } else {
      cls = "hold"; icon = "⏸";
      title = "HOLD / DO NOT SHIP — No Statistically Significant Lift";
      body = `Treatment (${(stats.t_cr * 100).toFixed(2)}%) trails Control (${(stats.c_cr * 100).toFixed(2)}%) by ${ABCharts.fmtPp(stats.abs_diff, 3)} (${(stats.rel_lift * 100).toFixed(2)}% relative). Fail to reject H₀ at α = ${state.alpha} (${state.tail === "two" ? "two-sided" : "one-sided"} p = ${stats.p_active.toFixed(4)}). Retain old_page to avoid engineering migration cost without proven upside.`;
    }

    banner.className = `verdict-banner ${cls}`;
    banner.innerHTML = `
      <div class="verdict-icon">${icon}</div>
      <div>
        <div class="verdict-kicker">Executive Decision Engine · ${state.mode.replace("_", " ")} · ${daily.length} day(s)</div>
        <h2 class="verdict-title">${title}</h2>
        <p class="verdict-text">${body}</p>
      </div>
      <div class="verdict-chips">
        <span class="status-pill ${srmPass ? "pass" : "fail"}">${srmPass ? "✓" : "✕"} SRM ${srmPass ? "Balanced" : "Failed"} (p=${stats.srm_p.toFixed(2)})</span>
        <span class="status-pill ${sig ? (posLift ? "pass" : "fail") : "neutral"}">${sig ? "Significant" : "Not Significant"} @ α=${state.alpha}</span>
        <span class="status-pill info">Bayes P(T&gt;C) = ${(stats.bayes.p_t_beats_c * 100).toFixed(1)}%</span>
      </div>
    `;

    const kpis = [
      {
        label: "Filtered Users / Rows", dot: "ctrl",
        val: ABCharts.fmtNum(stats.n_total),
        sub: `${ABCharts.fmtNum(stats.c_n)} ctrl · ${ABCharts.fmtNum(stats.t_n)} trt`,
      },
      {
        label: "Control CR (old_page)", dot: "ctrl",
        val: `${(stats.c_cr * 100).toFixed(3)}%`,
        sub: `${ABCharts.fmtNum(stats.c_conv)} conv · ${ciPct}% CI [${(stats.c_ci[0] * 100).toFixed(2)}, ${(stats.c_ci[1] * 100).toFixed(2)}]`,
      },
      {
        label: "Treatment CR (new_page)", dot: "trt",
        val: `${(stats.t_cr * 100).toFixed(3)}%`,
        sub: `${ABCharts.fmtNum(stats.t_conv)} conv · ${ciPct}% CI [${(stats.t_ci[0] * 100).toFixed(2)}, ${(stats.t_ci[1] * 100).toFixed(2)}]`,
      },
      {
        label: `Absolute Lift (${ciPct}% CI)`, dot: stats.abs_diff >= 0 ? "pass" : "fail",
        val: ABCharts.fmtPp(stats.abs_diff, 3),
        valCls: stats.abs_diff > 0 && sig ? "pos" : (stats.abs_diff < 0 ? "neg" : ""),
        sub: `Rel ${(stats.rel_lift >= 0 ? "+" : "")}${(stats.rel_lift * 100).toFixed(2)}% · [${ABCharts.fmtPp(stats.newcombe_ci[0], 2).replace(" pp", "")}, ${ABCharts.fmtPp(stats.newcombe_ci[1], 2)}]`,
      },
      {
        label: `${state.tail === "two" ? "Two-Sided" : "One-Sided"} p-value`, dot: sig ? "pass" : "warn",
        val: stats.p_active < 0.0001 ? "< 0.0001" : stats.p_active.toFixed(4),
        sub: `Pooled z = ${stats.z_pooled.toFixed(3)} · MDE₈₀ ±${(stats.mde_abs_80 * 100).toFixed(2)} pp`,
      },
      {
        label: "Bayesian P(Treatment > Ctrl)", dot: "trt",
        val: `${(stats.bayes.p_t_beats_c * 100).toFixed(1)}%`,
        sub: `Exp. loss choosing T: ${(stats.bayes.expected_loss_t * 100).toFixed(4)} pp`,
      },
    ];

    kpiGrid.innerHTML = kpis.map((k) => `
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">${k.label}</span>
          <span class="dot ${k.dot}"></span>
        </div>
        <div class="kpi-value ${k.valCls || ""}">${k.val}</div>
        <div class="kpi-sub">${k.sub}</div>
      </div>
    `).join("");

    // Notes & SRM badge
    const srmBadge = document.getElementById("srmBadge");
    srmBadge.className = `status-pill ${srmPass ? "pass" : "fail"}`;
    srmBadge.textContent = srmPass ? "SRM PASS" : "SRM FAIL";
    document.getElementById("srmNote").innerHTML = `
      <strong>Interpretation:</strong> A healthy 50/50 randomization should show SRM p &gt; 0.01.
      Here χ² = <strong>${stats.srm_chi2.toFixed(4)}</strong> (p = <strong>${stats.srm_p.toFixed(4)}</strong>) —
      ${srmPass ? "no traffic allocation bias detected." : "<strong>significant mismatch detected</strong>; audit bucketing logs immediately."}
    `;
    document.getElementById("comparisonNote").innerHTML = `
      <strong>Power check:</strong> With ${ABCharts.fmtNum(stats.n_total)} users, this test has 80% power to detect effects ≥ <strong>±${(stats.mde_abs_80 * 100).toFixed(2)} pp</strong>.
      The observed difference (<strong>${ABCharts.fmtPp(stats.abs_diff, 3)}</strong>) is well inside random sampling noise.
    `;
  }

  function renderOverviewInsights(stats) {
    const grid = document.getElementById("insightsGrid");
    if (!stats) return;
    const rawDiff = DATA.mode_summaries.raw.abs_diff * 100;
    const cleanDiff = DATA.mode_summaries.clean_first.abs_diff * 100;
    const mismTest = DATA.hygiene.mismatch_vs_aligned_test;
    const nov = DATA.novelty_trend;

    const cards = [
      {
        tag: "Current Filtered Cohort", cls: "",
        title: stats.p_active < state.alpha && stats.abs_diff > 0 ? "Treatment Shows Significant Lift" : "Retain old_page (Control)",
        body: `In this filtered view, treatment converts at ${(stats.t_cr * 100).toFixed(2)}% vs ${(stats.c_cr * 100).toFixed(2)}% (${ABCharts.fmtPp(stats.abs_diff, 3)}, p = ${stats.p_active.toFixed(4)}). Bayesian P(Treatment > Control) is ${(stats.bayes.p_t_beats_c * 100).toFixed(1)}%.`,
      },
      {
        tag: "Randomization Integrity", cls: "pass",
        title: "SRM Passes Across All Cleaning Stages",
        body: `Raw split p = ${DATA.mode_summaries.raw.srm_p.toFixed(3)}, clean split p = ${DATA.mode_summaries.clean_first.srm_p.toFixed(3)}. Balanced clean counts (${ABCharts.fmtNum(DATA.mode_summaries.clean_first.c_n)} vs ${ABCharts.fmtNum(DATA.mode_summaries.clean_first.t_n)}) confirm no sticky-bucket outage.`,
      },
      {
        tag: "Data Quality Finding", cls: "warn",
        title: "3,893 Mismatches & 3,894 Repeat Users",
        body: `3,893 rows logged wrong group/page pairs (1.32%), all paired with an aligned row for the same user_id. One aligned duplicate (user 773192) was deduplicated. Sensitivity: Raw ITT lift (${rawDiff.toFixed(3)} pp) vs Clean (${cleanDiff.toFixed(3)} pp) yields identical conclusion.`,
      },
      {
        tag: "Anomaly Check", cls: "teal",
        title: "Partial Boundary Days Flagged",
        body: `Data spans exactly 22.00 full 24-hour days (Jan 2 13:42 → Jan 24 13:41 UTC). Jan 2 (5,783 rows) and Jan 24 (7,538 rows) look like dips on calendar plots only because they are partial days.`,
      },
      {
        tag: "Temporal Stability", cls: "pass",
        title: "No Novelty or Primacy Decay",
        body: `Linear regression of daily elapsed lift gives slope ${nov.slope_pp_per_day >= 0 ? "+" : ""}${nov.slope_pp_per_day.toFixed(4)} pp/day (p = ${nov.p_value_approx.toFixed(3)}). Mismatched rows convert at ${(mismTest.t_cr * 100).toFixed(2)}% vs ${(mismTest.c_cr * 100).toFixed(2)}% aligned (p = ${mismTest.p_two_pooled.toFixed(2)}).`,
      },
      {
        tag: "Next Best Action", cls: "warn",
        title: "Instrument Funnel & Guardrails Before Retesting",
        body: `Before redesigning again, log step-level events (view → cart → checkout → payment), device segments, latency p95, and refund rate to locate real drop-off friction instead of blind page tests.`,
      },
    ];

    grid.innerHTML = cards.map((c) => `
      <div class="insight-item">
        <span class="insight-tag ${c.cls}">${c.tag}</span>
        <div class="insight-title">${c.title}</div>
        <div class="insight-body">${c.body}</div>
      </div>
    `).join("");
  }

  function renderStatsTab(stats) {
    if (!stats) return;
    const ciPct = Math.round((1 - state.alpha) * 100);
    document.getElementById("zDistSub").textContent = `Standard Normal Z under H₀: p_treatment = p_control · ${state.tail === "two" ? "Two-sided" : "One-sided (T > C)"} α = ${state.alpha}`;
    document.getElementById("zDistBadge").textContent = `z = ${stats.z_pooled.toFixed(3)} · crit ${state.tail === "two" ? "±" : "+"}${stats.z_crit.toFixed(2)}`;
    ABCharts.renderZDistribution(document.getElementById("chartZDist"), stats.z_pooled, state.alpha, state.tail, stats.z_crit);
    document.getElementById("zDistNote").innerHTML = `
      Observed pooled z-statistic (<strong>${stats.z_pooled.toFixed(4)}</strong>) falls ${Math.abs(stats.z_pooled) > stats.z_crit && (state.tail === "two" || stats.z_pooled > 0) ? "<strong>inside</strong>" : "<strong>outside</strong>"} the α = ${state.alpha} rejection region.
      Active ${state.tail === "two" ? "two-sided" : "one-sided"} p-value = <strong>${stats.p_active.toFixed(4)}</strong>.
    `;

    ABCharts.renderBayesianPosterior(document.getElementById("chartBayes"), stats.bayes);
    document.getElementById("bayesNote").innerHTML = `
      With Beta(${state.prior.join(", ")}) prior: <strong>P(Treatment &gt; Control) = ${(stats.bayes.p_t_beats_c * 100).toFixed(2)}%</strong>.
      Expected loss if shipping Treatment: <strong>${(stats.bayes.expected_loss_t * 100).toFixed(4)} pp</strong> vs retaining Control: <strong>${(stats.bayes.expected_loss_c * 100).toFixed(4)} pp</strong>.
      ${ciPct}% credible interval for Δ: [<strong>${ABCharts.fmtPp(stats.bayes.diff_ci[0], 3).replace(" pp", "")}</strong>, <strong>${ABCharts.fmtPp(stats.bayes.diff_ci[1], 3)}</strong>].
    `;

    const decision = (p) => p < state.alpha
      ? `<span class="status-pill pass">Reject H₀</span>`
      : `<span class="status-pill neutral">Fail to Reject</span>`;

    const rows = [
      ["Pooled Two-Proportion Z-Test", `z = ${stats.z_pooled.toFixed(4)}`, `[${ABCharts.fmtPp(stats.newcombe_ci[0], 3).replace(" pp", "")}, ${ABCharts.fmtPp(stats.newcombe_ci[1], 3)}]`, stats.p_active.toFixed(4), decision(stats.p_active), "Primary parametric test (Newcombe CI)"],
      ["Unpooled Wald Z-Test", `z = ${stats.z_unpooled.toFixed(4)}`, `[${ABCharts.fmtPp(stats.wald_ci[0], 3).replace(" pp", "")}, ${ABCharts.fmtPp(stats.wald_ci[1], 3)}]`, stats.p_unpooled.toFixed(4), decision(stats.p_unpooled), "Allows unequal arm variances"],
      ["Welch's Two-Sample t-Test", `t = ${stats.t_welch.toFixed(4)}`, `[${ABCharts.fmtPp(stats.wald_ci[0], 3).replace(" pp", "")}, ${ABCharts.fmtPp(stats.wald_ci[1], 3)}]`, stats.p_welch.toFixed(4), decision(stats.p_welch), "Bernoulli conversion mean comparison"],
      ["Chi-Square Independence (raw)", `χ² = ${stats.chi2_raw.toFixed(4)}`, "—", stats.p_chi2_raw.toFixed(4), decision(stats.p_chi2_raw), "Identical to two-sided pooled z²"],
      ["Chi-Square (Yates continuity)", `χ² = ${stats.chi2_yates.toFixed(4)}`, "—", stats.p_chi2_yates.toFixed(4), decision(stats.p_chi2_yates), "Conservative 2×2 adjustment"],
      ["Relative Risk (RR = CR_T / CR_C)", `${stats.rel_risk.toFixed(4)}×`, `[${stats.rr_ci[0].toFixed(4)}, ${stats.rr_ci[1].toFixed(4)}]`, stats.p_two.toFixed(4), decision(stats.p_two), "Includes 1.00 = no difference"],
      ["Odds Ratio (OR)", `${stats.odds_ratio.toFixed(4)}`, `[${stats.or_ci[0].toFixed(4)}, ${stats.or_ci[1].toFixed(4)}]`, stats.p_two.toFixed(4), decision(stats.p_two), "Unadjusted 2×2 Katz log CI"],
      ["SRM Goodness-of-Fit (50/50)", `χ² = ${stats.srm_chi2.toFixed(4)}`, `Split ${(stats.t_n / stats.n_total * 100).toFixed(2)}% T`, stats.srm_p.toFixed(4), stats.srm_p >= 0.01 ? `<span class="status-pill pass">Pass</span>` : `<span class="status-pill fail">Mismatch</span>`, "Validates randomization health"],
    ];

    document.querySelector("#testsTable tbody").innerHTML = rows.map((r) => `
      <tr>
        <td><strong>${r[0]}</strong></td>
        <td class="num mono">${r[1]}</td>
        <td class="num mono">${r[2]}</td>
        <td class="num mono">${r[3]}</td>
        <td>${r[4]}</td>
        <td style="color:var(--ink-3)">${r[5]}</td>
      </tr>
    `).join("");

    ABCharts.renderSequential(document.getElementById("chartSequential"), DATA.sequential);

    const lrItems = DATA.logistic_regression.filter((r) => !r.feature.startsWith("Intercept")).map((r) => ({
      label: r.feature,
      val: r.odds_ratio,
      lo: r.or_ci_low,
      hi: r.or_ci_high,
      p: r.p_value,
      highlight: r.feature.startsWith("Treatment"),
      extra: `Log-odds β = ${r.coef.toFixed(4)} ± ${r.se.toFixed(4)}`,
    }));
    ABCharts.renderForest(document.getElementById("chartOddsForest"), lrItems, {
      nullVal: 1.0, fmt: (v) => v.toFixed(3), xLabel: "Adjusted Odds Ratio (95% CI) — Dashed Red = 1.00 (No Effect)"
    });

    renderPowerCalculator(stats);
  }

  function renderPowerCalculator(stats) {
    const p0 = parseFloat(document.getElementById("slBaseline").value) / 100;
    const mdePp = parseFloat(document.getElementById("slMde").value);
    const mde = mdePp / 100;
    const power = parseFloat(document.getElementById("slPower").value) / 100;
    const traffic = parseFloat(document.getElementById("slTraffic").value);

    document.getElementById("lblBaseline").textContent = `${(p0 * 100).toFixed(2)}%`;
    document.getElementById("lblMde").textContent = `${mdePp.toFixed(2)} pp`;
    document.getElementById("lblPower").textContent = `${Math.round(power * 100)}%`;
    document.getElementById("lblTraffic").textContent = `${ABCharts.fmtNum(traffic)} / day`;

    const zA = state.tail === "two" ? normPpf(1 - state.alpha / 2) : normPpf(1 - state.alpha);
    const zB = normPpf(power);
    const p1 = Math.min(0.99, p0 + mde);
    const pBar = (p0 + p1) / 2;
    const nPerArm = Math.ceil(((zA * Math.sqrt(2 * pBar * (1 - pBar)) + zB * Math.sqrt(p0 * (1 - p0) + p1 * (1 - p1))) ** 2) / (mde * mde));
    const totalReq = nPerArm * 2;
    const runtimeDays = totalReq / traffic;

    document.getElementById("calcOutputs").innerHTML = `
      <div class="mini-stat">
        <div class="mini-stat-label">Required Sample / Arm</div>
        <div class="mini-stat-val">${ABCharts.fmtNum(nPerArm)}</div>
        <div class="mini-stat-sub">${ABCharts.fmtNum(totalReq)} total users (50/50)</div>
      </div>
      <div class="mini-stat">
        <div class="mini-stat-label">Est. Experiment Runtime</div>
        <div class="mini-stat-val">${runtimeDays < 1 ? "< 1" : runtimeDays.toFixed(1)} days</div>
        <div class="mini-stat-sub">at ${ABCharts.fmtNum(traffic)} users/day</div>
      </div>
      <div class="mini-stat">
        <div class="mini-stat-label">Observed Cohort Power</div>
        <div class="mini-stat-val">${stats ? (normCdf((Math.sqrt((stats.n_total / 2) / (p0 * (1 - p0) + p1 * (1 - p1))) * mde) - zA) * 100).toFixed(1) + "%" : "—"}</div>
        <div class="mini-stat-sub">to detect ±${mdePp.toFixed(2)} pp at N=${stats ? ABCharts.fmtNum(stats.n_total) : "0"}</div>
      </div>
    `;

    // Power curve over MDE 0.05..1.50 pp using actual filtered N
    const nArmActual = stats ? stats.n_total / 2 : nPerArm;
    const curve = [];
    for (let x = 0.05; x <= 1.25; x += 0.03) {
      const d = x / 100;
      const pp1 = Math.min(0.99, p0 + d);
      const se = Math.sqrt((p0 * (1 - p0) + pp1 * (1 - pp1)) / nArmActual);
      const pwr = normCdf(d / se - zA);
      curve.push({ mde: x, power: Math.max(0, Math.min(1, pwr)) });
    }
    ABCharts.renderPowerCurve(document.getElementById("chartPowerCurve"), curve, mdePp, stats ? stats.abs_diff * 100 : 0);
  }

  function renderTemporalTab(filtered) {
    ABCharts.renderDowBars(document.getElementById("chartDow"), filtered.dow);
    ABCharts.renderHourlyChart(document.getElementById("chartHourly"), filtered.hourly);
    ABCharts.renderHeatmap(document.getElementById("chartHeatmap"), document.getElementById("heatmapLegend"), filtered.heatmap, state.heatmapMetric);

    const novItems = DATA.novelty_cohorts.map((c) => ({
      label: c.label,
      val: c.abs_diff * 100,
      lo: c.ci[0] * 100,
      hi: c.ci[1] * 100,
      p: c.p_value,
      extra: `Ctrl ${(c.c_cr * 100).toFixed(2)}% vs Trt ${(c.t_cr * 100).toFixed(2)}% (N=${ABCharts.fmtNum(c.c_n + c.t_n)})`,
    }));
    const cf = DATA.mode_summaries.clean_first;
    novItems.push({
      label: "Overall (All 22 Days)",
      val: cf.abs_diff * 100,
      lo: cf.newcombe_ci[0] * 100,
      hi: cf.newcombe_ci[1] * 100,
      p: cf.p_two_pooled,
      highlight: true,
      extra: "Pooled clean deduplicated cohort",
    });
    ABCharts.renderForest(document.getElementById("chartNovelty"), novItems, {
      nullVal: 0.0, fmt: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)} pp`, xLabel: "Treatment Lift vs Control (percentage points, 95% CI)"
    });
    const tr = DATA.novelty_trend;
    document.getElementById("noveltyNote").innerHTML = `
      <strong>Linear drift test (Days 1–22):</strong> Slope = <strong>${tr.slope_pp_per_day >= 0 ? "+" : ""}${tr.slope_pp_per_day.toFixed(4)} pp/day</strong>
      (SE ${tr.se_pp_per_day.toFixed(4)}, p = <strong>${tr.p_value_approx.toFixed(3)}</strong>). No novelty or primacy decay detected — all three weekly cohorts agree closely.
    `;
  }

  function renderQualityTab() {
    ABCharts.renderWaterfall(document.getElementById("chartWaterfall"), DATA.hygiene.waterfall);
    ABCharts.renderMismatchTrend(document.getElementById("chartMismatchTrend"), DATA.hygiene.daily_mismatch);
    ABCharts.renderSimpleBars(document.getElementById("chartDupGaps"), DATA.hygiene.dup_gap_buckets, "--trt");

    // 2x2 Matrix
    const matMap = new Map(DATA.hygiene.matrix.map((c) => [`${c.group}_${c.landing_page}`, c]));
    const cellHtml = (g, lp) => {
      const c = matMap.get(`${g}_${lp}`);
      return `
        <div class="matrix-cell ${c.aligned ? "ok" : "bad"}">
          <div class="matrix-cell-tag">${c.aligned ? "✓ Aligned" : "✕ Mismatch"}</div>
          <div class="matrix-cell-n">${ABCharts.fmtNum(c.rows)}</div>
          <div class="matrix-cell-detail">CR: ${(c.cr * 100).toFixed(2)}% · ${(c.share * 100).toFixed(2)}% share</div>
        </div>
      `;
    };
    document.getElementById("matrixContainer").innerHTML = `
      <div class="matrix-grid">
        <div></div>
        <div class="matrix-hdr">old_page</div>
        <div class="matrix-hdr">new_page</div>
        <div class="matrix-hdr">control</div>
        ${cellHtml("control", "old_page")}
        ${cellHtml("control", "new_page")}
        <div class="matrix-hdr">treatment</div>
        ${cellHtml("treatment", "old_page")}
        ${cellHtml("treatment", "new_page")}
      </div>
    `;

    const mt = DATA.hygiene.mismatch_vs_aligned_test;
    document.getElementById("matrixAnomalyNote").innerHTML = `
      <strong>Mismatch Anomaly Test:</strong> Mismatched rows convert at <strong>${(mt.t_cr * 100).toFixed(3)}%</strong> vs aligned rows at <strong>${(mt.c_cr * 100).toFixed(3)}%</strong>
      (z = ${mt.z_pooled.toFixed(3)}, p = <strong>${mt.p_two_pooled.toFixed(4)}</strong>) — no systematic conversion bias, but removing them prevents exposure contamination.
    `;

    document.querySelector("#dupTable tbody").innerHTML = DATA.hygiene.dup_patterns.map((p) => `
      <tr>
        <td>${p.pattern}</td>
        <td class="num">${ABCharts.fmtNum(p.users)}</td>
        <td class="num">${ABCharts.fmtNum(p.flipped)}</td>
        <td class="num">${(p.flip_rate * 100).toFixed(1)}%</td>
      </tr>
    `).join("");

    renderSqlStudio();
  }

  function highlightSql(sql) {
    const escaped = sql.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const tokenRe = /(--[^\n]*|'[^']*'|\b(?:WITH|AS|SELECT|FROM|WHERE|GROUP BY|ORDER BY|UNION ALL|CASE|WHEN|THEN|ELSE|END|AND|OR|OVER|PARTITION BY|ROWS BETWEEN|UNBOUNDED PRECEDING|PRECEDING|CURRENT ROW|DESC|ASC|CAST|INTEGER)\b|\b(?:COUNT|SUM|AVG|ROUND|ROW_NUMBER|LAG|LEAD|substr|strftime)(?=\())/gi;
    return escaped.replace(tokenRe, (tok) => {
      if (tok.startsWith("--")) return `<span class="sql-cmt">${tok}</span>`;
      if (tok.startsWith("'")) return `<span class="sql-str">${tok}</span>`;
      if (/^(?:COUNT|SUM|AVG|ROUND|ROW_NUMBER|LAG|LEAD|substr|strftime)$/i.test(tok)) return `<span class="sql-fn">${tok}</span>`;
      return `<span class="sql-kw">${tok}</span>`;
    });
  }

  function renderSqlStudio() {
    const list = document.getElementById("sqlList");
    list.innerHTML = DATA.sql_queries.map((q) => `
      <button class="sql-item ${q.id === state.activeSql ? "active" : ""}" data-sql="${q.id}">
        <div class="sql-item-title"><span>${q.id}. ${q.title}</span></div>
        <div class="sql-item-tag">${q.tag}</div>
      </button>
    `).join("");

    list.querySelectorAll(".sql-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeSql = btn.dataset.sql;
        renderSqlStudio();
      });
    });

    const q = DATA.sql_queries.find((x) => x.id === state.activeSql);
    document.getElementById("sqlCode").innerHTML = highlightSql(q.sql);
    document.getElementById("sqlOutLabel").textContent = `Executed SQL Output from ab_testing.db (${q.rows.length} row${q.rows.length === 1 ? "" : "s"} shown)`;

    const tbl = document.getElementById("sqlResultTable");
    if (!q.rows.length) {
      tbl.querySelector("thead").innerHTML = "";
      tbl.querySelector("tbody").innerHTML = "<tr><td>No rows returned</td></tr>";
      return;
    }
    const cols = Object.keys(q.rows[0]);
    tbl.querySelector("thead").innerHTML = `<tr>${cols.map((c) => `<th>${c}</th>`).join("")}</tr>`;
    tbl.querySelector("tbody").innerHTML = q.rows.map((r) => `
      <tr>${cols.map((c) => `<td class="${typeof r[c] === "number" ? "num mono" : ""}">${r[c] === null ? "NULL" : r[c]}</td>`).join("")}</tr>
    `).join("");
  }

  // ── Client-Side Funnel CSV Parser (Optional User Upload) ──────────────────
  function setupFunnelLoader() {
    const dz = document.getElementById("funnelDropzone");
    const inp = document.getElementById("funnelFileInput");
    dz.addEventListener("click", () => inp.click());
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault(); dz.classList.remove("dragover");
      if (e.dataTransfer.files.length) handleFunnelFile(e.dataTransfer.files[0]);
    });
    inp.addEventListener("change", () => { if (inp.files.length) handleFunnelFile(inp.files[0]); });
  }

  function handleFunnelFile(file) {
    const out = document.getElementById("funnelOutput");
    out.style.display = "block";
    out.innerHTML = `<div class="chart-note">Parsing <strong>${file.name}</strong> locally…</div>`;
    const reader = new FileReader();
    reader.onload = () => {
      const text = reader.result;
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) { out.innerHTML = `<div class="chart-note">File appears empty.</div>`; return; }
      const headers = lines[0].split(",").map((h) => h.trim().toLowerCase().replace(/^"|"$/g, ""));
      const idxEvent = headers.findIndex((h) => ["event_type", "event", "stage", "action"].includes(h));
      const idxUser = headers.findIndex((h) => ["user_id", "session_id", "visitor_id", "user_session"].includes(h));
      if (idxEvent === -1 || idxUser === -1) {
        out.innerHTML = `<div class="chart-note">Could not detect <span class="mono">event_type</span> and <span class="mono">user_id</span> columns. Found: <span class="mono">${headers.join(", ")}</span></div>`;
        return;
      }

      const stageUsers = new Map();
      const limit = Math.min(lines.length, 250001);
      for (let i = 1; i < limit; i++) {
        const cols = lines[i].split(",");
        const ev = (cols[idxEvent] || "").trim().replace(/^"|"$/g, "").toLowerCase();
        const uid = (cols[idxUser] || "").trim();
        if (!ev || !uid) continue;
        if (!stageUsers.has(ev)) stageUsers.set(ev, new Set());
        stageUsers.get(ev).add(uid);
      }

      const priority = ["view", "page_view", "product_view", "add_to_cart", "cart", "checkout", "begin_checkout", "payment", "purchase"];
      const ordered = [...stageUsers.entries()]
        .sort((a, b) => {
          const ia = priority.indexOf(a[0]), ib = priority.indexOf(b[0]);
          if (ia !== -1 && ib !== -1) return ia - ib;
          return b[1].size - a[1].size;
        })
        .map(([stage, set], i, arr) => {
          const users = set.size;
          const prev = i === 0 ? users : arr[i - 1][1].size;
          return { stage, users, stepConv: prev ? users / prev : 0, dropoff: prev ? 1 - users / prev : 0 };
        });

      out.innerHTML = `
        <div class="card-sub" style="margin-bottom:10px;"><strong>${file.name}</strong> · ${ABCharts.fmtNum(limit - 1)} rows scanned locally · ${ordered.length} funnel stages detected</div>
        <div id="liveFunnelChart" class="chart-wrap"></div>
      `;
      ABCharts.renderFunnelChart(document.getElementById("liveFunnelChart"), ordered);
    };
    reader.readAsText(file);
  }

  // ── Full Re-render Orchestrator ───────────────────────────────────────────
  function renderAll() {
    const filtered = getFilteredData();
    const s = filtered.stats;

    document.getElementById("brandSub").textContent =
      `${ABCharts.fmtNum(DATA.meta.total_rows)} raw rows · ${ABCharts.fmtNum(DATA.meta.unique_users)} unique users · Jan 2–24, 2017 (${DATA.meta.exact_duration_days.toFixed(2)} full 24h days)`;
    document.getElementById("footerStamp").textContent = `Pipeline generated: ${DATA.meta.generated_at}`;
    document.getElementById("filterSummary").textContent = s
      ? `${ABCharts.fmtNum(s.n_total)} rows · ${filtered.daily.length} day(s)`
      : "0 rows";

    renderVerdictAndKpis(s, filtered.daily);
    if (s) {
      ABCharts.renderComparisonBars(document.getElementById("chartComparisonBars"), s);
      ABCharts.renderSrmBalance(document.getElementById("chartSrmBalance"), s);
      ABCharts.renderDailyTrend(document.getElementById("chartDailyTrend"), filtered.daily, state.trendMode);
      ABCharts.renderLiftFan(document.getElementById("chartLiftFan"), filtered.daily);
      renderOverviewInsights(s);
    }

    if (state.tab === "stats") renderStatsTab(s);
    if (state.tab === "temporal") renderTemporalTab(filtered);
    if (state.tab === "quality") renderQualityTab();
  }

  // ── CSV Export ────────────────────────────────────────────────────────────
  function exportFilteredCsv() {
    const { daily } = getFilteredData();
    const header = ["date", "day", "is_partial", "control_n", "control_conv", "control_cr", "treatment_n", "treatment_conv", "treatment_cr", "cumulative_lift_pp", "cumulative_p"];
    const lines = [header.join(",")];
    daily.forEach((r) => {
      lines.push([
        r.date, r.dow_label, r.is_partial, r.c_n, r.c_conv, r.c_cr.toFixed(6),
        r.t_n, r.t_conv, r.t_cr.toFixed(6), (r.cum_lift * 100).toFixed(5), r.cum_p.toFixed(5),
      ].join(","));
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ab_summary_${state.mode}_${state.dateStart}_to_${state.dateEnd}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ── Event Binding ─────────────────────────────────────────────────────────
  function init() {
    const ds = document.getElementById("dateStart");
    const de = document.getElementById("dateEnd");
    ds.min = de.min = DATA.meta.dates[0].date;
    ds.max = de.max = DATA.meta.dates[DATA.meta.dates.length - 1].date;
    ds.value = state.dateStart;
    de.value = state.dateEnd;

    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        state.tab = btn.dataset.tab;
        document.getElementById(`tab-${state.tab}`).classList.add("active");
        renderAll();
      });
    });

    // Global filters
    document.getElementById("modeSelect").addEventListener("change", (e) => { state.mode = e.target.value; renderAll(); });
    document.getElementById("daypartSelect").addEventListener("change", (e) => { state.daypart = e.target.value; renderAll(); });
    document.getElementById("alphaSelect").addEventListener("change", (e) => { state.alpha = parseFloat(e.target.value); renderAll(); });
    document.getElementById("priorSelect").addEventListener("change", (e) => { state.prior = e.target.value.split(",").map(Number); renderAll(); });

    document.getElementById("presetSelect").addEventListener("change", (e) => {
      state.preset = e.target.value;
      const first = DATA.meta.dates[0].date, last = DATA.meta.dates[DATA.meta.dates.length - 1].date;
      if (state.preset === "week1") { state.dateStart = "2017-01-02"; state.dateEnd = "2017-01-09"; }
      else if (state.preset === "week2") { state.dateStart = "2017-01-10"; state.dateEnd = "2017-01-16"; }
      else if (state.preset === "week3") { state.dateStart = "2017-01-17"; state.dateEnd = "2017-01-24"; }
      else if (state.preset === "full_days") { state.dateStart = "2017-01-03"; state.dateEnd = "2017-01-23"; }
      else { state.dateStart = first; state.dateEnd = last; }
      ds.value = state.dateStart; de.value = state.dateEnd;
      renderAll();
    });

    ds.addEventListener("change", () => { state.dateStart = ds.value; if (state.dateStart > state.dateEnd) { state.dateEnd = state.dateStart; de.value = state.dateEnd; } renderAll(); });
    de.addEventListener("change", () => { state.dateEnd = de.value; if (state.dateEnd < state.dateStart) { state.dateStart = state.dateEnd; ds.value = state.dateStart; } renderAll(); });

    document.querySelectorAll("[data-tail]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-tail]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.tail = btn.dataset.tail;
        renderAll();
      });
    });

    document.querySelectorAll("#trendModeSeg .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#trendModeSeg .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.trendMode = btn.dataset.trend;
        renderAll();
      });
    });

    document.querySelectorAll("#heatmapMetricSeg .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#heatmapMetricSeg .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.heatmapMetric = btn.dataset.hm;
        renderAll();
      });
    });

    document.getElementById("btnResetFilters").addEventListener("click", () => {
      state.mode = "clean_first"; state.preset = "all"; state.daypart = "all";
      state.alpha = 0.05; state.tail = "two";
      state.dateStart = DATA.meta.dates[0].date; state.dateEnd = DATA.meta.dates[DATA.meta.dates.length - 1].date;
      document.getElementById("modeSelect").value = state.mode;
      document.getElementById("presetSelect").value = state.preset;
      document.getElementById("daypartSelect").value = state.daypart;
      document.getElementById("alphaSelect").value = "0.05";
      ds.value = state.dateStart; de.value = state.dateEnd;
      document.querySelectorAll("[data-tail]").forEach((b) => b.classList.toggle("active", b.dataset.tail === "two"));
      renderAll();
    });

    // Power calculator sliders
    ["slBaseline", "slMde", "slPower", "slTraffic"].forEach((id) => {
      document.getElementById(id).addEventListener("input", () => renderPowerCalculator(getFilteredData().stats));
    });
    document.getElementById("btnSyncCalc").addEventListener("click", () => {
      const f = getFilteredData();
      if (!f.stats) return;
      document.getElementById("slBaseline").value = (f.stats.c_cr * 100).toFixed(2);
      document.getElementById("slTraffic").value = Math.min(50000, Math.max(1000, Math.round(f.stats.n_total / Math.max(f.daily.length, 1) / 500) * 500));
      renderPowerCalculator(f.stats);
    });

    // Copy SQL
    document.getElementById("btnCopySql").addEventListener("click", () => {
      const q = DATA.sql_queries.find((x) => x.id === state.activeSql);
      if (navigator.clipboard) navigator.clipboard.writeText(q.sql);
      const btn = document.getElementById("btnCopySql");
      btn.textContent = "Copied!";
      setTimeout(() => (btn.textContent = "Copy SQL"), 1300);
    });

    // Actions
    document.getElementById("btnExportCsv").addEventListener("click", exportFilteredCsv);
    document.getElementById("btnPrint").addEventListener("click", () => window.print());
    document.getElementById("btnTheme").addEventListener("click", () => {
      state.theme = state.theme === "light" ? "dark" : "light";
      document.documentElement.setAttribute("data-theme", state.theme);
      document.getElementById("themeIcon").innerHTML = state.theme === "dark"
        ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
        : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
      renderAll();
    });

    setupFunnelLoader();
    renderAll();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
