(function (root) {
  "use strict";

  const model = root.Notebook;
  const resultNames = { independent: "独立做对", helped: "提示后做对", retry: "仍然卡住" };
  const stages = { targeted: "针对练习", transfer: "换题复查" };
  const causes = { ...Object.fromEntries(Object.entries(model.causes).map(([key, row]) => [key, row.label])),
    unknown: "待确认", start: "不会起步" };

  function remember(record, previous, source, at = Date.now()) {
    const cause = record.confirmed ? record.cause : "unknown";
    if ((!previous && cause === "unknown") ||
      (previous && cause === (previous.confirmed ? previous.cause : "unknown"))) return;
    const history = record.classifications || [];
    const prior = history.length === 0 && previous?.confirmed ?
      [{ at: previous.confirmedAt ?? previous.created, cause: previous.cause, source: "diagnosis" }] : [];
    record.classifications = [...history, ...prior, { at, cause, source }].slice(-40);
  }

  function classify(record, cause, source) {
    if (!Object.hasOwn(causes, cause) || (record.confirmed && record.cause === cause) ||
      (!record.confirmed && cause === "unknown")) return;
    const previous = { confirmed: record.confirmed, cause: record.cause, confirmedAt: record.confirmedAt, created: record.created };
    const at = Date.now();
    record.cause = cause;
    record.confirmed = cause !== "unknown";
    if (record.confirmed) record.confirmedAt = at;
    record.basis = cause === "unknown" ? "" : source === "batch" ? "家长批量分类。" : "家长手动分类。";
    record.observation = "unsure";
    record.marked = ["", ""];
    remember(record, previous, source, at);
  }

  function counts(records) {
    const tally = Object.fromEntries(Object.keys(causes).map(key => [key, 0]));
    for (const record of records) tally[record.confirmed ? record.cause : "unknown"]++;
    return tally;
  }

  function timeline(records) {
    return records.flatMap(record => {
      const events = [{ at: record.created, kind: "录入" }];
      if (record.classifications?.length) {
        events.push(...record.classifications.map(entry => ({ at: entry.at, kind: sources[entry.source], result: causes[entry.cause] })));
      } else if (record.confirmed) {
        events.push({ at: record.confirmedAt || record.created, kind: "确认错因", result: causes[record.cause] });
      }
      events.push(...record.attempts.map(entry => ({
        at: entry.at, kind: entry.reviewRound === 2 ? "第二次换题复查" : stages[entry.phase],
        result: resultNames[entry.result] + (entry.confidence ? " / " + model.confidenceLabels[entry.confidence] : "")
      })));
      for (const variant of record.variants || []) {
        if (variant.at) events.push({ at: variant.at, kind: "保存变式", result: variant.source === "AI" ? "AI 草稿经确认" : "手工录入" });
      }
      return events.map(event => ({ ...event, record }));
    }).sort((a, b) => b.at - a.at);
  }

  const sources = { manual: "家长分类", batch: "批量分类", diagnosis: "确认错因", ai: "采纳 AI 建议" };
  const knownTopic = record => model.topics[record.topic]?.label || "其他考点";
  const localTopic = record => record.topic === "other" && record.customTopic ? record.customTopic : knownTopic(record);
  const knownSubject = record => model.senior.subjects.includes(record.subject) ? record.subject : model.topics[record.topic]?.subject || "其他";
  const day = value => new Date(value).toISOString().slice(0, 10);

  function context(records, topic) {
    if (!records.length) return "";
    const tally = counts(records);
    const grouped = new Map();
    let independent = 0;
    let tried = 0;
    for (const row of records) {
      const plan = model.planFor(row);
      tried += row.attempts.length;
      if (plan.phase === "complete") independent++;
      if (!row.confirmed || row.cause === "unknown" || plan.phase === "complete") continue;
      const label = knownSubject(row) + " / " + knownTopic(row) + " / " + causes[row.cause];
      grouped.set(label, (grouped.get(label) || 0) + 1);
    }
    const latest = timeline(records).filter(event => event.kind !== "录入");
    const chosen = topic ? [...latest.filter(event => event.record.topic === topic),
      ...latest.filter(event => event.record.topic !== topic)] : latest;
    return [
      "学习历史仅供调整追问与练习，当前证据优先。",
      "累计错题 " + records.length + "，练习记录 " + tried + "，已完成复查 " + independent + "。",
      "当前错因分布：" + Object.entries(tally).filter(([, n]) => n).map(([key, n]) => causes[key] + " " + n).join("、"),
      "仍需巩固：" + ([...grouped].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, n]) => name + " " + n + "道").join("；") || "暂无已确认记录"),
      "近期记录：" + (chosen.slice(0, 6).map(event =>
        day(event.at) + " " + knownTopic(event.record) + " " + event.kind + " " + (event.result || "")).join("；") || "暂无")
    ].join("\n").slice(0, 1200);
  }

  function markdown(profile, records) {
    const plain = value => String(value || "").replace(/[\r\n]/g, " ").replace(/[<>&]/g, char => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[char]);
    const lines = timeline(records).map(event =>
      "- " + day(event.at) + " · " + plain(event.record.subject || "数学") + " · " + plain(localTopic(event.record)) +
      " · " + event.kind + (event.result ? " · " + event.result : ""));
    const reviews = (profile.learningReviews || []).slice().reverse().map(review =>
      "- " + day(review.at) + " · " + plain(review.text));
    return ["# 学习日志 · " + plain(profile.name), "", "年级：" + profile.grade, "",
      ...Object.entries(counts(records)).filter(([, n]) => n).map(([key, n]) => "- " + causes[key] + "：" + n + " 道"),
      "", "## 学习时间线", "", ...lines, ...(reviews.length ? ["", "## 阶段复盘", "", ...reviews] : []), ""].join("\n");
  }

  root.LearningPath = { causes, remember, classify, counts, timeline, localTopic, context, markdown };
})(globalThis);
