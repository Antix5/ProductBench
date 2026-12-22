const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const contexts = ["base", "product_type", "shelf_category"];
const controls = [
  "search",
  "type",
  "provider",
  "context",
  "weights",
  "reason",
  "budget",
  "view",
];
let data = [],
  task = "rerank",
  sort = "score",
  direction = -1,
  visible = [];

function row(item) {
  const local = item.type === "local_reranker";
  const type = local ? "Local" : item.type === "decision" ? "Decision" : "LLM";
  const provider = local ? "Local" : item.id.split("/")[0];
  const value = task === "aug" ? item.aug_score : item.rerank_dist;
  const price = item["avg_" + task + "_cost"];
  return {
    item,
    type,
    provider,
    model: item.model,
    effort: item.effort
      ? item.effort[0].toUpperCase() + item.effort.slice(1)
      : null,
    context: item.scenario || "base",
    score: Number.isFinite(value)
      ? 100 * (task === "aug" ? value : 1 - value)
      : null,
    cost:
      Number.isFinite(price) &&
      (price || item.type || item.id?.includes(":free"))
        ? price * 1000
        : null,
    p50: item[task + "_p50"],
    p95: item[task + "_p95"],
  };
}

let showAll = false;

function chart() {
  const mode = $("view").value,
    plot = $("plot");
  plot.hidden = !["cost", "p50"].includes(mode);
  if (plot.hidden) return;
  const points = visible
    .filter((r) => r[mode] != null)
    .sort((a, b) => a[mode] - b[mode] || b.score - a.score);
  if (!points.length) {
    plot.textContent = "No measurements available for this selection.";
    return;
  }
  // Keep exact ties together. A cheaper model with the same score dominates.
  let best = -Infinity,
    bestAt;
  const frontier = points
    .filter((r) => {
      if (r.score > best) {
        best = r.score;
        bestAt = r[mode];
      }
      return r.score === best && r[mode] === bestAt;
    })
    .reverse();
  const price = mode === "cost";
  const metric = price ? "Cost / 1K" : "P50 (ms)";
  const score = task === "aug" ? "Label score" : "nDCG";
  const label = (r) =>
    r.model.replace(/deepseek/i, "DeepSeek") +
    (r.effort ? " · " + r.effort : "");
  const amount = (r) =>
    price
      ? r.cost === 0
        ? "Free"
        : "$" + r.cost.toFixed(5)
      : r.p50.toFixed(1);
  const title = (r) =>
    esc(
      label(r) +
        " · " +
        r.score.toFixed(3) +
        " · " +
        amount(r) +
        (price ? "" : " ms"),
    );
  plot.innerHTML = `
    <div class="plot-top"><h3>${price ? "Price" : "Latency"} vs performance</h3>
      <button id="scope" aria-pressed="${showAll}">${showAll ? "Frontier only" : "All models (" + points.length + ")"}</button></div>
    <p class="plot-note">Each highlighted model has the highest score at its ${price ? "price" : "latency"} or lower. Select a model to inspect its results.</p>
    <div class="plot-layout">
      <div class="axis-label">${score} ↑</div>
      <div class="front-head"><span>Frontier models</span><span>${score}</span><span>${metric}</span></div>
      <div id="canvas"></div><div class="front-list"></div>
      <div class="x-label">${price ? "USD per 1,000 requests" : "Median latency (ms)"} →</div>
    </div>`;
  $("scope").onclick = () => {
    showAll = !showAll;
    chart();
    $("scope").focus({ preventScroll: true });
  };
  const list = plot.querySelector(".front-list");
  list.innerHTML = frontier
    .map(
      (r, i) =>
        `<button data-index="${i}" title="${title(r)}"><span>${esc(r.model.replace(/deepseek/i, "DeepSeek"))}${r.effort ? ` <small>· ${esc(r.effort)}</small>` : ""}</span><b>${r.score.toFixed(3)}</b><span>${amount(r)}</span></button>`,
    )
    .join("");
  const canvas = $("canvas");
  const width = canvas.clientWidth;
  const compact = plot.clientWidth < 760;
  const height = Math.max(270, frontier.length * (compact ? 52 : 39));
  list.style.height = height + "px";
  const shown = showAll ? points : frontier;
  const top = Math.max(...shown.map((r) => r.score)),
    bottom = Math.min(...shown.map((r) => r.score));
  const pad = Math.max((top - bottom) * 0.08, 0.04);
  const high = Math.min(100, top + pad),
    low = Math.max(0, bottom - pad);
  const left = compact ? 33 : 51,
    right = width - (compact ? 20 : 70);
  const max = Math.max(...shown.map((r) => r[mode])) || 1;
  const X = (value) => left + ((right - left) * value) / max;
  const Y = (value) => 12 + ((height - 24) * (high - value)) / (high - low);
  const decimals = high - low < 1 ? 2 : high - low < 10 ? 1 : 0;
  let svg = `<svg width="${width}" height="${height + 29}" role="group" aria-label="${metric} versus ${score}">`;
  const ticks = compact ? 2 : 5;
  for (let i = 0; i <= ticks; i++) {
    const value = (max * i) / ticks;
    svg += `<text x="${X(value)}" y="${height + 20}" text-anchor="middle">${price ? "$" : ""}${value.toFixed(price ? (max < 0.1 ? 3 : 2) : 0)}</text>`;
  }
  for (let i = 0; i <= 4; i++) {
    const value = high - (i * (high - low)) / 4;
    svg += `<path stroke="#e6ebeb" d="M${left} ${Y(value)}H${right}"/><text x="${left - 5}" y="${Y(value) + 4}" text-anchor="end">${value.toFixed(decimals)}</text>`;
  }
  if (showAll)
    for (const r of points) {
      if (frontier.includes(r)) continue;
      svg += `<circle cx="${X(r[mode])}" cy="${Y(r.score)}" r="4" fill="#9faeb9" fill-opacity=".72"><title>${title(r)}</title></circle>`;
    }
  svg += `<polyline stroke="#007861" stroke-width="2" fill="none" points="${frontier.map((r) => X(r[mode]) + "," + Y(r.score)).join(" ")}"/>`;
  const buttons = [...list.children];
  frontier.forEach((r, i) => {
    const x = X(r[mode]),
      y = Y(r.score),
      target =
        buttons[i].getBoundingClientRect().top -
        list.getBoundingClientRect().top +
        buttons[i].offsetHeight / 2;
    svg += `<g data-index="${i}"><path class="guide" d="M${x} ${y} H${right + 3} L${width - 5} ${target}"/><circle cx="${x}" cy="${y}" r="5"><title>${title(r)}</title></circle></g>`;
  });
  canvas.innerHTML = svg + "</svg>";
  buttons.forEach((button, i) => {
    const marker = canvas.querySelector('[data-index="' + i + '"]');
    const highlight = (active) => {
      marker.classList.toggle("highlight", active);
      button.classList.toggle("highlight", active);
      if (active) marker.parentNode.append(marker);
    };
    for (const element of [button, marker]) {
      element.onmouseenter = () => highlight(true);
      element.onmouseleave = () => highlight(false);
      element.onclick = () => details(frontier[i]);
    }
    button.onfocus = () => highlight(true);
    button.onblur = () => highlight(false);
  });
}
let lastWidth;
new ResizeObserver(([entry]) => {
  if (entry.contentRect.width && entry.contentRect.width !== lastWidth) {
    lastWidth = entry.contentRect.width;
    chart();
  }
}).observe($("plot"));
function render() {
  const all = data.map(row).filter((r) => r.score != null);
  const compare = $("view").value === "contexts";
  const lookup = new Map(
    all.map((r) => [[r.item.id || r.model, r.context].join("|"), r.score]),
  );
  visible = all.filter(
    (r) =>
      r.context === $("context").value &&
      (r.model + " " + r.provider)
        .toLowerCase()
        .includes($("search").value.toLowerCase().trim()) &&
      (!$("budget").value ||
        (r.cost != null && r.cost <= Number($("budget").value))) &&
      (!$("weights").value ||
        String(r.item.open_weights) === $("weights").value) &&
      (!$("reason").value ||
        r.item.effort === $("reason").value.toLowerCase()) &&
      ["type", "provider"].every(
        (k) => !$(k).value || $(k).value === r[k].toString(),
      ),
  );
  $("clear").hidden = !controls.some(
    (k) =>
      k !== "view" &&
      ($(k).tagName === "SELECT" ? $(k).selectedIndex > 0 : $(k).value),
  );
  $("metricNote").textContent = compare
    ? "Scores by context"
    : task === "aug"
      ? "132 labels per model. Hover over a cell to inspect a grade."
      : "60 queries per model. Hover over a cell to inspect a score.";
  document.querySelector(".legend").hidden = compare;
  $("view").style.width = $("view").value === "table" ? "141px" : "230px";
  const latency = visible.some((r) => r.p50 != null);
  const columns = {
    model: "Model",
    type: "Type",
    effort: "Reasoning",
    score: task === "aug" ? "Label score" : "nDCG",
    ...(compare
      ? {
          base: "No context",
          product_type: "Product type",
          shelf_category: "Shelf category",
        }
      : {
          results: task === "aug" ? "Label grades" : "Query scores",
          cost: "Cost / 1K",
          ...(latency ? { p50: "P50 (ms)", p95: "P95 (ms)" } : {}),
        }),
  };
  if (!columns[sort]) {
    sort = "score";
    direction = -1;
  }
  visible.forEach((r) =>
    contexts.forEach(
      (c) => (r[c] = lookup.get([r.item.id || r.model, c].join("|"))),
    ),
  );
  visible.sort((a, b) => {
    const u = a[sort],
      v = b[sort];
    if (u == null || v == null) return Number(u == null) - Number(v == null);
    if (sort === "effort") {
      const levels = ["None", "Minimal", "Low", "Medium", "High", "Max", "Default"];
      return direction * (levels.indexOf(u) - levels.indexOf(v));
    }
    return direction * (typeof u === "string" ? u.localeCompare(v) : u - v);
  });
  $("count").textContent =
    visible.length + (visible.length === 1 ? " entry" : " entries");
  $("head").innerHTML =
    "<tr><th>#</th>" +
    Object.entries(columns)
      .map(([k, v]) =>
        k === "results"
          ? '<th class="strip">' + v + "</th>"
          : '<th><button data-sort="' +
            k +
            '">' +
            v +
            (k === sort ? (direction === 1 ? " ↑" : " ↓") : "") +
            "</button></th>",
      )
      .join("") +
    "</tr>";
  $("rows").innerHTML =
    visible
      .map((r, i) => {
        const src =
          "assets/" +
          encodeURIComponent(r.provider) +
          (r.provider === "thinkingmachines" ? ".png" : ".svg");
        const icon =
          r.type === "Local"
            ? '<span class="empty"></span>'
            : '<img src="' +
              src +
              '" width="21" height="21" alt="' +
              esc(r.provider) +
              '" title="' +
              esc(r.provider) +
              '">';
        const items =
          r.item.details?.[
            task === "aug" ? "label_augmentation" : "product_reranking"
          ] || [];
        const strip = compare
          ? ""
          : '<td class="strip"><div class="heat">' +
            items
              .map((d, j) => {
                const score = task === "aug" ? d.score : 1 - d.distance;
                const tone =
                  score >= 0.99999
                    ? 4
                    : score >= 0.9
                      ? 3
                      : score >= 0.75
                        ? 2
                        : score >= 0.5
                          ? 1
                          : 0;
                return (
                  '<i class="t' +
                  tone +
                  '" title="' +
                  esc(
                    j +
                      1 +
                      ". " +
                      (d.query || d.input) +
                      " · " +
                      (score * 100).toFixed(1),
                  ) +
                  '"></i>'
                );
              })
              .join("") +
            "</div></td>";
        const cells = (
          compare ? contexts : latency ? ["cost", "p50", "p95"] : ["cost"]
        )
          .map(
            (k) =>
              "<td>" +
              (r[k] == null
                ? "—"
                : k === "cost"
                  ? r.cost === 0
                    ? "Free"
                    : "$" + r.cost.toFixed(4)
                  : r[k].toFixed(compare ? 2 : 0)) +
              "</td>",
          )
          .join("");
        return (
          "<tr><td>" +
          (i + 1) +
          '</td><td><button class="model" data-index="' +
          i +
          '">' +
          icon +
          esc(r.model.replace(/deepseek/i, "DeepSeek")) +
          (r.effort ? "<small>" + esc(r.effort) + "</small>" : "") +
          '</button></td><td><span class="badge ' +
          r.type +
          '">' +
          r.type +
          '</span></td><td class="effort">' +
          esc(r.effort || (r.type === "LLM" ? "—" : "N/A")) +
          '</td><td class="metric">' +
          r.score.toFixed(2) +
          "</td>" +
          strip +
          cells +
          "</tr>"
        );
      })
      .join("") ||
    '<tr><td colspan="9">No matching results. Try resetting the filters.</td></tr>';
  $("hint").textContent =
    "Higher scores are better. Select a model for per-example results. " +
    (compare
      ? "The first score uses the selected context."
      : "Missing measurements are shown as —.");
  chart();
}

