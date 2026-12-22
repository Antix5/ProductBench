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
const palette = ["#2556dc", "#8344bc", "#0e786e", "#ad4a18", "#42506a"];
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
  const max = Math.max(0.001, ...points.map((r) => r[mode]));
  const floor = Math.floor(Math.min(...points.map((r) => r.score), 99));
  const x = (r) => 60 + (870 * r[mode]) / max,
    y = (r) => 20 + (238 * (100 - r.score)) / (100 - floor);
  let best = -Infinity;
  const frontier = points.filter((r) => {
    if (r.score <= best) return false;
    best = r.score;
    return true;
  });
  let svg =
    '<svg viewBox="0 0 990 305" role="img" aria-label="Score versus ' +
    mode +
    '">';
  for (let i = 0; i <= 5; i++) {
    const a = 60 + 174 * i,
      b = 20 + (238 * i) / 5;
    svg +=
      '<path stroke="#e4e9f1" d="M60 ' +
      b +
      'H930"/><text x="8" y="' +
      (b + 4) +
      '">' +
      (100 - (i * (100 - floor)) / 5).toFixed(1) +
      '</text><text text-anchor="middle" x="' +
      a +
      '" y="282">' +
      ((max * i) / 5).toFixed(mode === "cost" ? 3 : 0) +
      "</text>";
  }
  svg +=
    '<polyline stroke="#2556dc" fill="none" stroke-dasharray="4 3" points="' +
    frontier.map((r) => x(r) + "," + y(r)).join(" ") +
    '"/>';
  for (const r of points)
    svg +=
      '<circle cx="' +
      x(r) +
      '" cy="' +
      y(r) +
      '" r="5" fill="' +
      palette[["LLM", "Decision", "Local"].indexOf(r.type)] +
      '" opacity=".78"><title>' +
      esc(r.model.replace(/deepseek/i, "DeepSeek")) +
      (r.effort ? " · " + esc(r.effort) : "") +
      " · " +
      r.score.toFixed(2) +
      " · " +
      r[mode].toFixed(3) +
      "</title></circle>";
  plot.innerHTML =
    "<strong>Score ↑ &nbsp; / &nbsp; " +
    (mode === "cost" ? "USD per 1,000 requests" : "Median latency (ms)") +
    " →</strong>" +
    svg +
    "</svg>Dashed line shows the best score available at each budget. Hover for details.";
}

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
      const levels = ["None", "Minimal", "Low", "Medium", "High", "Max"];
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
  if (params.get("view") === "contexts") $("view").value = "contexts";
  if (params.get("task") === "aug")
    document.querySelector('[data-task="aug"]').click();
  else render();
}
start().catch((e) => {
  console.error(e);
  $("count").textContent = "Could not load results. Please refresh.";
});
