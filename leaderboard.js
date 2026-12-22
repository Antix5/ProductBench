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
      esc(r.model) +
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
  const latency = visible.some((r) => r.p50 != null);
  const columns = {
    model: "Model",
    type: "Type",
    score: task === "aug" ? "Label score" : "nDCG",
    ...(compare
      ? {
          base: "No context",
          product_type: "Product type",
          shelf_category: "Shelf category",
        }
      : {
          cost: "USD / 1K",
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
    return direction * (typeof u === "string" ? u.localeCompare(v) : u - v);
  });
  $("count").textContent =
    visible.length + " model" + (visible.length === 1 ? "" : "s");
  $("head").innerHTML =
    "<tr><th>#</th>" +
    Object.entries(columns)
      .map(
        ([k, v]) =>
          '<th><button data-sort="' +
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
        const color = palette[r.provider.charCodeAt(0) % palette.length];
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
          '"><span class="mark" title="' +
          esc(r.provider) +
          '" style="--color:' +
          color +
          '">' +
          esc(
            r.provider
              .replace(/[^a-z0-9]/gi, "")
              .slice(0, 2)
              .toUpperCase(),
          ) +
          "</span>" +
          esc(r.model) +
          '</button></td><td><span class="badge ' +
          r.type +
          '">' +
          r.type +
          '</span></td><td><div class="metric"><span class="track"><i style="width:' +
          r.score +
          '%"></i></span><b>' +
          r.score.toFixed(2) +
          "</b></div></td>" +
          cells +
          "</tr>"
        );
      })
      .join("") ||
    '<tr><td colspan="7">No matching results. Try resetting the filters.</td></tr>';
  $("hint").textContent =
    "Higher scores are better. Select a model for per-example results. " +
    (compare
      ? "The bar shows the selected context."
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
    esc(r.model) +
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
  };
  $("clear").onclick = () => {
    controls.forEach((k) =>
      $(k).tagName === "SELECT" ? ($(k).selectedIndex = 0) : ($(k).value = ""),
    );
    sort = "score";
    direction = -1;
    render();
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
  render();
}
start().catch((e) => {
  console.error(e);
  $("count").textContent = "Could not load results. Please refresh.";
});