function details(r) {
  const item = r.item,
    aug = task === "aug";
  const examples =
    item.details?.[aug ? "label_augmentation" : "product_reranking"] || [];
  $("examples").innerHTML =
    "<h2>" +
    esc(r.model.replace(/deepseek/i, "DeepSeek")) +
    "</h2><p>" +
    esc(r.provider) +
    " · " +
    esc($("context").selectedOptions[0].text) +
    " · " +
    r.score.toFixed(2) +
    (item.effort ? " · Reasoning " + esc(item.effort) : "") +
    "</p><p>" +
    esc(
      [
        r.p50 != null
          ? "P50 " +
            Math.round(r.p50) +
            " ms · P95 " +
            Math.round(r.p95) +
            " ms"
          : null,
        item.params && item.params !== "Unknown" ? item.params : null,
        aug ? null : "Mean distance " + item.rerank_dist.toFixed(5),
        item.note,
      ]
        .filter(Boolean)
        .join(" · "),
    ) +
    "</p>" +
    examples
      .map(
        (d, i) =>
          "<article><strong>" +
          (i + 1) +
          ". " +
          esc(aug ? d.input : d.query) +
          "</strong>" +
          (aug
            ? "<p>Prediction — " +
              esc(d.output) +
              "</p><p>Reference — " +
              esc(d.ground_truth) +
              "</p>Score " +
              esc(d.score)
            : "<ol>" +
              d.reranked_indices
                .map(
                  (j) =>
                    "<li>" +
                    esc(d.products[j]) +
                    (r.type === "Decision" ? " · " + esc(d.scores[j]) : "") +
                    "</li>",
                )
                .join("") +
              "</ol>Distance " +
              esc(d.distance)) +
          (d.raw_output
            ? "<details><summary>Raw output</summary><p>" +
              esc(d.raw_output) +
              "</p></details>"
            : "") +
          "</article>",
      )
      .join("");
  $("detail").showModal();
  $("detail").scrollTop = 0;
}

