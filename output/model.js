(function (root) {
  "use strict";

  const senior = typeof module !== "undefined" ? require("./highschool.js") : root.SeniorCurriculum;
  const causes = {
    concept: { label: "原理理解有误", stage: "理解规则", next: "先用图或一个反例说清规则，再练一道基础题。", search: "原理 图示 例题" },
    modeling: { label: "读题或建模困难", stage: "读题列式", next: "先圈出已知量和所求量，只练列式。", search: "数量关系 列式 应用题" },
    method: { label: "方法知道，步骤不熟", stage: "执行步骤", next: "只练卡住的一步，再回到完整题。", search: "分步练习 解题步骤" },
    calculation: { label: "计算或抄写失误", stage: "计算检查", next: "做一题短算式，把每一步写清，再用估算或代回检查。", search: "基础计算 验算" },
    start: { label: "不会起步，原因待确认", stage: "寻找第一步", next: "先做一道前置小题，看孩子能否说出第一步。", search: "基础 入门 例题" },
    unknown: { label: "信息不足", stage: "还未确认", next: "收起答案，让孩子再做一遍，记下最早卡住的地方。", search: "基础 练习" }
  };

  function question(prompt, options, correct, explain) {
    return { prompt, options: options.split("|"), correct, explain };
  }

  const fraction = {
    label: "异分母分数加法", terms: ["分数", "通分", "异分母", "等值分数"],
    probes: [
      question("把一张纸均分成 4 份，1 份和 2 份合起来占整张纸的多少？", "2/4|3/4|3/8", 1, "每份大小都是四分之一，合起来是三个四分之一。"),
      question("要计算 1/2 + 1/3，第一步怎样把两种小份变成一样大？", "把分母直接相加|两个分数都改写成以 6 为分母的等值分数|两个分子都乘 6", 1, "1/2 = 3/6，1/3 = 2/6。分母相同后可以数相同大小的份。")
    ],
    targeted: {
      concept: question("用纸条拼一拼。1/2 张纸和 1/4 张纸合起来，等于几个 1/4？", "2 个|3 个|4 个", 1, "1/2 张纸等于 2 个 1/4，加上 1 个就是 3 个。"),
      modeling: question("一壶水上午喝了整壶的 1/3，下午喝了整壶的 1/6。问两次一共喝了整壶的几分之几，怎样列式？", "1/3 − 1/6|1/3 + 1/6|1 − 1/6", 1, "两次都以同一壶为整体，求两次一共喝了多少，用加法。"),
      method: question("计算 2/5 + 1/10 时，先把 2/5 改写成哪个分数？", "2/10|4/10|5/10", 1, "分母和分子同时乘 2，得到 4/10。"),
      calculation: question("已通分为 9/12 + 2/12。算出结果，并用 9 + 2 检查分子。", "10/12|11/12|11/24", 1, "同分母相加，分母不变，分子是 9 + 2 = 11。"),
      start: question("把二分之一等分成两个同样小的部分，每小部分是整个的几分之几？", "1/2|1/3|1/4", 2, "整个可以分成四份同样小的部分，所以每份是四分之一。")
    },
    transfer: [
      question("小禾上午读了全书的 1/3，下午又读了全书的 1/4。今天一共读了全书的几分之几？先在纸上写为什么要通分。", "2/7|5/12|7/12", 2, "同一本书是整体。换成十二分之一作单位，4/12 + 3/12 = 7/12。"),
      question("做手工用掉一卷彩带的 3/8，包礼物再用掉整卷的 1/4。两次共用掉整卷的几分之几？", "4/12|5/8|4/8", 1, "1/4 等于 2/8，所以一共用掉 3/8 + 2/8 = 5/8。")
    ]
  };

  const relation = {
    label: "数量关系与列式", terms: ["一共", "还剩", "倍", "每份", "列式", "年龄"],
    probes: [
      question("每盘放 5 个桃子，放了 3 盘。哪一个数表示每盘的数量？", "3|5|15", 1, "“每盘放 5 个”表示每一份是 5 个。"),
      question("有 4 袋豆子，每袋 6 千克，又添了 2 千克。怎样求现在的重量？", "4 × (6 + 2)|4 × 6 + 2|4 + 6 + 2", 1, "先用 4 × 6 求四袋共有多重，再加上额外的 2 千克。")
    ],
    targeted: {
      concept: question("6 盒粉笔，每盒 4 支。6 × 4 中的 6 表示什么？", "总支数|一盒的支数|盒数", 2, "6 表示份数，4 表示每份的数量。"),
      modeling: question("有 5 袋糖，每袋 7 颗，另外有 3 颗散装糖。求一共多少颗，应该怎样列式？", "5 × (7 + 3)|5 × 7 + 3|5 + 7 + 3", 1, "散装的 3 颗只加一次。"),
      method: question("有 4 排椅子，每排 8 把，借走 5 把。写完整算式前，先算什么？", "4 排一共有多少把|每排剩几把|还需要摆几排", 0, "先用 4 × 8 求原有数量，再减去 5。"),
      calculation: question("列式已经核对为 6 × 7 − 8。先乘再减，结果是多少？", "34|36|42", 0, "6 × 7 = 42，42 − 8 = 34。"),
      start: question("3 个篮子，每个篮子里有 4 个球。要算总数，可以先写哪一步？", "4 + 4 + 4|3 + 4|4 − 3", 0, "把每篮 4 个球加三次。")
    },
    transfer: [
      question("美术室有 7 盒画笔，每盒 8 支。今天拿走 9 支，还有多少支？请写出每一步求什么。", "47|49|56", 0, "先算 7 × 8 = 56 支，再算 56 − 9 = 47 支。"),
      question("公交车上原有 25 人，经过两站，每站都有 3 人下车。车上还剩多少人？", "16|19|22", 1, "两站共下去 2 × 3 = 6 人，剩 25 − 6 = 19 人。")
    ]
  };

  const decimal = {
    label: "小数加减与数位", terms: ["小数", "小数点", "数位", "十分位", "百分位"],
    probes: [
      question("2.5 中的 5 表示什么？", "5 个一|5 个十分之一|5 个百分之一", 1, "小数点右边第一位是十分位。"),
      question("竖式计算 3.2 + 0.46 时，3.2 的 2 应该和哪个数对齐？", "6|4|0", 1, "2 和 4 都在十分位。")
    ],
    targeted: {
      concept: question("0.7 和 0.70 大小怎样？", "0.7 更大|0.70 更大|一样大", 2, "7 个十分之一等于 70 个百分之一。"),
      modeling: question("一段丝带长 1.8 米，另一段长 0.35 米。求两段合起来有多长，应该列什么式子？", "1.8 + 0.35|1.8 − 0.35|1.8 × 0.35", 0, "求合起来的长度，用加法。"),
      method: question("写 4.1 − 0.38 的竖式时，怎样写 4.1 更容易对齐数位？", "4.01|4.10|4.11", 1, "小数末尾补 0，数值不变。"),
      calculation: question("已对齐数位，2.45 + 1.37 等于多少？可以先估计结果接近 4。", "3.72|3.82|4.82", 1, "百分位 5 + 7 = 12，向十分位进 1，得到 3.82。"),
      start: question("0.42 中的 2 在哪一位？", "个位|十分位|百分位", 2, "小数点后第一位是十分位、第二位是百分位。")
    },
    transfer: [
      question("一桶水原有 5.2 升，用掉 1.35 升。还剩多少升？写好竖式再选择。", "3.75|3.85|4.15", 1, "把 5.2 改写为 5.20，对齐小数点相减，得到 3.85。"),
      question("两条绳子分别长 2.09 米和 0.8 米，一共多长？", "2.17 米|2.89 米|2.97 米", 1, "0.8 米写成 0.80 米，2.09 + 0.80 = 2.89。")
    ]
  };

  const topics = { fraction, relation, decimal, ...senior.topics, other: { label: "其他或待确认", terms: [] } };
  const seniorGrades = ["高一", "高二", "高三", "高中"];
  const grades = ["一年级", "二年级", "三年级", "四年级", "五年级", "六年级", "初中", ...seniorGrades, "其他"];
  const tagPresets = ["重点复练", "考前回看", "易混淆", "问老师", "课堂作业", "周测", "月考", "期中", "期末", "模拟卷", "高考真题"];
  const sources = {
    smart: { title: "国家中小学智慧教育平台", domain: "smartedu.cn", url: "https://basic.smartedu.cn/", kind: "课程与教材", detail: "查教材版本对应的课程和练习资源。" },
    pep: { title: "人民教育出版社", domain: "pep.com.cn", url: "https://www.pep.com.cn/", kind: "教材例题", detail: "从电子教材栏目定位章节例题和课后习题。" },
    shanghai: { title: "上海市教育考试院", domain: "shmeea.edu.cn", url: "https://www.shmeea.edu.cn/", kind: "考试资料", detail: "查找地区考试公开资料及试题评析。" },
    exam: { title: "中国教育考试网", domain: "neea.edu.cn", url: "https://www.neea.edu.cn/", kind: "高考正式资源", detail: "查找公开的高考试题、适应性测试及官方评析。" },
    oecd: { title: "OECD", domain: "oecd.org", url: "https://www.oecd.org/en/about/programmes/pisa/pisa-test-mathematics.html", kind: "应用拓展", detail: "查看 PISA 公开数学题，按孩子程度选择。" }
  };

  const observations = {
    misconception: { label: "说出了规则，但规则用错", cause: "concept" },
    reading: { label: "能做短算式，原题列式卡住", cause: "modeling" },
    steps: { label: "方法选对，步骤漏做或做反", cause: "method" },
    slip: { label: "列式与关键步骤正确，局部算错或抄错", cause: "calculation" },
    blank: { label: "说不会、留白或无法起步", cause: "start" },
    correct: { label: "独立重做正确", cause: "unknown" },
    unsure: { label: "还看不出原因", cause: "unknown" }
  };

  function isSenior(grade) { return seniorGrades.includes(grade); }

  function normalizeGrade(grade) {
    if (grades.includes(grade)) return grade;
    const input = String(grade || "");
    if (/^高[一二三]/.test(input)) return input.slice(0, 2);
    if (/高[中]|[十]年级/.test(input)) return "高中";
    if (/初|[七八九]年级/.test(input)) return "初中";
    return "其他";
  }

  function normalizeSubject(subject) {
    const aliases = { 生物: "生物学", 政治: "思想政治", 道法: "思想政治" };
    return Object.hasOwn(aliases, subject) ? aliases[subject] : subject;
  }

  function topicRows(grade, subject = "", book = "", current = "") {
    return Object.entries(topics).filter(([key, entry]) => {
      if (key === "other" || key === current) return true;
      const high = Object.hasOwn(senior.topics, key);
      return high === isSenior(grade) && (!high || ((!subject || subject === entry.subject) && (!book || entry.book === book)));
    });
  }

  function normalizeTags(input) {
    const values = Array.isArray(input) ? input : String(input || "").split(/[，,、;；\n]+/);
    const result = new Map();
    for (const value of values) {
      if (typeof value !== "string") continue;
      const tag = value.trim().replace(/\s+/g, " ").slice(0, 20);
      const key = tag.normalize("NFKC").toLocaleLowerCase("zh-CN");
      if (tag && !result.has(key)) result.set(key, tag);
      if (result.size === 12) break;
    }
    return [...result.values()];
  }

  function topicFor(text, grade = "", subject = "", book = "") {
    const value = String(text || "");
    if (isSenior(grade)) {
      const input = value.normalize("NFKC").toLowerCase();
      const scores = topicRows(grade, normalizeSubject(subject), book).filter(([key]) => key !== "other")
        .map(([key, row]) => [key, row.terms.reduce((sum, term) => sum + (input.includes(term.normalize("NFKC").toLowerCase()) ? term.length : 0), 0)])
        .sort((a, b) => b[1] - a[1]);
      return scores[0]?.[1] ? scores[0][0] : "other";
    }
    if (/[0-9]+\s*[/／]\s*[0-9]+/.test(value) || fraction.terms.some(term => value.includes(term))) return "fraction";
    if (/[0-9]+\.[0-9]+/.test(value) || decimal.terms.some(term => value.includes(term))) return "decimal";
    return relation.terms.some(term => value.includes(term)) ? "relation" : "other";
  }

  function infer(observation, marked, note) {
    const report = observations[observation] || observations.unsure;
    let cause = report.cause;
    let basis = report.label;
    if (cause === "start" || cause === "unknown") {
      if (marked[0] === "wrong") {
        cause = "concept";
        basis += "；第 1 道小检验答错，先检查前置原理";
      } else if (marked[0] === "right" && marked[1] === "wrong") {
        cause = "method";
        basis += "；前置小题答对，第一步的小题答错";
      }
    }
    const probeLabels = { right: "独立答对", wrong: "答错", stuck: "卡住" };
    const evidence = marked.map((mark, index) => probeLabels[mark] ? "第 " + (index + 1) + " 题" + probeLabels[mark] : "").filter(Boolean);
    if (evidence.length && cause === report.cause) basis += "；小检验：" + evidence.join("、");
    if (note.trim()) basis += "；" + note.trim();
    return { cause, basis };
  }

  const confidenceLabels = { low: "没把握", medium: "有一点把握", high: "很有把握" };

  function planFor(record, now = Date.now()) {
    if (!record.confirmed) return { phase: "diagnose", label: "待确认卡点", current: true };
    const history = (record.attempts || []).filter(attempt => attempt.at >= (record.confirmedAt || 0));
    const latest = history.at(-1);
    if (latest?.phase === "transfer" && latest.result === "independent") {
      if (latest.reviewRound !== 1) return { phase: "complete", label: "已独立通过", current: false };
      const due = latest.due;
      return { phase: "transfer", round: 2, label: due <= now ? "今天可做第二次复查" : "等待第二次复查", current: due <= now, due };
    }
    if (latest?.phase === "targeted" && latest.result !== "retry") {
      const due = latest.due;
      return { phase: "transfer", round: 1, label: due <= now ? "今天可复查" : "等待复查", current: due <= now, due };
    }
    return { phase: "targeted", label: "练习卡点", current: true };
  }

  function practiceFor(record) {
    const topic = topics[record.topic];
    if (!topic?.targeted && !topic?.drills) return null;
    if (planFor(record).phase === "transfer") {
      const used = new Set();
      let legacy = 0;
      for (const attempt of record.attempts) {
        if (attempt.phase !== "transfer") continue;
        if (attempt.questionIndex !== undefined) used.add(attempt.questionIndex);
        else if (attempt.reviewRound === undefined && !attempt.sourceUrl && !attempt.variantId) {
          used.add(legacy++ % topic.transfer.length);
        }
      }
      return topic.transfer.find((_, index) => !used.has(index)) || null;
    }
    if (topic.drills) {
      const base = ["calculation", "method", "modeling"].includes(record.cause) ? 1 : 0;
      const repeats = record.attempts.filter(a => a.phase === "targeted" && a.result === "retry").length;
      return topic.drills[(base + repeats) % topic.drills.length];
    }
    return topic.targeted[record.cause] || topic.targeted.start;
  }

  function practiceAttempt(record, result, details, at = Date.now(), immediate = false) {
    const plan = planFor(record, at);
    if (!plan.current || !["targeted", "transfer"].includes(plan.phase)) throw new Error("请在复查日回来完成这道题。");
    if (!["independent", "helped", "retry"].includes(result)) throw new Error("请选择练习结果。");
    const entry = { at, phase: plan.phase, result, note: String(details.note || "").trim(),
      explain: details.explain || "", due: at };
    if (Object.hasOwn(confidenceLabels, details.confidence)) entry.confidence = details.confidence;
    if (details.sourceTitle) entry.sourceTitle = details.sourceTitle;
    if (details.sourceUrl) entry.sourceUrl = details.sourceUrl;
    if (details.variantId) entry.variantId = details.variantId;
    if (plan.phase === "transfer") {
      entry.reviewRound = plan.round;
      const usedSource = record.attempts.some(row =>
        (entry.sourceUrl && entry.sourceUrl === row.sourceUrl) || (entry.variantId && entry.variantId === row.variantId));
      if (usedSource) throw new Error("复查请换一道之前没有练过的题。");
      if (details.question) {
        const transfer = topics[record.topic]?.transfer || [];
        const index = transfer.indexOf(details.question);
        if (index < 0 || details.question !== practiceFor(record)) throw new Error("复查题已更新，请刷新后再试。");
        entry.questionIndex = index;
      } else if (!entry.sourceUrl && !entry.variantId) {
        const reference = String(details.reference || "").normalize("NFKC").trim().replace(/\s+/g, " ");
        if (!reference || reference.length > 125) throw new Error("请填写新题的来源和题号。");
        if (record.attempts.some(row => row.practiceReference?.toLowerCase() === reference.toLowerCase())) {
          throw new Error("这道题已练过，请填写另一道题的题号。");
        }
        entry.practiceReference = reference;
      }
    }
    const waitDays = plan.phase === "targeted" && result !== "retry" ? 2 :
      plan.round === 1 && result === "independent" ? 7 : 0;
    if (!immediate && waitDays) {
      const due = new Date(at);
      due.setHours(0, 0, 0, 0);
      due.setDate(due.getDate() + waitDays);
      entry.due = +due;
    }
    return entry;
  }

  function groupsFor(records) {
    const groups = new Map();
    for (const record of records) {
      if (!record.confirmed || record.cause === "unknown") continue;
      const key = JSON.stringify([record.subject || "数学", record.topic,
        record.topic === "other" ? record.customTopic || "未命名" : "", record.cause]);
      if (!groups.has(key)) groups.set(key, { record, total: 0, recurring: 0, open: 0 });
      const row = groups.get(key);
      row.total++;
      if (record.attempts.some(a => a.result === "retry")) row.recurring++;
      if (planFor(record).phase !== "complete") row.open++;
    }
    return Array.from(groups.values()).sort((a, b) => b.open - a.open || b.total - a.total);
  }

  function domainsMatch(url, domain) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" && !parsed.username && !parsed.password &&
        (parsed.hostname === domain || parsed.hostname.endsWith("." + domain));
    } catch { return false; }
  }

  function sourceFor(url) {
    return Object.keys(sources).find(key => domainsMatch(url, sources[key].domain));
  }

  function sourceQuery(topic, cause, grade, site) {
    const name = topics[topic]?.label;
    if (!name || topic === "other" || !causes[cause] || !grades.includes(grade) || !sources[site]) return "";
    if (site === "oecd") {
      const englishTerms = { fraction: "fraction addition", relation: "mathematical modelling", decimal: "decimal arithmetic" };
      return englishTerms[topic] ? "site:" + sources[site].domain + " PISA mathematics released items " + englishTerms[topic] : "";
    }
    const high = senior.topics[topic];
    const labels = high ? ["高中", high.subject, site === "pep" || site === "smart" ? high.subject === "数学" ? "人教A版" : "人教版" : "高考", high.book] : [grade, "数学"];
    return ["site:" + sources[site].domain, ...labels, name, causes[cause].search].filter(Boolean).join(" ");
  }

  function sourceSites(grade, topic) {
    if (isSenior(grade)) return ["smart", "pep", "exam", "shanghai"];
    if (["初中", "其他"].includes(grade)) return ["smart", "pep", "shanghai", ...(sourceQuery(topic, "unknown", grade, "oecd") ? ["oecd"] : [])];
    return ["smart", "pep"];
  }

  function validateNotebook(value) {
    const good = (text, length) => typeof text === "string" && text.length <= length;
    const id = value => good(value, 100) && /^[a-z0-9-]+$/i.test(value);
    const date = value => Number.isFinite(value) && value >= 0 && value <= 8640000000000000;
    const fail = () => { throw new Error("这份文件不符合解题有方的备份格式。"); };
    if (value?.schema !== 1 || !Array.isArray(value.children) || !Array.isArray(value.records)) fail();
    const children = new Set(), entries = new Set();
    for (const item of value.children) {
      if (!id(item?.id) || children.has(item.id) || !good(item.name, 24) || !item.name.trim() || !grades.includes(item.grade) ||
        (item.aiMemory !== undefined && typeof item.aiMemory !== "boolean")) fail();
      if (item.learningReviews !== undefined && (!Array.isArray(item.learningReviews) || item.learningReviews.length > 12 ||
        item.learningReviews.some(entry => !entry || !date(entry.at) || !good(entry.text, 1200) || !entry.text.trim()))) fail();
      children.add(item.id);
    }
    for (const item of value.records) {
      if (!id(item?.id) || entries.has(item.id) || !children.has(item.childId) || !Object.hasOwn(topics, item.topic) ||
        !Object.hasOwn(causes, item.cause) || !Object.hasOwn(observations, item.observation) ||
        typeof item.confirmed !== "boolean" || !date(item.created) || (item.confirmedAt !== undefined && !date(item.confirmedAt)) ||
        !good(item.stem, 3500) || !good(item.work, 1800) || !good(item.customTopic, 55) || !good(item.note, 1000) ||
        !good(item.basis, 1400) || !good(item.photo, 8 * 1024 * 1024) ||
        (item.photo && !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(item.photo)) ||
        (!item.stem && !item.photo) || !Array.isArray(item.marked) || item.marked.length !== 2 ||
        !item.marked.every(mark => ["", "right", "wrong", "stuck"].includes(mark)) ||
        !Array.isArray(item.attempts) || !Array.isArray(item.links)) fail();
      if (item.classifications !== undefined && (!Array.isArray(item.classifications) || item.classifications.length > 40 ||
        item.classifications.some(entry => !entry || !date(entry.at) || !Object.hasOwn(causes, entry.cause) ||
          !["manual", "batch", "diagnosis", "ai"].includes(entry.source)))) fail();
      if (item.attempts.some(a => !a || !["targeted", "transfer"].includes(a.phase) ||
        !["independent", "helped", "retry"].includes(a.result) || !date(a.at) ||
        (a.phase === "targeted" && a.result !== "retry" && !date(a.due)) || !good(a.explain, 1000) || !good(a.note, 1000) ||
        (a.confidence !== undefined && !Object.hasOwn(confidenceLabels, a.confidence)) ||
        (a.reviewRound !== undefined && (a.phase !== "transfer" || ![1, 2].includes(a.reviewRound) || !date(a.due))) ||
        (a.questionIndex !== undefined && (!Number.isInteger(a.questionIndex) || a.questionIndex < 0 || a.questionIndex > 100)) ||
        (a.practiceReference !== undefined && (!good(a.practiceReference, 125) || !a.practiceReference.trim())) ||
        (a.sourceTitle !== undefined && !good(a.sourceTitle, 125)) || (a.sourceUrl && (!good(a.sourceUrl, 1500) || !sourceFor(a.sourceUrl))))) fail();
      if (item.links.some(l => !id(l?.id) || !good(l.title, 125) || !good(l.url, 1500) || !sourceFor(l.url) || !good(l.note, 250))) fail();
      if (["subject", "unit", "questionType", "answer"].some(key =>
        item[key] !== undefined && !good(item[key], key === "answer" ? 3500 : 55))) fail();
      if (item.studyGrade !== undefined && !grades.includes(item.studyGrade) || item.book !== undefined && !good(item.book, 50) ||
        item.tags !== undefined && (!Array.isArray(item.tags) || item.tags.length > 12 ||
          item.tags.some(tag => !good(tag, 20) || !tag.trim()) || normalizeTags(item.tags).length !== item.tags.length)) fail();
      if (item.cleanPhoto && (!good(item.cleanPhoto, 8 * 1024 * 1024) || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(item.cleanPhoto))) fail();
      if (item.variants !== undefined && (!Array.isArray(item.variants) || item.variants.length > 30 ||
        item.variants.some(v => !id(v?.id) || !good(v.prompt, 1800) || !good(v.answer, 1800) || !good(v.why, 1000) ||
          (v.source !== undefined && !["AI", "手工"].includes(v.source)) || (v.at !== undefined && !date(v.at))))) fail();
      entries.add(item.id);
    }
    if (value.extra !== undefined) {
      const extra = value.extra;
      const isDate = day => good(day, 10) && /^\d{4}-\d{2}-\d{2}$/.test(day);
      if (!extra || typeof extra !== "object" || Array.isArray(extra)) fail();
      const owned = (item, list) => item && id(item.id) && children.has(item.childId) &&
        list.filter(row => row?.id === item.id).length === 1;
      const checks = {
        notes: (r, list) => owned(r, list) && good(r.topic, 100) && good(r.text, 2000),
        plans: (r, list) => owned(r, list) && good(r.title, 100) && Array.isArray(r.days) && r.days.length <= 14 &&
          r.days.every(d => d && isDate(d.date) && typeof d.done === "boolean" && Array.isArray(d.ids) && d.ids.every(id)),
        habits: (r, list) => owned(r, list) && good(r.title, 100) && Array.isArray(r.dates) && r.dates.every(isDate),
        wishes: (r, list) => owned(r, list) && good(r.title, 100) && Number.isInteger(r.cost) && r.cost > 0 && r.cost <= 9999 &&
          (r.redeemed === null || date(r.redeemed)),
        timers: (r, list) => owned(r, list) && date(r.at) && Number.isInteger(r.minutes) && r.minutes >= 1 && r.minutes <= 90,
        prints: (r, list) => owned(r, list) && date(r.at) && good(r.title, 100) && Array.isArray(r.ids) && r.ids.every(id) &&
        typeof r.images === "boolean" && typeof r.answers === "boolean" && ["one", "two", "three"].includes(r.layout) &&
        (r.space === undefined || [12, 18, 28, 38].includes(r.space))
      };
      for (const [key, check] of Object.entries(checks)) {
        const rows = extra[key];
        if (!Array.isArray(rows) || !rows.every(row => check(row, rows))) fail();
      }
    }
    if (!Number.isSafeInteger(value.revision) || value.revision < 0) fail();
    return value;
  }

  const model = { validateNotebook, causes, topics, grades, senior, tagPresets, isSenior, normalizeGrade, normalizeSubject, normalizeTags,
    sources, observations, topicFor, topicRows, infer, planFor, practiceFor, practiceAttempt, confidenceLabels, groupsFor, domainsMatch, sourceFor, sourceQuery, sourceSites };
  if (typeof module !== "undefined") module.exports = model;
  else root.Notebook = model;
})(globalThis);
