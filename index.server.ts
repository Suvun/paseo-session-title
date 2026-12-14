// Session Title CN
// 每轮结束后，对「标题还是 Paseo 自动截取的第一行」的会话，用一个已配置的模型
// 生成不超过 14 个字的中文标题并改名。手改过标题的会话永久跳过。

import { execCommand } from "@getpaseo/plugin/server";

const MARK = "session-title.title";
const WORKSPACE_MARK = "session-title.workspaceTitle";
/** Earlier releases used these keys; agents titled by them must not be renamed again. */
const LEGACY_MARK = "session-title-cn.title";
const LEGACY_MARK_2 = "session-titles.title";
const LEGACY_WORKSPACE_MARK = "session-title-cn.workspaceTitle";
const LEGACY_WORKSPACE_MARK_2 = "session-titles.workspaceTitle";
const MAX_CJK_CHARS = 14;
const MAX_LATIN_CHARS = 60;
const HELPER_NAME = "会话标题生成";
const HELPER_TIMEOUT_MS = 30_000;
/** Paseo CLI used for renaming; override when `paseo` is not on the daemon's PATH. */
const PASEO_BIN = String(process.env.PASEO_BIN || "paseo").trim() || "paseo";

/** Paseo 建会话时用的默认标题：prompt 第一行，压空白后截 60 字。 */
function derivedTitle(text: string): string {
  const first = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!first) return "";
  return first.replace(/\s+/g, " ").trim().slice(0, 60).trim();
}