async function start() {
  const sets = await Promise.all(
    ["BENCHMARK", "RERANKER", "UPDATE"].map(async (name) => {
      const response = await fetch(name + "_RESULTS.json");
      if (!response.ok) throw Error(name);
      return response.json();
    }),
  );
  data = sets.flat();
  $("provider").add(new Option("All providers", ""));
  [...new Set(data.map((item) => row(item).provider))]
    .sort()
    .forEach((p) => $("provider").add(new Option(p, p)));
  controls.forEach((k) => ($(k).oninput = render));
  $("tasks").onclick = (e) => {
    if (!e.target.dataset.task) return;
    task = e.target.dataset.task;
    for (const button of $("tasks").children)
      button.setAttribute("aria-pressed", String(button === e.target));
    $("type").value = "";
    $("type").disabled = task === "aug";
    $("provider").value = "";
    render();
  };
  $("filters").onclick = () => {
    $("more").hidden = !$("more").hidden;
    $("filters").setAttribute("aria-expanded", String(!$("more").hidden));
  };
  $("clear").onclick = () => {
    controls.forEach((k) =>
      $(k).tagName === "SELECT" ? ($(k).selectedIndex = 0) : ($(k).value = ""),
    );
    sort = "score";
    direction = -1;
    render();
  };
  $("export").onclick = () => {
    const fields = [
      "model",
      "provider",
      "type",
      "effort",
      "context",
      "score",
      "cost",
      "p50",
      "p95",
      ...contexts,
    ];
    const csv = [fields, ...visible.map((r) => fields.map((k) => r[k] ?? ""))]
      .map((line) =>
        line.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(","),
      )
      .join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = "productbench-" + task + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  $("head").onclick = (e) => {
    const key = e.target.dataset.sort;
    if (key) {
      direction =
        sort === key
          ? -direction
          : key === "score" || contexts.includes(key)
            ? -1
            : 1;
      sort = key;
      render();
    }
  };
  $("rows").onclick = (e) => {
    const button = e.target.closest("button");
    if (button) details(visible[button.dataset.index]);
  };
  const params = new URLSearchParams(location.search);
  $("search").value = params.get("q") || "";
  if (["contexts", "cost", "p50"].includes(params.get("view")))
    $("view").value = params.get("view");
  if (params.get("task") === "aug")
    document.querySelector('[data-task="aug"]').click();
  else render();
}
start().catch((e) => {
  console.error(e);
  $("count").textContent = "Could not load results. Please refresh.";
});
