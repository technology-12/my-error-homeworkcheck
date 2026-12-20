"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { complete } = require("../output/deepseek");
const image = "data:image/jpeg;base64,/9j/2Q==";
const solved = { status: "solved", answer: "90°", conditions: "直角标记", explanation: "垂直", verification: "两角互补" };

function reply(result) {
  return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(result) } }] }) };
}

test("learning context preserves the selected image and the student's work", async () => {
  const input = { task: "explain", image, stem: "如图求角 A", work: "60°", learningContext: "先核对标记" };
  let sent;
  const result = await complete(input, "test", async (_, req) => {
    sent = JSON.parse(req.body).messages[1].content;
    return reply(solved);
  });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].image_url.url, image);
  const data = JSON.parse(sent[0].text);
  assert.equal(data.本次任务资料.孩子作答, input.work);
  assert.equal(data.学习摘要, input.learningContext);
  assert.equal(result.answer, "90°");
});

test("missing conditions suppress even a plausible answer on a photo-only request", async () => {
  const result = await complete({ task: "explain", image }, "test", async () =>
    reply({ ...solved, missing: "请补拍右下角" }));
  assert.deepEqual(result, { status: "missing", missing: "请补拍右下角" });
  await assert.rejects(complete({ task: "explain", image }, "test", async () =>
    reply({ ...solved, conditions: "" })), /依据不完整/);
});

test("missing and invalid pictures fail before contacting the provider", async () => {
  for (const input of [{ stem: "如图求角 A" }, { image: "https://example.com" }, {}]) {
    await assert.rejects(complete({ task: "explain", ...input }, "test", async () => assert.fail()),
      error => error.status === 400);
  }
});

test("text and image selection also apply to diagnosis and variants", async () => {
  for (const task of ["diagnose", "variant", "explain"]) {
    for (const photo of ["", image]) {
      let content;
      await complete({ task, stem: "已知两直线垂直，求夹角", image: photo }, "test", async (_, req) => {
        content = JSON.parse(req.body).messages[1].content;
        return reply({ ...solved, basis: "题意", followUp: "指出直角", prompt: "换一道" });
      });
      if (photo) assert.equal(content[1].image_url.url, photo);
      else assert.equal(typeof content, "string");
    }
  }
});

test("simple integer calculations need no key or external request", async () => {
  const result = await complete({ task: "explain", stem: "计算：63÷7=？" }, "");
  assert.equal(result.answer, "9");
  assert.equal(result.local, true);
  await assert.rejects(complete({ task: "explain", stem: "63÷0" }, ""), error => error.status === 503);
});