function cleanTitle(raw: string): string {
  let text = String(raw || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? "";
  text = text.replace(/^["'“”‘’「」『』《》【】()（）\s]+/u, "");
  text = text.replace(/["'“”‘’「」『』《》【】()（）\s]+$/u, "");
  text = text.replace(/^(标题|会话标题|Title)\s*[:：]\s*/iu, "");
  text = text.replace(/[。，、；：！？.,;:!?]+/gu, " ");
  text = text.replace(/\s+/g, " ").trim();
  const cjk = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/u.test(text);
  return Array.from(text)
    .slice(0, cjk ? MAX_CJK_CHARS : MAX_LATIN_CHARS)
    .join("")
    .trim();
}

function providerRef(provider, model) {
  const p = String(provider || "").trim();
  const m = String(model || "").trim();
  if (!p) return "";
  return m ? `${p}/${m}` : p;
}

/** 选模型：环境变量 > 设置里的 Metadata 模型 > 会话自己的模型。 */
async function pickModel(paseo, agent) {
  const fromEnv = String(process.env.SESSION_TITLE_MODEL || "").trim();
  if (fromEnv) return { provider: fromEnv };

  try {
    const { config } = await paseo.config.get();
    const entries = config?.metadataGeneration?.providers ?? [];
    const first = entries.find((entry) => entry && typeof entry.provider === "string" && entry.provider.trim());
    if (first) {
      return {
        provider: providerRef(first.provider, first.model),
        thinkingOptionId: first.thinkingOptionId,
      };
    }
  } catch (error) {
    console.error("[session-title] config read failed:", error?.message ?? error);
  }

  try {
    const snapshot = await paseo.agents.ref(agent.id).refresh();
    const snapshotAgent = snapshot?.agent ?? null;
    const model = snapshotAgent?.model ?? snapshotAgent?.runtimeInfo?.model ?? null;
    if (model) return { provider: providerRef(agent.provider, model) };
  } catch (error) {
    console.error("[session-title] agent refresh failed:", error?.message ?? error);
  }
  return { provider: providerRef(agent.provider, "") };
}

async function firstUserText(paseo, agentId) {
  try {
    const page = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 100 });
    const entries = Array.isArray(page?.entries) ? page.entries : [];
    const entry = entries
      .map((row) => row?.item)
      .find((item) => item?.type === "user_message" && typeof item.text === "string" && item.text.trim());
    return entry?.text ?? "";
  } catch (error) {
    console.error("[session-title] timeline read failed:", error?.message ?? error);
    return "";
  }
}

async function rename(paseo, agentId, name) {
  await execCommand(PASEO_BIN, ["agent", "update", agentId, "--name", name], { timeout: 15_000 });
  await paseo.agents.ref(agentId).setMetadata({ [MARK]: name });
}

/** 侧边栏显示的是 workspace 名。默认名是分支名（main）或目录名，这两种才覆盖。 */
function isDefaultWorkspaceTitle(title, directory) {
  const text = String(title ?? "").trim();
  if (!text) return true;
  const base = String(directory ?? "").split("/").filter(Boolean).pop() ?? "";
  if (base && text === base) return true;
  if (/^(main|master|trunk|develop|develop\/main|dev)$/i.test(text)) return true;
  return !/\s/.test(text) && /^[A-Za-z0-9._\/-]+$/.test(text);
}

async function syncWorkspaceTitle(paseo, agent, title) {
  const workspaceId = agent.workspaceId;
  if (!workspaceId) return;
  try {
    const handle = paseo.workspaces.ref(workspaceId);
    const workspace = await handle.refresh();
    const current = workspace?.title ?? null;
    const own = workspace?.metadata?.[WORKSPACE_MARK] ?? workspace?.metadata?.[LEGACY_WORKSPACE_MARK] ?? workspace?.metadata?.[LEGACY_WORKSPACE_MARK_2] ?? null;
    const unchanged = current === own;
    if (!unchanged && !isDefaultWorkspaceTitle(current, workspace?.directory ?? agent.cwd)) return;
    if (current === title) return;
    await handle.setTitle(title);
    await handle.setMetadata({ [WORKSPACE_MARK]: title });
  } catch (error) {
    console.error("[session-title] workspace title failed:", error?.message ?? error);
  }
}

async function titleAgent(agent, paseo) {
  if (!agent?.id || agent.background || agent.parentAgentId) return;
  if (agent.metadata && (agent.metadata[MARK] || agent.metadata[LEGACY_MARK] || agent.metadata[LEGACY_MARK_2])) return;

  const source = await firstUserText(paseo, agent.id);
  const label = source.trim() || String(agent.title ?? "").trim();
  if (!label) return;

  // 只改仍然等于「第一行自动标题」的会话：手改过的、带 --title 建的都跳过。
  const expected = derivedTitle(source);
  try {
    const live = await paseo.agents.ref(agent.id).refresh();
    const liveTitle = live?.agent?.title ?? null;
    if (liveTitle && expected && liveTitle !== expected) return;
    if (liveTitle && !expected && liveTitle !== String(agent.title ?? "")) return;
  } catch (error) {
    console.error("[session-title] live title check failed:", error?.message ?? error);
    return;
  }

  const model = await pickModel(paseo, agent);
  if (!model.provider) return;

  const helper = await paseo.agents.create({
    config: {
      provider: model.provider,
      ...(model.thinkingOptionId ? { thinkingOptionId: model.thinkingOptionId } : {}),
    },
    cwd: agent.cwd,
    background: true,
    autoArchive: true,
    title: HELPER_NAME,
    prompt:
      "把下面这条用户请求概括成一个简短标题，使用这条请求本身的语言" +
      "（中文请求用中文，英文请求用英文，其他语言同理）：中文不超过 14 个字，" +
      "英文不超过 8 个词，写成名词短语，说明这次做了什么、对什么。" +
      "专有名词和型号保留原文。直接输出标题本身，不要标点、引号、解释或前缀。\n\n" +
      label.slice(0, 600),
  });

  const result = await helper.waitForFinish(HELPER_TIMEOUT_MS);
  if (result?.status !== "idle") {
    console.error("[session-title] helper finished with", result?.status ?? "unknown", result?.error ?? "");
    return;
  }

  const title = cleanTitle(result.lastMessage ?? "");
  if (!title) return;
  await rename(paseo, agent.id, title);
  await syncWorkspaceTitle(paseo, agent, title);
}

export default function contribute(server) {
  const inFlight = new Set();

  server.addHook("agent.turn.after", async (payload, context) => {
    const agent = payload?.agent;
    if (!agent?.id || inFlight.has(agent.id)) return;
    inFlight.add(agent.id);
    try {
      await titleAgent(agent, context.paseo);
    } catch (error) {
      console.error("[session-title]", error?.stack ?? error);
    } finally {
      inFlight.delete(agent.id);
    }
  });

  return () => {};
}
