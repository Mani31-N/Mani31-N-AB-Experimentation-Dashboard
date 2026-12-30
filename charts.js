/* ============================================================================
   A/B Experimentation Studio — High-DPI Interactive SVG Charting Library
   Zero external dependencies · Light/Dark theme aware · Dynamic hover tooltips
   ============================================================================ */

window.ABCharts = (function () {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ttEl = () => document.getElementById("tooltip");

  function el(tag, attrs = {}, parent = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function svgRoot(container, w, h) {
    container.innerHTML = "";
    return el("svg", { viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: "xMidYMid meet" }, container);
  }

  function showTooltip(evt, html) {
    const tt = ttEl();
    if (!tt) return;
    tt.innerHTML = html;
    tt.classList.add("show");
    positionTooltip(evt);
  }

  function positionTooltip(evt) {
    const tt = ttEl();
    if (!tt || !tt.classList.contains("show")) return;
    const pad = 14;
    const rect = tt.getBoundingClientRect();
    let x = evt.clientX + pad;
    let y = evt.clientY - rect.height / 2;
    if (x + rect.width + 8 > window.innerWidth) x = evt.clientX - rect.width - pad;
    if (y < 8) y = 8;
    if (y + rect.height + 8 > window.innerHeight) y = window.innerHeight - rect.height - 8;
    tt.style.left = `${x}px`;
    tt.style.top = `${y}px`;
  }

  function hideTooltip() {
    const tt = ttEl();
    if (tt) tt.classList.remove("show");
  }

  function bindHover(node, getHtml) {
    node.style.cursor = "crosshair";
    node.addEventListener("mouseenter", (e) => showTooltip(e, getHtml()));
    node.addEventListener("mousemove", (e) => positionTooltip(e));
    node.addEventListener("mouseleave", hideTooltip);
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function fmtNum(n) { return Math.round(n).toLocaleString("en-US"); }
  function fmtPct(v, d = 2) { return `${(v * 100).toFixed(d)}%`; }
  function fmtPp(v, d = 3) { return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(d)} pp`; }

  function niceTicks(minVal, maxVal, count = 5) {
    const span = Math.max(maxVal - minVal, 1e-9);
    const rawStep = span / Math.max(count - 1, 1);
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    let step = mag;
    if (norm > 5) step = 10 * mag;
    else if (norm > 2) step = 5 * mag;
    else if (norm > 1) step = 2 * mag;
    const start = Math.floor(minVal / step) * step;
    const end = Math.ceil(maxVal / step) * step;
    const ticks = [];
    for (let v = start; v <= end + step * 0.25; v += step) ticks.push(Number(v.toFixed(10)));
    return ticks;
  }

  // Normal PDF for Z-dist & Bayesian smooth plotting
  function normPdf(x) {
    return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  }

  // ── 1. Conversion Rate Comparison Bars + Wilson CI Whiskers ───────────────
  function renderComparisonBars(container, stats) {
    const W = 640, H = 260;
    const m = { t: 28, r: 30, b: 48, l: 64 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    const minY = Math.max(0, Math.floor((Math.min(stats.c_ci[0], stats.t_ci[0]) * 100 - 0.5) * 2) / 2);
    const maxY = Math.ceil((Math.max(stats.c_ci[1], stats.t_ci[1]) * 100 + 0.5) * 2) / 2;
    const ticks = niceTicks(minY, maxY, 5);
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];
    const yScale = (pct) => m.t + ph - ((pct - y0) / (y1 - y0)) * ph;

    // Gridlines
    ticks.forEach((t) => {
      const y = yScale(t);
      el("line", { x1: m.l, x2: W - m.r, y1: y, y2: y, stroke: cssVar("--chart-grid"), "stroke-width": 1 }, svg);
      const tx = el("text", { x: m.l - 10, y: y + 3.5, "text-anchor": "end", class: "svg-axis-text" }, svg);
      tx.textContent = `${t.toFixed(2)}%`;
    });

    // Axis baseline
    const bars = [
      {
        label: "Control (old_page)", short: "Control", color: cssVar("--ctrl"), soft: cssVar("--ctrl-soft"),
        cr: stats.c_cr, ci: stats.c_ci, n: stats.c_n, conv: stats.c_conv
      },
      {
        label: "Treatment (new_page)", short: "Treatment", color: cssVar("--trt"), soft: cssVar("--trt-soft"),
        cr: stats.t_cr, ci: stats.t_ci, n: stats.t_n, conv: stats.t_conv
      }
    ];

    const bw = Math.min(130, pw * 0.28);
    const centers = [m.l + pw * 0.30, m.l + pw * 0.70];

    // Control dashed reference line across plot
    const ctrlY = yScale(stats.c_cr * 100);
    el("line", {
      x1: m.l, x2: W - m.r, y1: ctrlY, y2: ctrlY,
      stroke: cssVar("--ctrl"), "stroke-width": 1.2, "stroke-dasharray": "4,4", opacity: 0.55
    }, svg);

    bars.forEach((b, i) => {
      const cx = centers[i];
      const top = yScale(b.cr * 100);
      const bot = m.t + ph;
      const g = el("g", {}, svg);

      el("rect", {
        x: cx - bw / 2, y: top, width: bw, height: Math.max(2, bot - top),
        rx: 8, fill: b.color, opacity: 0.88
      }, g);

      // CI whisker
      const ciHi = yScale(b.ci[1] * 100);
      const ciLo = yScale(b.ci[0] * 100);
      el("line", { x1: cx, x2: cx, y1: ciHi, y2: ciLo, stroke: cssVar("--ink"), "stroke-width": 2.2 }, g);
      el("line", { x1: cx - 10, x2: cx + 10, y1: ciHi, y2: ciHi, stroke: cssVar("--ink"), "stroke-width": 2.2 }, g);
      el("line", { x1: cx - 10, x2: cx + 10, y1: ciLo, y2: ciLo, stroke: cssVar("--ink"), "stroke-width": 2.2 }, g);

      const valTxt = el("text", { x: cx, y: ciHi - 10, "text-anchor": "middle", class: "svg-label-text" }, g);
      valTxt.textContent = `${(b.cr * 100).toFixed(3)}%`;

      const xTxt = el("text", { x: cx, y: bot + 20, "text-anchor": "middle", class: "svg-label-text" }, g);
      xTxt.textContent = b.label;
      const subTxt = el("text", { x: cx, y: bot + 35, "text-anchor": "middle", class: "svg-axis-text" }, g);
      subTxt.textContent = `${fmtNum(b.conv)} / ${fmtNum(b.n)} users`;

      bindHover(g, () => `
        <div class="tt-title">${b.label}</div>
        <div class="tt-row"><span class="tt-label"><span class="dot" style="background:${b.color}"></span>Conversion Rate</span><span class="tt-val">${fmtPct(b.cr, 4)}</span></div>
        <div class="tt-row"><span class="tt-label">Wilson CI</span><span class="tt-val">[${fmtPct(b.ci[0], 3)}, ${fmtPct(b.ci[1], 3)}]</span></div>
        <div class="tt-sep"></div>
        <div class="tt-row"><span class="tt-label">Conversions</span><span class="tt-val">${fmtNum(b.conv)}</span></div>
        <div class="tt-row"><span class="tt-label">Sample Size</span><span class="tt-val">${fmtNum(b.n)}</span></div>
      `);
    });
  }

  // ── 2. SRM Traffic Balance Visual ─────────────────────────────────────────
  function renderSrmBalance(container, stats) {
    const W = 440, H = 205;
    const svg = svgRoot(container, W, H);
    const total = stats.c_n + stats.t_n;
    const cPct = total ? stats.c_n / total : 0.5;
    const tPct = total ? stats.t_n / total : 0.5;

    const padX = 24, barY = 74, barH = 44, barW = W - padX * 2;
    const cW = barW * cPct;

    // Labels above bar
    const lc = el("text", { x: padX, y: 40, class: "svg-label-text", fill: cssVar("--ctrl") }, svg);
    lc.textContent = `Control · ${(cPct * 100).toFixed(3)}%`;
    const lcs = el("text", { x: padX, y: 57, class: "svg-axis-text" }, svg);
    lcs.textContent = `${fmtNum(stats.c_n)} users`;

    const lt = el("text", { x: W - padX, y: 40, "text-anchor": "end", class: "svg-label-text", fill: cssVar("--trt") }, svg);
    lt.textContent = `${(tPct * 100).toFixed(3)}% · Treatment`;
    const lts = el("text", { x: W - padX, y: 57, "text-anchor": "end", class: "svg-axis-text" }, svg);
    lts.textContent = `${fmtNum(stats.t_n)} users`;

    // Split bar
    const gC = el("g", {}, svg);
    el("rect", { x: padX, y: barY, width: Math.max(2, cW - 1.5), height: barH, rx: 8, fill: cssVar("--ctrl"), opacity: 0.9 }, gC);
    bindHover(gC, () => `
      <div class="tt-title">Control Split</div>
      <div class="tt-row"><span class="tt-label">Observed</span><span class="tt-val">${fmtNum(stats.c_n)} (${(cPct * 100).toFixed(3)}%)</span></div>
      <div class="tt-row"><span class="tt-label">Expected (50%)</span><span class="tt-val">${fmtNum(total / 2)}</span></div>
      <div class="tt-row"><span class="tt-label">Delta</span><span class="tt-val">${stats.c_n - total / 2 >= 0 ? "+" : ""}${(stats.c_n - total / 2).toFixed(1)}</span></div>
    `);

    const gT = el("g", {}, svg);
    el("rect", { x: padX + cW + 1.5, y: barY, width: Math.max(2, barW - cW - 1.5), height: barH, rx: 8, fill: cssVar("--trt"), opacity: 0.9 }, gT);
    bindHover(gT, () => `
      <div class="tt-title">Treatment Split</div>
      <div class="tt-row"><span class="tt-label">Observed</span><span class="tt-val">${fmtNum(stats.t_n)} (${(tPct * 100).toFixed(3)}%)</span></div>
      <div class="tt-row"><span class="tt-label">Expected (50%)</span><span class="tt-val">${fmtNum(total / 2)}</span></div>
      <div class="tt-row"><span class="tt-label">Delta</span><span class="tt-val">${stats.t_n - total / 2 >= 0 ? "+" : ""}${(stats.t_n - total / 2).toFixed(1)}</span></div>
    `);

    // 50% centerline
    const midX = padX + barW * 0.5;
    el("line", { x1: midX, x2: midX, y1: barY - 9, y2: barY + barH + 9, stroke: cssVar("--ink"), "stroke-width": 2, "stroke-dasharray": "4,3" }, svg);
    const mt = el("text", { x: midX, y: barY + barH + 24, "text-anchor": "middle", class: "svg-axis-text" }, svg);
    mt.textContent = "Expected 50.00%";

    // Stats strip
    const dev = Math.abs(stats.t_n - total / 2);
    const items = [
      { label: "SRM χ²", val: stats.srm_chi2.toFixed(4) },
      { label: "p-value", val: stats.srm_p < 0.0001 ? "< 0.0001" : stats.srm_p.toFixed(4) },
      { label: "Deviation", val: `±${dev.toFixed(0)} (${(Math.abs(cPct - 0.5) * 100).toFixed(3)} pp)` },
    ];
    items.forEach((it, i) => {
      const x = padX + (barW / 3) * i + barW / 6;
      const t1 = el("text", { x, y: 173, "text-anchor": "middle", class: "svg-axis-text" }, svg);
      t1.textContent = it.label;
      const t2 = el("text", { x, y: 191, "text-anchor": "middle", class: "svg-label-text" }, svg);
      t2.textContent = it.val;
    });
  }

  // ── 3. Daily / Cumulative / 7d Rolling Conversion Trend ───────────────────
  function renderDailyTrend(container, series, trendMode) {
    const W = 660, H = 296;
    const m = { t: 28, r: 24, b: 44, l: 58 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    if (!series.length) {
      const t = el("text", { x: W / 2, y: H / 2, "text-anchor": "middle", class: "svg-axis-text" }, svg);
      t.textContent = "No rows in selected filter window.";
      return;
    }

    const getVal = (row, arm) => {
      if (trendMode === "cumulative") return (arm === "c" ? row.cum_c_cr : row.cum_t_cr) * 100;
      if (trendMode === "rolling") return (arm === "c" ? row.roll_c_cr : row.roll_t_cr) * 100;
      return (arm === "c" ? row.c_cr : row.t_cr) * 100;
    };

    const allV = series.flatMap((r) => [getVal(r, "c"), getVal(r, "t")]);
    const minV = Math.min(...allV), maxV = Math.max(...allV);
    const padV = Math.max((maxV - minV) * 0.18, 0.15);
    const ticks = niceTicks(minV - padV, maxV + padV, 5);
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];

    const xScale = (i) => series.length === 1 ? m.l + pw / 2 : m.l + (i / (series.length - 1)) * pw;
    const yScale = (v) => m.t + ph - ((v - y0) / Math.max(y1 - y0, 1e-6)) * ph;

    // Shade partial boundary days
    const stepW = series.length > 1 ? pw / (series.length - 1) : 28;
    series.forEach((r, i) => {
      if (r.is_partial) {
        const cx = xScale(i);
        const rx = Math.max(m.l, cx - stepW * 0.4);
        const rw = Math.min(m.l + pw - rx, stepW * 0.8);
        const isFirst = i === 0;
        const isLast = i === series.length - 1;
        el("rect", { x: rx, y: m.t, width: Math.max(8, rw), height: ph, fill: cssVar("--warn"), opacity: 0.11 }, svg);
        const lbl = el("text", {
          x: isFirst ? rx + 2 : (isLast ? rx + Math.max(8, rw) - 2 : cx),
          y: m.t - 8,
          "text-anchor": isFirst ? "start" : (isLast ? "end" : "middle"),
          fill: cssVar("--warn"),
          style: "font-size:9.5px;font-weight:700"
        }, svg);
        lbl.textContent = "Partial day";
      }
    });

    // Gridlines
    ticks.forEach((t) => {
      const y = yScale(t);
      el("line", { x1: m.l, x2: W - m.r, y1: y, y2: y, stroke: cssVar("--chart-grid"), "stroke-width": 1 }, svg);
      const tx = el("text", { x: m.l - 8, y: y + 3.5, "text-anchor": "end", class: "svg-axis-text" }, svg);
      tx.textContent = `${t.toFixed(1)}%`;
    });

    // X ticks (prevent penultimate tick colliding with last tick)
    const skip = Math.max(1, Math.ceil(series.length / 7));
    series.forEach((r, i) => {
      const isLast = i === series.length - 1;
      const isRegular = i % skip === 0 && (series.length - 1 - i) >= Math.ceil(skip * 0.7);
      if (isRegular || isLast) {
        const tx = el("text", { x: xScale(i), y: m.t + ph + 20, "text-anchor": "middle", class: "svg-axis-text" }, svg);
        tx.textContent = r.date.slice(5);
      }
    });

    const pathFor = (arm) => series.map((r, i) => `${i === 0 ? "M" : "L"}${xScale(i).toFixed(1)},${yScale(getVal(r, arm)).toFixed(1)}`).join(" ");
    el("path", { d: pathFor("c"), fill: "none", stroke: cssVar("--ctrl"), "stroke-width": 2.4, "stroke-linejoin": "round" }, svg);
    el("path", { d: pathFor("t"), fill: "none", stroke: cssVar("--trt"), "stroke-width": 2.4, "stroke-linejoin": "round" }, svg);

    // Crosshair & hit strips
    const cross = el("line", { y1: m.t, y2: m.t + ph, stroke: cssVar("--ink-3"), "stroke-width": 1, "stroke-dasharray": "3,3", opacity: 0 }, svg);
    const dotC = el("circle", { r: 4.5, fill: cssVar("--ctrl"), stroke: cssVar("--surface"), "stroke-width": 2, opacity: 0 }, svg);
    const dotT = el("circle", { r: 4.5, fill: cssVar("--trt"), stroke: cssVar("--surface"), "stroke-width": 2, opacity: 0 }, svg);

    series.forEach((r, i) => {
      const cx = xScale(i);
      const vc = getVal(r, "c"), vt = getVal(r, "t");
      const hitW = series.length > 1 ? pw / (series.length - 1) : pw;
      const hit = el("rect", { x: cx - hitW / 2, y: m.t, width: hitW, height: ph, fill: "transparent" }, svg);
      hit.addEventListener("mouseenter", (e) => {
        cross.setAttribute("x1", cx); cross.setAttribute("x2", cx); cross.setAttribute("opacity", 1);
        dotC.setAttribute("cx", cx); dotC.setAttribute("cy", yScale(vc)); dotC.setAttribute("opacity", 1);
        dotT.setAttribute("cx", cx); dotT.setAttribute("cy", yScale(vt)); dotT.setAttribute("opacity", 1);
        showTooltip(e, `
          <div class="tt-title">${r.date} (${r.dow_label})${r.is_partial ? " · Partial day" : ""}</div>
          <div class="tt-row"><span class="tt-label"><span class="dot ctrl"></span>Control</span><span class="tt-val">${vc.toFixed(3)}%</span></div>
          <div class="tt-row"><span class="tt-label"><span class="dot trt"></span>Treatment</span><span class="tt-val">${vt.toFixed(3)}%</span></div>
          <div class="tt-sep"></div>
          <div class="tt-row"><span class="tt-label">Lift (T − C)</span><span class="tt-val">${(vt - vc >= 0 ? "+" : "") + (vt - vc).toFixed(3)} pp</span></div>
          <div class="tt-row"><span class="tt-label">Day Volume</span><span class="tt-val">${fmtNum(r.c_n + r.t_n)}</span></div>
        `);
      });
      hit.addEventListener("mousemove", positionTooltip);
      hit.addEventListener("mouseleave", () => {
        cross.setAttribute("opacity", 0);
        dotC.setAttribute("opacity", 0);
        dotT.setAttribute("opacity", 0);
        hideTooltip();
      });
    });
  }

  // ── 4. Cumulative Lift & Newcombe CI Ribbon Fan ───────────────────────────
  function renderLiftFan(container, series) {
    const W = 660, H = 290;
    const m = { t: 20, r: 22, b: 44, l: 60 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);
    if (!series.length) return;

    // Clamp extreme Day-1 CI width lightly if huge so fan remains legible
    const vals = series.flatMap((r) => [r.cum_ci_low * 100, r.cum_ci_high * 100, r.cum_lift * 100, 0]);
    const minV = Math.max(-3.0, Math.min(...vals));
    const maxV = Math.min(3.0, Math.max(...vals));
    const ticks = niceTicks(minV, maxV, 5);
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];
    const clamp = (v) => Math.max(y0, Math.min(y1, v));
    const xScale = (i) => series.length === 1 ? m.l + pw / 2 : m.l + (i / (series.length - 1)) * pw;
    const yScale = (v) => m.t + ph - ((clamp(v) - y0) / Math.max(y1 - y0, 1e-6)) * ph;

    ticks.forEach((t) => {
      const y = yScale(t);
      el("line", { x1: m.l, x2: W - m.r, y1: y, y2: y, stroke: cssVar("--chart-grid"), "stroke-width": 1 }, svg);
      const tx = el("text", { x: m.l - 8, y: y + 3.5, "text-anchor": "end", class: "svg-axis-text" }, svg);
      tx.textContent = `${t > 0 ? "+" : ""}${t.toFixed(2)} pp`;
    });

    // Zero null line
    const zeroY = yScale(0);
    el("line", { x1: m.l, x2: W - m.r, y1: zeroY, y2: zeroY, stroke: cssVar("--fail"), "stroke-width": 1.6, "stroke-dasharray": "5,4", opacity: 0.8 }, svg);

    // CI Ribbon polygon
    const topPts = series.map((r, i) => `${xScale(i).toFixed(1)},${yScale(r.cum_ci_high * 100).toFixed(1)}`);
    const botPts = [...series].reverse().map((r, i) => `${xScale(series.length - 1 - i).toFixed(1)},${yScale(r.cum_ci_low * 100).toFixed(1)}`);
    el("polygon", { points: topPts.concat(botPts).join(" "), fill: cssVar("--trt"), opacity: 0.16 }, svg);

    const linePath = series.map((r, i) => `${i === 0 ? "M" : "L"}${xScale(i).toFixed(1)},${yScale(r.cum_lift * 100).toFixed(1)}`).join(" ");
    el("path", { d: linePath, fill: "none", stroke: cssVar("--trt"), "stroke-width": 2.5 }, svg);

    const skip = Math.max(1, Math.ceil(series.length / 7));
    series.forEach((r, i) => {
      const isLast = i === series.length - 1;
      const isRegular = i % skip === 0 && (series.length - 1 - i) >= Math.ceil(skip * 0.7);
      if (isRegular || isLast) {
        const tx = el("text", { x: xScale(i), y: m.t + ph + 20, "text-anchor": "middle", class: "svg-axis-text" }, svg);
        tx.textContent = r.date.slice(5);
      }
    });

    const dot = el("circle", { r: 4.5, fill: cssVar("--trt"), stroke: cssVar("--surface"), "stroke-width": 2, opacity: 0 }, svg);
    series.forEach((r, i) => {
      const cx = xScale(i);
      const hitW = series.length > 1 ? pw / (series.length - 1) : pw;
      const hit = el("rect", { x: cx - hitW / 2, y: m.t, width: hitW, height: ph, fill: "transparent" }, svg);
      hit.addEventListener("mouseenter", (e) => {
        dot.setAttribute("cx", cx); dot.setAttribute("cy", yScale(r.cum_lift * 100)); dot.setAttribute("opacity", 1);
        showTooltip(e, `
          <div class="tt-title">Cumulative through ${r.date}</div>
          <div class="tt-row"><span class="tt-label">Cumulative Lift</span><span class="tt-val">${fmtPp(r.cum_lift, 4)}</span></div>
          <div class="tt-row"><span class="tt-label">Newcombe CI</span><span class="tt-val">[${fmtPp(r.cum_ci_low, 3)}, ${fmtPp(r.cum_ci_high, 3)}]</span></div>
          <div class="tt-row"><span class="tt-label">Cumulative N</span><span class="tt-val">${fmtNum(r.cum_n)}</span></div>
          <div class="tt-row"><span class="tt-label">Running p-value</span><span class="tt-val">${r.cum_p.toFixed(4)}</span></div>
        `);
      });
      hit.addEventListener("mousemove", positionTooltip);
      hit.addEventListener("mouseleave", () => { dot.setAttribute("opacity", 0); hideTooltip(); });
    });
  }

  // ── 5. Normal Z Sampling Distribution & Rejection Regions ─────────────────
  function renderZDistribution(container, zObs, alpha, tail, zCrit) {
    const W = 620, H = 260;
    const m = { t: 28, r: 24, b: 42, l: 24 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    const xMin = -4.2, xMax = 4.2;
    const xS = (z) => m.l + ((z - xMin) / (xMax - xMin)) * pw;
    const yS = (d) => m.t + ph - (d / 0.43) * ph;

    // Shaded α rejection regions
    const fillArea = (from, to, color, opacity) => {
      const steps = 40;
      const pts = [`${xS(from).toFixed(1)},${(m.t + ph).toFixed(1)}`];
      for (let i = 0; i <= steps; i++) {
        const z = from + ((to - from) * i) / steps;
        pts.push(`${xS(z).toFixed(1)},${yS(normPdf(z)).toFixed(1)}`);
      }
      pts.push(`${xS(to).toFixed(1)},${(m.t + ph).toFixed(1)}`);
      el("polygon", { points: pts.join(" "), fill: color, opacity }, svg);
    };

    if (tail === "two") {
      fillArea(xMin, -zCrit, cssVar("--fail"), 0.24);
      fillArea(zCrit, xMax, cssVar("--fail"), 0.24);
    } else {
      fillArea(zCrit, xMax, cssVar("--fail"), 0.24);
    }

    // Highlight p-value tail for observed z
    const zClamped = Math.max(xMin + 0.05, Math.min(xMax - 0.05, zObs));
    if (tail === "two") {
      fillArea(xMin, -Math.abs(zClamped), cssVar("--ctrl"), 0.20);
      fillArea(Math.abs(zClamped), xMax, cssVar("--ctrl"), 0.20);
    } else {
      fillArea(zClamped, xMax, cssVar("--ctrl"), 0.20);
    }

    // Main bell curve
    const pts = [];
    for (let i = 0; i <= 140; i++) {
      const z = xMin + ((xMax - xMin) * i) / 140;
      pts.push(`${i === 0 ? "M" : "L"}${xS(z).toFixed(1)},${yS(normPdf(z)).toFixed(1)}`);
    }
    el("path", { d: pts.join(" "), fill: "none", stroke: cssVar("--ink-2"), "stroke-width": 2.2 }, svg);

    // Baseline & integer ticks
    el("line", { x1: m.l, x2: W - m.r, y1: m.t + ph, y2: m.t + ph, stroke: cssVar("--chart-axis"), "stroke-width": 1.2 }, svg);
    [-4, -3, -2, -1, 0, 1, 2, 3, 4].forEach((t) => {
      const tx = el("text", { x: xS(t), y: m.t + ph + 18, "text-anchor": "middle", class: "svg-axis-text" }, svg);
      tx.textContent = `${t}`;
    });
    const axLbl = el("text", { x: W / 2, y: H - 6, "text-anchor": "middle", class: "svg-axis-text" }, svg);
    axLbl.textContent = "Z-Statistic (Standard Deviations from H₀ = 0)";

    // Critical threshold lines
    const crits = tail === "two" ? [-zCrit, zCrit] : [zCrit];
    crits.forEach((c) => {
      el("line", { x1: xS(c), x2: xS(c), y1: m.t + 14, y2: m.t + ph, stroke: cssVar("--fail"), "stroke-width": 1.4, "stroke-dasharray": "4,3" }, svg);
      const lb = el("text", { x: xS(c), y: m.t + 9, "text-anchor": "middle", fill: cssVar("--fail"), style: "font-size:10px;font-weight:700" }, svg);
      lb.textContent = `${c > 0 ? "+" : ""}${c.toFixed(2)}`;
    });

    // Observed z pin
    const zx = xS(zClamped);
    const zy = yS(normPdf(zClamped));
    el("line", { x1: zx, x2: zx, y1: m.t + 26, y2: m.t + ph, stroke: cssVar("--ctrl"), "stroke-width": 2.6 }, svg);
    const pin = el("circle", { cx: zx, cy: zy, r: 5.5, fill: cssVar("--ctrl"), stroke: cssVar("--surface"), "stroke-width": 2 }, svg);
    const lblZ = el("text", { x: zx, y: m.t + 21, "text-anchor": zClamped < -2 ? "start" : (zClamped > 2 ? "end" : "middle"), fill: cssVar("--ctrl"), style: "font-size:11px;font-weight:800" }, svg);
    lblZ.textContent = `z = ${zObs.toFixed(3)}`;

    bindHover(pin, () => `
      <div class="tt-title">Observed Test Statistic</div>
      <div class="tt-row"><span class="tt-label">Pooled z</span><span class="tt-val">${zObs.toFixed(4)}</span></div>
      <div class="tt-row"><span class="tt-label">Critical (±)</span><span class="tt-val">${zCrit.toFixed(3)} (α=${alpha})</span></div>
      <div class="tt-sub">Shaded red = α rejection zone; shaded indigo = observed p-value tail.</div>
    `);
  }

  // ── 6. Bayesian Posterior PDFs ────────────────────────────────────────────
  function renderBayesianPosterior(container, bayes) {
    const W = 620, H = 260;
    const m = { t: 26, r: 24, b: 42, l: 28 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    const minP = Math.min(bayes.c_mean - 4.2 * bayes.c_sd, bayes.t_mean - 4.2 * bayes.t_sd);
    const maxP = Math.max(bayes.c_mean + 4.2 * bayes.c_sd, bayes.t_mean + 4.2 * bayes.t_sd);
    const peak = Math.max(normPdf(0) / bayes.c_sd, normPdf(0) / bayes.t_sd);

    const xS = (p) => m.l + ((p - minP) / Math.max(maxP - minP, 1e-9)) * pw;
    const yS = (d) => m.t + ph - (d / (peak * 1.12)) * ph;

    const plotCurve = (mean, sd, color, label) => {
      const pts = [];
      const poly = [`${xS(minP).toFixed(1)},${(m.t + ph).toFixed(1)}`];
      for (let i = 0; i <= 140; i++) {
        const p = minP + ((maxP - minP) * i) / 140;
        const d = normPdf((p - mean) / sd) / sd;
        pts.push(`${i === 0 ? "M" : "L"}${xS(p).toFixed(1)},${yS(d).toFixed(1)}`);
        poly.push(`${xS(p).toFixed(1)},${yS(d).toFixed(1)}`);
      }
      poly.push(`${xS(maxP).toFixed(1)},${(m.t + ph).toFixed(1)}`);
      el("polygon", { points: poly.join(" "), fill: color, opacity: 0.19 }, svg);
      el("path", { d: pts.join(" "), fill: "none", stroke: color, "stroke-width": 2.4 }, svg);
      el("line", { x1: xS(mean), x2: xS(mean), y1: yS(normPdf(0) / sd), y2: m.t + ph, stroke: color, "stroke-width": 1.3, "stroke-dasharray": "3,3" }, svg);
      const t = el("text", { x: xS(mean), y: m.t + 10, "text-anchor": mean >= (bayes.c_mean + bayes.t_mean) / 2 ? "start" : "end", dx: mean >= (bayes.c_mean + bayes.t_mean) / 2 ? 4 : -4, fill: color, style: "font-size:10.5px;font-weight:700" }, svg);
      t.textContent = `${label}: ${(mean * 100).toFixed(2)}%`;
    };

    plotCurve(bayes.c_mean, bayes.c_sd, cssVar("--ctrl"), "Ctrl");
    plotCurve(bayes.t_mean, bayes.t_sd, cssVar("--trt"), "Trt");

    el("line", { x1: m.l, x2: W - m.r, y1: m.t + ph, y2: m.t + ph, stroke: cssVar("--chart-axis"), "stroke-width": 1.2 }, svg);
    const ticks = niceTicks(minP * 100, maxP * 100, 6);
    ticks.forEach((t) => {
      if (t / 100 < minP || t / 100 > maxP) return;
      const tx = el("text", { x: xS(t / 100), y: m.t + ph + 18, "text-anchor": "middle", class: "svg-axis-text" }, svg);
      tx.textContent = `${t.toFixed(2)}%`;
    });
    const axLbl = el("text", { x: W / 2, y: H - 6, "text-anchor": "middle", class: "svg-axis-text" }, svg);
    axLbl.textContent = "Posterior True Conversion Rate (%)";
  }

  // ── 7. Sequential Testing & O'Brien-Fleming Boundary ──────────────────────
  function renderSequential(container, seq) {
    const W = 640, H = 290;
    const m = { t: 22, r: 24, b: 44, l: 50 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    const yMin = -5, yMax = 5;
    const xS = (d) => m.l + ((d - 1) / 21) * pw;
    const yS = (z) => m.t + ph - ((Math.max(yMin, Math.min(yMax, z)) - yMin) / (yMax - yMin)) * ph;

    [-4, -2, 0, 2, 4].forEach((t) => {
      el("line", { x1: m.l, x2: W - m.r, y1: yS(t), y2: yS(t), stroke: cssVar("--chart-grid"), "stroke-width": t === 0 ? 1.4 : 1 }, svg);
      const tx = el("text", { x: m.l - 8, y: yS(t) + 3.5, "text-anchor": "end", class: "svg-axis-text" }, svg);
      tx.textContent = t === 0 ? "0" : (t > 0 ? `+${t}` : `${t}`);
    });

    // Fixed ±1.96 naive lines
    [1.96, -1.96].forEach((v) => {
      el("line", { x1: m.l, x2: W - m.r, y1: yS(v), y2: yS(v), stroke: cssVar("--warn"), "stroke-width": 1.4, "stroke-dasharray": "3,4", opacity: 0.8 }, svg);
    });
    const fl = el("text", {
      x: W - m.r - 4, y: yS(1.96) - 6, "text-anchor": "end", fill: cssVar("--warn"),
      style: "font-size:9.5px;font-weight:700;paint-order:stroke;stroke:var(--surface);stroke-width:4px;stroke-linejoin:round"
    }, svg);
    fl.textContent = "Fixed ±1.96 (naive)";

    // O'Brien-Fleming upper & lower (clamped visually to ±5)
    const obfUp = seq.map((s, i) => `${i === 0 ? "M" : "L"}${xS(s.day).toFixed(1)},${yS(s.obf_05).toFixed(1)}`).join(" ");
    const obfDn = seq.map((s, i) => `${i === 0 ? "M" : "L"}${xS(s.day).toFixed(1)},${yS(-s.obf_05).toFixed(1)}`).join(" ");
    el("path", { d: obfUp, fill: "none", stroke: cssVar("--fail"), "stroke-width": 1.8, "stroke-dasharray": "6,4" }, svg);
    el("path", { d: obfDn, fill: "none", stroke: cssVar("--fail"), "stroke-width": 1.8, "stroke-dasharray": "6,4" }, svg);
    const ol = el("text", {
      x: xS(11.5), y: yS(3.25) - 6, "text-anchor": "middle", fill: cssVar("--fail"),
      style: "font-size:9.5px;font-weight:700;paint-order:stroke;stroke:var(--surface);stroke-width:4px;stroke-linejoin:round"
    }, svg);
    ol.textContent = "O'Brien-Fleming (α=0.05)";

    // Observed cumulative z path
    const zPath = seq.map((s, i) => `${i === 0 ? "M" : "L"}${xS(s.day).toFixed(1)},${yS(s.cum_z).toFixed(1)}`).join(" ");
    el("path", { d: zPath, fill: "none", stroke: cssVar("--ctrl"), "stroke-width": 2.6 }, svg);

    [1, 5, 10, 15, 22].forEach((d) => {
      const tx = el("text", { x: xS(d), y: m.t + ph + 18, "text-anchor": "middle", class: "svg-axis-text" }, svg);
      tx.textContent = `Day ${d}`;
    });

    seq.forEach((s) => {
      const pt = el("circle", { cx: xS(s.day), cy: yS(s.cum_z), r: 3.4, fill: cssVar("--ctrl"), stroke: cssVar("--surface"), "stroke-width": 1.5 }, svg);
      bindHover(pt, () => `
        <div class="tt-title">Elapsed Day ${s.day} (${(s.info_frac * 100).toFixed(0)}% traffic)</div>
        <div class="tt-row"><span class="tt-label">Cumulative Z</span><span class="tt-val">${s.cum_z.toFixed(3)}</span></div>
        <div class="tt-row"><span class="tt-label">OBF Boundary</span><span class="tt-val">±${s.obf_05.toFixed(2)}</span></div>
        <div class="tt-row"><span class="tt-label">Cumulative p</span><span class="tt-val">${s.cum_p.toFixed(4)}</span></div>
        <div class="tt-row"><span class="tt-label">Cumulative Lift</span><span class="tt-val">${fmtPp(s.cum_lift, 3)}</span></div>
      `);
    });
  }

  // ── 8. Forest Plot (Logistic Regression Odds Ratios OR Weekly Cohorts) ────
  function renderForest(container, items, { nullVal = 1.0, fmt = (v) => v.toFixed(3), xLabel = "Odds Ratio (95% CI)" }) {
    const rowH = 32;
    const W = 640, H = Math.max(200, 66 + items.length * rowH);
    const m = { t: 22, r: 96, b: 42, l: 175 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    const allV = items.flatMap((d) => [d.lo, d.hi, d.val, nullVal]);
    const minV = Math.min(...allV), maxV = Math.max(...allV);
    const pad = Math.max((maxV - minV) * 0.14, 0.02);
    const ticks = niceTicks(minV - pad, maxV + pad, 5);
    const x0 = ticks[0], x1 = ticks[ticks.length - 1];
    const xS = (v) => m.l + ((v - x0) / Math.max(x1 - x0, 1e-6)) * pw;

    ticks.forEach((t) => {
      el("line", { x1: xS(t), x2: xS(t), y1: m.t, y2: m.t + ph, stroke: cssVar("--chart-grid"), "stroke-width": 1 }, svg);
      const tx = el("text", { x: xS(t), y: m.t + ph + 18, "text-anchor": "middle", class: "svg-axis-text" }, svg);
      tx.textContent = fmt(t);
    });
    el("line", { x1: xS(nullVal), x2: xS(nullVal), y1: m.t, y2: m.t + ph, stroke: cssVar("--fail"), "stroke-width": 1.6, "stroke-dasharray": "4,3" }, svg);

    items.forEach((it, idx) => {
      const y = m.t + idx * rowH + rowH / 2;
      const g = el("g", {}, svg);
      const lbl = el("text", { x: m.l - 12, y: y + 4, "text-anchor": "end", class: "svg-axis-text", style: "font-weight:600;fill:var(--ink)" }, g);
      lbl.textContent = it.label;

      const col = it.highlight ? cssVar("--trt") : (it.p < 0.05 ? cssVar("--ctrl") : cssVar("--ink-2"));
      el("line", { x1: xS(it.lo), x2: xS(it.hi), y1: y, y2: y, stroke: col, "stroke-width": 2.4 }, g);
      el("circle", { cx: xS(it.val), cy: y, r: it.highlight ? 6 : 4.8, fill: col, stroke: cssVar("--surface"), "stroke-width": 1.6 }, g);

      const vt = el("text", { x: W - m.r + 10, y: y + 4, class: "svg-axis-text", style: "font-weight:600" }, g);
      vt.textContent = `${fmt(it.val)} (p=${it.p < 0.001 ? "<.001" : it.p.toFixed(2)})`;

      bindHover(g, () => `
        <div class="tt-title">${it.label}</div>
        <div class="tt-row"><span class="tt-label">Estimate</span><span class="tt-val">${fmt(it.val)}</span></div>
        <div class="tt-row"><span class="tt-label">95% CI</span><span class="tt-val">[${fmt(it.lo)}, ${fmt(it.hi)}]</span></div>
        <div class="tt-row"><span class="tt-label">p-value</span><span class="tt-val">${it.p.toFixed(4)}</span></div>
        ${it.extra ? `<div class="tt-sub">${it.extra}</div>` : ""}
      `);
    });

    const ax = el("text", { x: m.l + pw / 2, y: H - 6, "text-anchor": "middle", class: "svg-axis-text" }, svg);
    ax.textContent = xLabel;
  }

  // ── 9. Power vs MDE Curve ─────────────────────────────────────────────────
  function renderPowerCurve(container, curve, currentMdePp, observedLiftPp) {
    const W = 760, H = 225;
    const m = { t: 20, r: 22, b: 40, l: 52 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    const xMin = curve[0].mde, xMax = curve[curve.length - 1].mde;
    const xS = (v) => m.l + ((v - xMin) / (xMax - xMin)) * pw;
    const yS = (p) => m.t + ph - p * ph;

    [0, 0.2, 0.4, 0.6, 0.8, 1.0].forEach((t) => {
      el("line", { x1: m.l, x2: W - m.r, y1: yS(t), y2: yS(t), stroke: cssVar("--chart-grid"), "stroke-width": 1 }, svg);
      const tx = el("text", { x: m.l - 8, y: yS(t) + 3.5, "text-anchor": "end", class: "svg-axis-text" }, svg);
      tx.textContent = `${Math.round(t * 100)}%`;
    });

    // 80% power line
    el("line", { x1: m.l, x2: W - m.r, y1: yS(0.8), y2: yS(0.8), stroke: cssVar("--pass"), "stroke-width": 1.3, "stroke-dasharray": "5,4" }, svg);

    const path = curve.map((d, i) => `${i === 0 ? "M" : "L"}${xS(d.mde).toFixed(1)},${yS(d.power).toFixed(1)}`).join(" ");
    el("path", { d: path, fill: "none", stroke: cssVar("--ctrl"), "stroke-width": 2.6 }, svg);

    // Marker for selected MDE
    if (currentMdePp >= xMin && currentMdePp <= xMax) {
      el("line", { x1: xS(currentMdePp), x2: xS(currentMdePp), y1: m.t, y2: m.t + ph, stroke: cssVar("--trt"), "stroke-width": 1.8, "stroke-dasharray": "3,3" }, svg);
      const lb = el("text", { x: xS(currentMdePp), y: m.t + 10, "text-anchor": "middle", fill: cssVar("--trt"), style: "font-size:10px;font-weight:700" }, svg);
      lb.textContent = `Target ${currentMdePp.toFixed(2)} pp`;
    }
    if (Math.abs(observedLiftPp) >= xMin && Math.abs(observedLiftPp) <= xMax) {
      const ox = xS(Math.abs(observedLiftPp));
      el("line", { x1: ox, x2: ox, y1: m.t + 14, y2: m.t + ph, stroke: cssVar("--warn"), "stroke-width": 1.8 }, svg);
      const lo = el("text", { x: ox + 4, y: m.t + 26, fill: cssVar("--warn"), style: "font-size:9.5px;font-weight:700" }, svg);
      lo.textContent = `|Obs| ${Math.abs(observedLiftPp).toFixed(2)} pp`;
    }

    niceTicks(xMin, xMax, 7).forEach((t) => {
      if (t < xMin || t > xMax) return;
      const tx = el("text", { x: xS(t), y: m.t + ph + 18, "text-anchor": "middle", class: "svg-axis-text" }, svg);
      tx.textContent = `${t.toFixed(2)}`;
    });
    const ax = el("text", { x: m.l + pw / 2, y: H - 6, "text-anchor": "middle", class: "svg-axis-text" }, svg);
    ax.textContent = "True Effect Size |Δ CR| (percentage points) — Power at Current Filtered Sample Size";
  }

  // ── 10. Day-of-Week Grouped Bars ──────────────────────────────────────────
  function renderDowBars(container, dowData) {
    const W = 640, H = 260;
    const m = { t: 22, r: 20, b: 40, l: 52 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    const vals = dowData.flatMap((d) => [d.c_cr * 100, d.t_cr * 100]);
    const ticks = niceTicks(Math.max(0, Math.min(...vals) - 0.6), Math.max(...vals) + 0.6, 5);
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];
    const yS = (v) => m.t + ph - ((v - y0) / (y1 - y0)) * ph;

    ticks.forEach((t) => {
      el("line", { x1: m.l, x2: W - m.r, y1: yS(t), y2: yS(t), stroke: cssVar("--chart-grid"), "stroke-width": 1 }, svg);
      const tx = el("text", { x: m.l - 8, y: yS(t) + 3.5, "text-anchor": "end", class: "svg-axis-text" }, svg);
      tx.textContent = `${t.toFixed(1)}%`;
    });

    const grpW = pw / dowData.length;
    const bw = Math.min(22, grpW * 0.32);

    dowData.forEach((d, i) => {
      const cx = m.l + i * grpW + grpW / 2;
      const g = el("g", {}, svg);
      const hc = Math.max(2, m.t + ph - yS(d.c_cr * 100));
      const ht = Math.max(2, m.t + ph - yS(d.t_cr * 100));
      el("rect", { x: cx - bw - 2, y: yS(d.c_cr * 100), width: bw, height: hc, rx: 4, fill: cssVar("--ctrl"), opacity: 0.9 }, g);
      el("rect", { x: cx + 2, y: yS(d.t_cr * 100), width: bw, height: ht, rx: 4, fill: cssVar("--trt"), opacity: 0.9 }, g);

      const tx = el("text", { x: cx, y: m.t + ph + 18, "text-anchor": "middle", class: "svg-label-text" }, g);
      tx.textContent = d.label;

      bindHover(g, () => `
        <div class="tt-title">${d.fullLabel}</div>
        <div class="tt-row"><span class="tt-label"><span class="dot ctrl"></span>Control</span><span class="tt-val">${fmtPct(d.c_cr, 3)} (${fmtNum(d.c_n)})</span></div>
        <div class="tt-row"><span class="tt-label"><span class="dot trt"></span>Treatment</span><span class="tt-val">${fmtPct(d.t_cr, 3)} (${fmtNum(d.t_n)})</span></div>
        <div class="tt-sep"></div>
        <div class="tt-row"><span class="tt-label">Lift (T − C)</span><span class="tt-val">${fmtPp(d.t_cr - d.c_cr, 3)}</span></div>
      `);
    });
  }

  // ── 11. Hourly Dual Chart (Traffic Bars + CR Lines) ───────────────────────
  function renderHourlyChart(container, hourly) {
    const W = 1200, H = 290;
    const m = { t: 22, r: 58, b: 42, l: 58 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    const maxVol = Math.max(...hourly.map((h) => h.c_n + h.t_n), 1);
    const crs = hourly.flatMap((h) => [h.c_cr * 100, h.t_cr * 100]);
    const crTicks = niceTicks(Math.max(0, Math.min(...crs) - 0.5), Math.max(...crs) + 0.5, 5);
    const y0 = crTicks[0], y1 = crTicks[crTicks.length - 1];

    const grpW = pw / 24;
    const xC = (i) => m.l + i * grpW + grpW / 2;
    const yCR = (v) => m.t + ph - ((v - y0) / (y1 - y0)) * ph;
    const yVol = (v) => m.t + ph - (v / (maxVol * 1.35)) * ph;

    crTicks.forEach((t) => {
      el("line", { x1: m.l, x2: W - m.r, y1: yCR(t), y2: yCR(t), stroke: cssVar("--chart-grid"), "stroke-width": 1 }, svg);
      const tx = el("text", { x: m.l - 8, y: yCR(t) + 3.5, "text-anchor": "end", class: "svg-axis-text" }, svg);
      tx.textContent = `${t.toFixed(1)}%`;
    });

    // Right axis volume labels
    [0, 0.5, 1.0].forEach((f) => {
      const v = Math.round(maxVol * f);
      const tx = el("text", { x: W - m.r + 8, y: yVol(v) + 3.5, class: "svg-axis-text" }, svg);
      tx.textContent = fmtNum(v);
    });

    // Traffic bars
    hourly.forEach((h, i) => {
      const vol = h.c_n + h.t_n;
      const bh = m.t + ph - yVol(vol);
      el("rect", {
        x: xC(i) - grpW * 0.34, y: yVol(vol), width: grpW * 0.68, height: bh,
        rx: 3, fill: cssVar("--surface-3"), opacity: 0.9
      }, svg);
      if (i % 2 === 0) {
        const tx = el("text", { x: xC(i), y: m.t + ph + 18, "text-anchor": "middle", class: "svg-axis-text" }, svg);
        tx.textContent = `${String(h.hour).padStart(2, "0")}`;
      }
    });

    const pC = hourly.map((h, i) => `${i === 0 ? "M" : "L"}${xC(i).toFixed(1)},${yCR(h.c_cr * 100).toFixed(1)}`).join(" ");
    const pT = hourly.map((h, i) => `${i === 0 ? "M" : "L"}${xC(i).toFixed(1)},${yCR(h.t_cr * 100).toFixed(1)}`).join(" ");
    el("path", { d: pC, fill: "none", stroke: cssVar("--ctrl"), "stroke-width": 2.4 }, svg);
    el("path", { d: pT, fill: "none", stroke: cssVar("--trt"), "stroke-width": 2.4 }, svg);

    hourly.forEach((h, i) => {
      const hit = el("rect", { x: m.l + i * grpW, y: m.t, width: grpW, height: ph, fill: "transparent" }, svg);
      bindHover(hit, () => `
        <div class="tt-title">Hour ${String(h.hour).padStart(2, "0")}:00–${String(h.hour).padStart(2, "0")}:59</div>
        <div class="tt-row"><span class="tt-label"><span class="dot ctrl"></span>Control CR</span><span class="tt-val">${fmtPct(h.c_cr, 3)}</span></div>
        <div class="tt-row"><span class="tt-label"><span class="dot trt"></span>Treatment CR</span><span class="tt-val">${fmtPct(h.t_cr, 3)}</span></div>
        <div class="tt-row"><span class="tt-label">Lift (T − C)</span><span class="tt-val">${fmtPp(h.t_cr - h.c_cr, 3)}</span></div>
        <div class="tt-sep"></div>
        <div class="tt-row"><span class="tt-label">Total Traffic</span><span class="tt-val">${fmtNum(h.c_n + h.t_n)}</span></div>
      `);
    });
  }

  // ── 12. 7×24 Heatmap ──────────────────────────────────────────────────────
  function renderHeatmap(container, legendEl, grid, metric) {
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const W = 1200, H = 268;
    const m = { t: 28, r: 16, b: 14, l: 52 };
    const cellW = (W - m.l - m.r) / 24;
    const cellH = (H - m.t - m.b) / 7;
    const svg = svgRoot(container, W, H);

    const vals = grid.flat().map((c) => c[metric]).filter((v) => v !== null && !Number.isNaN(v));
    if (!vals.length) {
      const t = el("text", { x: W / 2, y: H / 2, "text-anchor": "middle", class: "svg-axis-text" }, svg);
      t.textContent = "No rows in selected filter window.";
      legendEl.innerHTML = "";
      return;
    }
    const minV = Math.min(...vals), maxV = Math.max(...vals);
    const maxAbs = Math.max(Math.abs(minV), Math.abs(maxV), 0.1);

    const colorFor = (v) => {
      if (metric === "lift") {
        // Diverging Indigo (negative) -> Neutral -> Teal (positive)
        const t = Math.max(-1, Math.min(1, v / maxAbs));
        if (t >= 0) return `rgba(13, 148, 136, ${(0.08 + t * 0.82).toFixed(2)})`;
        return `rgba(79, 70, 229, ${(0.08 + -t * 0.82).toFixed(2)})`;
      }
      const norm = (v - minV) / Math.max(maxV - minV, 1e-9);
      if (metric === "mismatch") return `rgba(217, 119, 6, ${(0.08 + norm * 0.85).toFixed(2)})`;
      if (metric === "traffic") return `rgba(79, 70, 229, ${(0.08 + norm * 0.82).toFixed(2)})`;
      return `rgba(13, 148, 136, ${(0.08 + norm * 0.84).toFixed(2)})`;
    };

    for (let h = 0; h < 24; h++) {
      const tx = el("text", { x: m.l + h * cellW + cellW / 2, y: 18, "text-anchor": "middle", class: "svg-axis-text" }, svg);
      tx.textContent = String(h).padStart(2, "0");
    }
    days.forEach((d, r) => {
      const tx = el("text", { x: m.l - 10, y: m.t + r * cellH + cellH / 2 + 4, "text-anchor": "end", class: "svg-label-text" }, svg);
      tx.textContent = d;
      for (let h = 0; h < 24; h++) {
        const cell = grid[r][h];
        const v = cell[metric];
        const rect = el("rect", {
          x: m.l + h * cellW + 1.5, y: m.t + r * cellH + 1.5,
          width: cellW - 3, height: cellH - 3, rx: 4,
          fill: v === null ? cssVar("--surface-3") : colorFor(v),
          stroke: cssVar("--surface"), "stroke-width": 0.5
        }, svg);
        bindHover(rect, () => `
          <div class="tt-title">${d} · ${String(h).padStart(2, "0")}:00–${String(h).padStart(2, "0")}:59</div>
          <div class="tt-row"><span class="tt-label">Traffic</span><span class="tt-val">${fmtNum(cell.traffic)}</span></div>
          <div class="tt-row"><span class="tt-label">Combined CR</span><span class="tt-val">${cell.cr !== null ? cell.cr.toFixed(2) + "%" : "—"}</span></div>
          <div class="tt-row"><span class="tt-label">Lift (T − C)</span><span class="tt-val">${cell.lift !== null ? (cell.lift >= 0 ? "+" : "") + cell.lift.toFixed(2) + " pp" : "—"}</span></div>
          <div class="tt-row"><span class="tt-label">Mismatch Rate (Raw)</span><span class="tt-val">${cell.mismatch.toFixed(2)}%</span></div>
        `);
      }
    });

    if (metric === "lift") {
      legendEl.innerHTML = `<span>−${maxAbs.toFixed(2)} pp (Ctrl higher)</span><div class="heatmap-bar" style="background:linear-gradient(90deg, rgba(79,70,229,0.88), rgba(226,232,240,0.4), rgba(13,148,136,0.88))"></div><span>+${maxAbs.toFixed(2)} pp (Trt higher)</span>`;
    } else if (metric === "mismatch") {
      legendEl.innerHTML = `<span>${minV.toFixed(2)}%</span><div class="heatmap-bar" style="background:linear-gradient(90deg, rgba(217,119,6,0.08), rgba(217,119,6,0.92))"></div><span>${maxV.toFixed(2)}%</span>`;
    } else if (metric === "traffic") {
      legendEl.innerHTML = `<span>${fmtNum(minV)}</span><div class="heatmap-bar" style="background:linear-gradient(90deg, rgba(79,70,229,0.08), rgba(79,70,229,0.90))"></div><span>${fmtNum(maxV)}</span>`;
    } else {
      legendEl.innerHTML = `<span>${minV.toFixed(2)}%</span><div class="heatmap-bar" style="background:linear-gradient(90deg, rgba(13,148,136,0.08), rgba(13,148,136,0.92))"></div><span>${maxV.toFixed(2)}%</span>`;
    }
  }

  // ── 13. Data Hygiene Waterfall ────────────────────────────────────────────
  function renderWaterfall(container, steps) {
    const W = 620, H = 276;
    const m = { t: 28, r: 24, b: 68, l: 24 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    // Zoomed Y-scale so the 3,893 drop is visible cleanly with axis break annotation
    const yMin = 285000, yMax = 296500;
    const yS = (v) => m.t + ph - ((v - yMin) / (yMax - yMin)) * ph;
    const slot = pw / steps.length;
    const bw = Math.min(92, slot * 0.62);

    steps.forEach((s, i) => {
      const cx = m.l + i * slot + slot / 2;
      let yTop, yBot, color;
      if (s.type === "start") { yTop = yS(s.count); yBot = m.t + ph; color = cssVar("--ctrl"); }
      else if (s.type === "end") { yTop = yS(s.count); yBot = m.t + ph; color = cssVar("--pass"); }
      else {
        const prev = steps[i - 1].count;
        yTop = yS(prev); yBot = yS(s.count);
        color = cssVar("--fail");
      }
      const g = el("g", {}, svg);
      el("rect", { x: cx - bw / 2, y: yTop, width: bw, height: Math.max(4, yBot - yTop), rx: 6, fill: color, opacity: 0.9 }, g);

      const vt = el("text", { x: cx, y: yTop - 8, "text-anchor": "middle", class: "svg-label-text", fill: s.type === "drop" ? cssVar("--fail") : cssVar("--ink") }, g);
      vt.textContent = s.type === "drop" ? fmtNum(s.delta) : fmtNum(s.count);

      // Wrap label across 2 lines cleanly
      const parts = s.label.split(" ");
      const l1 = parts.slice(0, 2).join(" ");
      const l2 = parts.slice(2).join(" ");
      const t1 = el("text", { x: cx, y: m.t + ph + 18, "text-anchor": "middle", class: "svg-axis-text", style: "font-weight:600" }, g);
      t1.textContent = l1;
      if (l2) {
        const t2 = el("text", { x: cx, y: m.t + ph + 32, "text-anchor": "middle", class: "svg-axis-text" }, g);
        t2.textContent = l2;
      }

      bindHover(g, () => `
        <div class="tt-title">${s.label}</div>
        <div class="tt-row"><span class="tt-label">Rows Remaining</span><span class="tt-val">${fmtNum(s.count)}</span></div>
        ${s.delta ? `<div class="tt-row"><span class="tt-label">Removed</span><span class="tt-val">${fmtNum(s.delta)}</span></div>` : ""}
      `);
    });

    const axisBreak = el("text", { x: m.l, y: H - 6, class: "svg-axis-text" }, svg);
    axisBreak.textContent = "Note: y-axis zoomed (285k–296.5k) to make the 3,893 mismatch removal clearly visible.";
  }

  // ── 14. Daily Mismatch Trend ──────────────────────────────────────────────
  function renderMismatchTrend(container, daily) {
    const W = 620, H = 240;
    const m = { t: 20, r: 18, b: 38, l: 48 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);

    const avgRate = daily.reduce((s, d) => s + d.mismatches, 0) / daily.reduce((s, d) => s + d.total, 0) * 100;
    const maxR = Math.max(...daily.map((d) => d.rate * 100), 1.8);
    const ticks = niceTicks(0, maxR * 1.15, 4);
    const y1 = ticks[ticks.length - 1];
    const yS = (v) => m.t + ph - (v / y1) * ph;
    const grpW = pw / daily.length;

    ticks.forEach((t) => {
      el("line", { x1: m.l, x2: W - m.r, y1: yS(t), y2: yS(t), stroke: cssVar("--chart-grid"), "stroke-width": 1 }, svg);
      const tx = el("text", { x: m.l - 8, y: yS(t) + 3.5, "text-anchor": "end", class: "svg-axis-text" }, svg);
      tx.textContent = `${t.toFixed(1)}%`;
    });

    el("line", { x1: m.l, x2: W - m.r, y1: yS(avgRate), y2: yS(avgRate), stroke: cssVar("--warn"), "stroke-width": 1.6, "stroke-dasharray": "5,4" }, svg);

    daily.forEach((d, i) => {
      const r = d.rate * 100;
      const cx = m.l + i * grpW + grpW / 2;
      const bar = el("rect", {
        x: cx - grpW * 0.34, y: yS(r), width: grpW * 0.68, height: m.t + ph - yS(r),
        rx: 3, fill: cssVar("--warn"), opacity: 0.78
      }, svg);
      if (i % 4 === 0 || i === daily.length - 1) {
        const tx = el("text", { x: cx, y: m.t + ph + 18, "text-anchor": "middle", class: "svg-axis-text" }, svg);
        tx.textContent = d.date.slice(5);
      }
      bindHover(bar, () => `
        <div class="tt-title">${d.date}</div>
        <div class="tt-row"><span class="tt-label">Mismatch Rate</span><span class="tt-val">${r.toFixed(2)}%</span></div>
        <div class="tt-row"><span class="tt-label">Mismatched Rows</span><span class="tt-val">${fmtNum(d.mismatches)} / ${fmtNum(d.total)}</span></div>
        <div class="tt-row"><span class="tt-label">Overall Avg</span><span class="tt-val">${avgRate.toFixed(2)}%</span></div>
      `);
    });
  }

  // ── 15. Duplicate Gap Buckets Horizontal Bar ──────────────────────────────
  function renderSimpleBars(container, items, colorVar = "--ctrl") {
    const W = 560, H = 148;
    const m = { t: 10, r: 54, b: 10, l: 82 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const svg = svgRoot(container, W, H);
    const maxV = Math.max(...items.map((x) => x.count), 1);
    const rowH = ph / items.length;

    items.forEach((it, i) => {
      const y = m.t + i * rowH;
      const bh = rowH * 0.56;
      const bw = Math.max(3, (it.count / maxV) * pw);
      const lbl = el("text", { x: m.l - 10, y: y + rowH / 2 + 4, "text-anchor": "end", class: "svg-axis-text", style: "font-weight:600" }, svg);
      lbl.textContent = it.bucket;
      el("rect", { x: m.l, y: y + (rowH - bh) / 2, width: pw, height: bh, rx: 4, fill: cssVar("--surface-3") }, svg);
      el("rect", { x: m.l, y: y + (rowH - bh) / 2, width: bw, height: bh, rx: 4, fill: cssVar(colorVar), opacity: 0.88 }, svg);
      const vt = el("text", { x: m.l + bw + 8, y: y + rowH / 2 + 4, class: "svg-axis-text", style: "font-weight:700;fill:var(--ink)" }, svg);
      vt.textContent = fmtNum(it.count);
    });
  }

  // ── 16. Client-Side Event Funnel Chart ────────────────────────────────────
  function renderFunnelChart(container, steps) {
    const W = 760, H = Math.max(220, steps.length * 56 + 44);
    const m = { t: 20, r: 160, b: 20, l: 150 };
    const pw = W - m.l - m.r;
    const svg = svgRoot(container, W, H);
    const maxN = Math.max(steps[0].users, 1);

    steps.forEach((s, i) => {
      const y = m.t + i * 56;
      const frac = s.users / maxN;
      const bw = Math.max(12, frac * pw);
      const bx = m.l + (pw - bw) / 2;
      const g = el("g", {}, svg);
      el("rect", { x: bx, y, width: bw, height: 36, rx: 8, fill: i === steps.length - 1 ? cssVar("--pass") : cssVar("--ctrl"), opacity: 0.9 - i * 0.1 }, g);

      const name = el("text", { x: m.l - 12, y: y + 22, "text-anchor": "end", class: "svg-label-text" }, g);
      name.textContent = s.stage;
      const inner = el("text", { x: m.l + pw / 2, y: y + 22, "text-anchor": "middle", fill: "#fff", style: "font-size:12px;font-weight:700" }, g);
      inner.textContent = `${fmtNum(s.users)} (${(frac * 100).toFixed(1)}%)`;

      const rightTxt = el("text", { x: m.l + pw + 12, y: y + 22, class: "svg-axis-text", style: "font-weight:600" }, g);
      rightTxt.textContent = i === 0 ? "100% entry" : `${(s.stepConv * 100).toFixed(1)}% step · −${(s.dropoff * 100).toFixed(1)}% drop`;

      bindHover(g, () => `
        <div class="tt-title">${s.stage}</div>
        <div class="tt-row"><span class="tt-label">Unique Users</span><span class="tt-val">${fmtNum(s.users)}</span></div>
        <div class="tt-row"><span class="tt-label">From Entry</span><span class="tt-val">${(frac * 100).toFixed(2)}%</span></div>
        ${i > 0 ? `<div class="tt-row"><span class="tt-label">Step Drop-off</span><span class="tt-val">−${(s.dropoff * 100).toFixed(2)}%</span></div>` : ""}
      `);
    });
  }

  return {
    renderComparisonBars,
    renderSrmBalance,
    renderDailyTrend,
    renderLiftFan,
    renderZDistribution,
    renderBayesianPosterior,
    renderSequential,
    renderForest,
    renderPowerCurve,
    renderDowBars,
    renderHourlyChart,
    renderHeatmap,
    renderWaterfall,
    renderMismatchTrend,
    renderSimpleBars,
    renderFunnelChart,
    fmtNum,
    fmtPct,
    fmtPp,
  };
})();
