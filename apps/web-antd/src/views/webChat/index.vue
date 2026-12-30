<script setup lang="ts">
import type { Component } from "vue";
import { computed, nextTick, ref, onBeforeUnmount, onMounted } from "vue";
import { useClipboard } from "@vueuse/core";
import {
  sessionList,
  sessionRemove,
  sessionAdd,
  sessionUpdate,
} from "#/api/chat/session";
import { messageAddSilent, messageList } from "#/api/chat/message";
import { chatSendStream, uploadFile } from "#/api/chat/send";
import { agentEnabledOptions } from "#/api/agent/agent";
import type { AgentVO } from "#/api/agent/agent/model";
import type { MessageVO } from "#/api/chat/message/model";
import type { SessionVO } from "#/api/chat/session/model";
import { Page } from "@vben/common-ui";
import { useUserStore } from "@vben/stores";

import {
  CloseOutlined,
  CodeOutlined,
  CheckOutlined,
  CopyOutlined,
  CustomerServiceOutlined,
  DeleteOutlined,
  EditOutlined,
  FileExcelOutlined,
  FileImageOutlined,
  FileMarkdownOutlined,
  FilePdfOutlined,
  FilePptOutlined,
  FileTextOutlined,
  FileUnknownOutlined,
  FileWordOutlined,
  FileZipOutlined,
  MessageOutlined,
  PaperClipOutlined,
  PlusOutlined,
  SendOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons-vue";
import type { UploadProps } from "ant-design-vue";
import {
  Button,
  Empty,
  Input,
  Select,
  Tooltip,
  Upload,
  message,
  Modal,
} from "ant-design-vue";

interface ChatAttachment {
  id: string;
  name: string;
  size: number;
  type: string;
  /** 读取到的文本内容；图片等则为空 */
  content: string;
  /** 图片预览地址 */
  url?: string;
  readable: boolean;
  /** 上传后返回的 ossId */
  ossId?: number | string;
}

interface ChatMessage {
  id: string;
  role: "assistant" | "user";
  content: string;
  time: string;
  /** 消息附件列表 */
  fileList?: ChatAttachment[];
}

const isCreating = ref(false);
const { TextArea } = Input;
const userStore = useUserStore();

const sessions = ref<SessionVO[]>([]);
const loading = ref(false);
const activeId = ref<string>("");
const activeMessages = ref<ChatMessage[]>([]);
const messagesLoading = ref(false);
const messagesLoadingMore = ref(false);
const messagePageNum = ref(1);
const messagePageSize = 10;
const messageTotal = ref(0);

const hasMoreMessages = computed(
  () => activeMessages.value.length < messageTotal.value
);

function getSessionTitle(session?: SessionVO | null) {
  return session?.sessionTitle || session?.title || "未命名会话";
}

function mapMessages(list: MessageVO[] = []): ChatMessage[] {
  return list.map((item) => ({
    id: String(item.id),
    role: item.role === "user" ? "user" : "assistant",
    content: item.content ?? "",
    time: (item as MessageVO & { createTime?: string }).createTime ?? "",
    fileList: normalizeFileList(item.fileList),
  }));
}

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "ico",
]);

/** 是否为图片附件（后端返回的历史附件通常都带 url，不能只凭 url 判断） */
function isImageAttachment(file: ChatAttachment) {
  return (
    file.type?.startsWith("image/") ||
    IMAGE_EXTENSIONS.has(getExtension(file.name))
  );
}


function normalizeFileList(list: unknown): ChatAttachment[] {
  if (!Array.isArray(list)) return [];
  return list.map((raw, index) => {
    const file = (raw ?? {}) as Record<string, any>;
    const name = String(
      file.originalName ?? file.fileName ?? file.name ?? `附件${index + 1}`
    );
    return {
      id: String(file.ossId ?? file.id ?? `${index}-${name}`),
      name,
      size: Number(file.fileSize ?? file.size ?? 0),
      type: String(file.fileSuffix ?? file.type ?? getExtension(name)),
      content: "",
      url: file.url ?? file.fileUrl ?? undefined,
      readable: false,
      ossId: file.ossId ?? file.id,
    };
  });
}

/** 兼容后端返回数组或分页对象 */
function extractMessageList(data: unknown): MessageVO[] {
  if (Array.isArray(data)) {
    return data as MessageVO[];
  }
  const result = (data ?? {}) as { rows?: MessageVO[]; data?: MessageVO[] };
  if (Array.isArray(result.rows)) return result.rows;
  if (Array.isArray(result.data)) return result.data;
  return [];
}

async function loadMessages(
  sessionId: string | number,
  options?: { reset?: boolean }
) {
  const reset = options?.reset ?? false;
  if (!sessionId) {
    activeMessages.value = [];
    messageTotal.value = 0;
    messagePageNum.value = 1;
    return;
  }

  // 后端按 sessionId 一次返回该会话全部消息，不再分页
  if (!reset) return;

  messagePageNum.value = 1;
  messageTotal.value = 0;
  activeMessages.value = [];
  messagesLoading.value = true;

  try {
    const data = await messageList({ sessionId });
    const list = mapMessages(extractMessageList(data));
    messageTotal.value = list.length;
    // 接口按时间正序返回，直接按返回顺序展示
    activeMessages.value = list;
    await scrollToBottom();
  } catch {
    // 加载失败保持空列表
  } finally {
    messagesLoading.value = false;
  }
}

function onMessageScroll(_event: Event) {
  // 已一次性加载全部消息，无需滚动分页
}

function onSessionScroll(event: Event) {
  const el = event.target as HTMLElement;
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  if (!nearBottom) return;
  loadSessions({ reset: false });
}

onMounted(() => {
  loadSessions();
  loadAgentOptions();
});

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "csv",
  "tsv",
  "xml",
  "html",
  "htm",
  "css",
  "scss",
  "less",
  "js",
  "jsx",
  "ts",
  "tsx",
  "vue",
  "java",
  "py",
  "go",
  "rs",
  "sql",
  "yml",
  "yaml",
  "ini",
  "log",
  "conf",
  "env",
]);

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;
const MAX_CONTENT_CHARS = 8000;

const input = ref("");
const inputRef = ref<InstanceType<typeof TextArea>>();
const sending = ref(false);
/** 正在编辑的消息 id，为空表示未处于编辑态 */
const editingId = ref("");
const editingContent = ref("");
const editInputRef = ref<InstanceType<typeof TextArea>>();
const streamingMessageId = ref("");
const readingFiles = ref(false);
const pendingAttachments = ref<ChatAttachment[]>([]);
const agentOptions = ref<AgentVO[]>([]);
const agentLoading = ref(false);
const selectedAgentId = ref<number>();
const messageListRef = ref<HTMLElement>();
const renamingId = ref("");
const renameTitle = ref("");

const activeSession = computed(() =>
  sessions.value.find((item) => String(item.id) === String(activeId.value))
);

const canSend = computed(
  () =>
    input.value.trim().length > 0 && !sending.value && !readingFiles.value
);

const agentSelectOptions = computed(() =>
  agentOptions.value.map((item) => ({
    label: item.agentName,
    value: item.id,
  }))
);

/** 获取启用的智能体下拉选项 */
async function loadAgentOptions() {
  agentLoading.value = true;
  try {
    const list = await agentEnabledOptions();
    agentOptions.value = list ?? [];
    if (selectedAgentId.value == null && agentOptions.value.length > 0) {
      selectedAgentId.value = agentOptions.value[0]?.id;
    }
  } catch {
    message.error("获取智能体列表失败");
  } finally {
    agentLoading.value = false;
  }
}

function nowTime() {
  const date = new Date();
  return `${String(date.getHours()).padStart(2, "0")}:${String(
    date.getMinutes()
  ).padStart(2, "0")}`;
}

function formatSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function getExtension(name: string) {
  const index = name.lastIndexOf(".");
  return index === -1 ? "" : name.slice(index + 1).toLowerCase();
}

interface FileIconMeta {
  icon: Component;
  color: string;
}

const FILE_ICON_DEFAULT: FileIconMeta = {
  icon: FileUnknownOutlined,
  color: "#64748b",
};

const FILE_ICON_MAP: Record<string, FileIconMeta> = {
  pdf: { icon: FilePdfOutlined, color: "#ef4444" },
  doc: { icon: FileWordOutlined, color: "#2b579a" },
  docx: { icon: FileWordOutlined, color: "#2b579a" },
  xls: { icon: FileExcelOutlined, color: "#217346" },
  xlsx: { icon: FileExcelOutlined, color: "#217346" },
  csv: { icon: FileExcelOutlined, color: "#217346" },
  tsv: { icon: FileExcelOutlined, color: "#217346" },
  ppt: { icon: FilePptOutlined, color: "#d24726" },
  pptx: { icon: FilePptOutlined, color: "#d24726" },
  md: { icon: FileMarkdownOutlined, color: "#6b7280" },
  markdown: { icon: FileMarkdownOutlined, color: "#6b7280" },
  txt: { icon: FileTextOutlined, color: "#64748b" },
  log: { icon: FileTextOutlined, color: "#64748b" },
  json: { icon: CodeOutlined, color: "#7c4dff" },
  xml: { icon: CodeOutlined, color: "#7c4dff" },
  yml: { icon: CodeOutlined, color: "#7c4dff" },
  yaml: { icon: CodeOutlined, color: "#7c4dff" },
  js: { icon: CodeOutlined, color: "#f0b73f" },
  ts: { icon: CodeOutlined, color: "#3178c6" },
  vue: { icon: CodeOutlined, color: "#42b883" },
  java: { icon: CodeOutlined, color: "#e76f00" },
  py: { icon: CodeOutlined, color: "#3776ab" },
  go: { icon: CodeOutlined, color: "#00add8" },
  rs: { icon: CodeOutlined, color: "#dea584" },
  sql: { icon: CodeOutlined, color: "#00758f" },
  zip: { icon: FileZipOutlined, color: "#f59e0b" },
  rar: { icon: FileZipOutlined, color: "#f59e0b" },
  "7z": { icon: FileZipOutlined, color: "#f59e0b" },
  gz: { icon: FileZipOutlined, color: "#f59e0b" },
  tar: { icon: FileZipOutlined, color: "#f59e0b" },
  png: { icon: FileImageOutlined, color: "#0ea5e9" },
  jpg: { icon: FileImageOutlined, color: "#0ea5e9" },
  jpeg: { icon: FileImageOutlined, color: "#0ea5e9" },
  gif: { icon: FileImageOutlined, color: "#0ea5e9" },
  webp: { icon: FileImageOutlined, color: "#0ea5e9" },
  svg: { icon: FileImageOutlined, color: "#0ea5e9" },
  mp3: { icon: CustomerServiceOutlined, color: "#8b5cf6" },
  wav: { icon: CustomerServiceOutlined, color: "#8b5cf6" },
  flac: { icon: CustomerServiceOutlined, color: "#8b5cf6" },
  mp4: { icon: VideoCameraOutlined, color: "#8b5cf6" },
  avi: { icon: VideoCameraOutlined, color: "#8b5cf6" },
  mov: { icon: VideoCameraOutlined, color: "#8b5cf6" },
  mkv: { icon: VideoCameraOutlined, color: "#8b5cf6" },
};

/** 根据文件名后缀获取对应图标与颜色 */
function getFileIcon(fileName: string): FileIconMeta {
  return FILE_ICON_MAP[getExtension(fileName)] ?? FILE_ICON_DEFAULT;
}

function isTextFile(file: File) {
  const ext = getExtension(file.name);
  return (
    TEXT_EXTENSIONS.has(ext) ||
    file.type.startsWith("text/") ||
    file.type === "application/json" ||
    file.type === "application/xml"
  );
}

function isImageFile(file: File) {
  return file.type.startsWith("image/");
}

function readFileAsText(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function truncateContent(content: string) {
  if (content.length <= MAX_CONTENT_CHARS) return content;
  return `${content.slice(0, MAX_CONTENT_CHARS)}\n\n…（内容过长，已截断）`;
}

async function scrollToBottom() {
  await nextTick();
  const el = messageListRef.value;
  if (el) {
    el.scrollTop = el.scrollHeight;
  }
}

async function selectSession(id: string | number) {
  const nextId = String(id);
  if (renamingId.value) {
    if (renamingId.value === nextId) return;
    await confirmRename();
  }
  if (String(activeId.value) === nextId) return;
  activeId.value = nextId;
  isCreating.value = false;
  pendingAttachments.value = [];
  await loadMessages(nextId, { reset: true });
}

function startRename(id: string | number, event?: Event) {
  event?.stopPropagation();
  const session = sessions.value.find((item) => String(item.id) === String(id));
  if (!session) return;
  renamingId.value = String(id);
  renameTitle.value = getSessionTitle(session);
}

const renamingSubmitting = ref(false);

async function confirmRename() {
  // 关键：已在提交中或已退出编辑态，直接忽略
  if (renamingSubmitting.value) return;
  const id = renamingId.value;
  if (!id) return;

  const session = sessions.value.find((item) => String(item.id) === id);
  if (!session) {
    cancelRename();
    return;
  }

  const title = renameTitle.value.trim();
  if (!title) {
    message.warning("会话名称不能为空");
    return;
  }

  // 名称未变化，直接退出编辑态
  if (title === getSessionTitle(session)) {
    renamingId.value = "";
    renameTitle.value = "";
    return;
  }

  renamingSubmitting.value = true;
  try {
    const payload: SessionVO = {
      id: session.id,
      sessionContent: title,
      sessionTitle: title,
      userId: session.userId,
      remark: session.remark,
    };
    const updated = await sessionUpdate(payload);

    // session.title = updated?.title ?? title;
    session.sessionTitle = (updated as SessionVO)?.sessionTitle ?? title;
    if (updated?.updateTime) {
      session.updateTime = updated.updateTime;
    }
  } catch {
    message.error("重命名失败，请稍后重试");
  } finally {
    renamingSubmitting.value = false;
    // 只在仍处于编辑该会话时才清空，避免误清其他会话的编辑态
    if (renamingId.value === id) {
      renamingId.value = "";
      renameTitle.value = "";
    }
  }
}

function cancelRename() {
  renamingId.value = "";
  renameTitle.value = "";
}

function createSession() {
  cancelRename();
  isCreating.value = true;
  activeId.value = "";
  input.value = "";
  pendingAttachments.value = [];
  activeMessages.value = [];
  messageTotal.value = 0;
  messagePageNum.value = 1;
}
const removingIds = ref<Set<string>>(new Set());

const sessionPageNum = ref(1);
const sessionPageSize = 10;
const sessionTotal = ref(0);
const sessionsLoadingMore = ref(false);

const hasMoreSessions = computed(
  () => sessions.value.length < sessionTotal.value
);

//分页首屏加载
async function loadSessions(options?: { reset?: boolean }) {
  const reset = options?.reset ?? true;
  if (reset) {
    sessionPageNum.value = 1;
    sessions.value = [];
    sessionTotal.value = 0;
    loading.value = true;
  } else {
    if (!hasMoreSessions.value || loading.value || sessionsLoadingMore.value) {
      return;
    }
    sessionPageNum.value += 1;
    sessionsLoadingMore.value = true;
  }

  try {
    const data = await sessionList({
      pageNum: sessionPageNum.value,
      pageSize: sessionPageSize,
      isAsc: 'desc',
      orderByColumn: 'createTime',
    });
    const rows = data.rows ?? [];
    sessionTotal.value = data.total ?? 0;

    if (reset) {
      sessions.value = rows;
      const firstId = sessions.value[0]?.id;
      if (firstId != null) {
        activeId.value = String(firstId);
        await loadMessages(firstId, { reset: true });
      } else {
        activeId.value = "";
        activeMessages.value = [];
        messageTotal.value = 0;
      }
    } else {
      // 过滤掉可能重复的 id
      const existing = new Set(sessions.value.map((s) => String(s.id)));
      sessions.value = sessions.value.concat(
        rows.filter((s) => !existing.has(String(s.id)))
      );
    }
  } catch {
    if (!reset) {
      sessionPageNum.value = Math.max(1, sessionPageNum.value - 1);
    }
  } finally {
    loading.value = false;
    sessionsLoadingMore.value = false;
  }
}

async function removeSession(id: string | number, event?: Event) {
  event?.stopPropagation();
  const targetId = String(id);

  // 正在删除中，忽略重复触发
  if (removingIds.value.has(targetId)) return;

  const index = sessions.value.findIndex(
    (item) => String(item.id) === targetId
  );
  if (index === -1) return;

  const session = sessions.value[index];
  const title = getSessionTitle(session);

  // 二次确认
  try {
    await new Promise<void>((resolve, reject) => {
      Modal.confirm({
        title: "删除会话",
        content: `确定删除会话「${title}」吗？删除后不可恢复。`,
        okText: "删除",
        okType: "danger",
        cancelText: "取消",
        onOk: () => resolve(),
        onCancel: () => reject(new Error("cancel")),
      });
    });
  } catch {
    return;
  }

  // 用户确认后，若该会话正在重命名，先退出编辑态
  if (renamingId.value === targetId) {
    cancelRename();
  }

  removingIds.value.add(targetId);
  try {
    await sessionRemove(id);
  } catch {
    message.error("删除会话失败，请稍后重试");
    return;
  } finally {
    removingIds.value.delete(targetId);
  }

  // 请求成功后重新定位，避免 await 期间列表变化导致删错
  const currentIndex = sessions.value.findIndex(
    (item) => String(item.id) === targetId
  );
  if (currentIndex !== -1) {
    sessions.value.splice(currentIndex, 1);
  }

  if (String(activeId.value) === targetId) {
    const next = sessions.value[0];
    activeId.value = next ? String(next.id) : "";
    pendingAttachments.value = [];
    if (next) {
      await loadMessages(next.id, { reset: true });
    } else {
      activeMessages.value = [];
      messageTotal.value = 0;
      messagePageNum.value = 1;
    }
  }
}

function removeAttachment(id: string) {
  pendingAttachments.value = pendingAttachments.value.filter(
    (item) => item.id !== id
  );
}

/** 复制消息内容 */
// legacy：浏览器不支持或拒绝 Clipboard API 时（如 http 地址），自动降级为 execCommand 复制
const { copy: copyText } = useClipboard({ legacy: true });

/** 最近复制成功的消息 id，用于把复制图标短暂显示为对勾 */
const copiedId = ref("");
let copiedTimer: ReturnType<typeof setTimeout> | undefined;

function clearCopiedTimer() {
  if (copiedTimer) {
    clearTimeout(copiedTimer);
    copiedTimer = undefined;
  }
}

onBeforeUnmount(clearCopiedTimer);

async function copyMessage(msg: ChatMessage) {
  try {
    await copyText(msg.content);
    copiedId.value = msg.id;
    clearCopiedTimer();
    copiedTimer = setTimeout(() => {
      copiedId.value = "";
    }, 2000);
  } catch {
    message.error("复制失败，请手动选择复制");
  }
}

/** 编辑消息：在该条消息下方展开输入框，确认后按发送消息处理 */
async function editMessage(msg: ChatMessage) {
  if (sending.value) return;
  editingId.value = msg.id;
  editingContent.value = msg.content;
  await nextTick();
  // antd TextArea 通过 expose 暴露 focus，但组件类型声明中未包含
  const editor = editInputRef.value as unknown as
    | { focus?: () => void }
    | undefined;
  editor?.focus?.();
}

function cancelEdit() {
  if (sending.value) return;
  editingId.value = "";
  editingContent.value = "";
}

async function confirmEdit() {
  if (!editingContent.value.trim()) {
    message.warning("消息内容不能为空");
    return;
  }
  await sendMessage(editingId.value);
}

function onEditPressEnter(event: KeyboardEvent) {
  if (event.shiftKey) return;
  event.preventDefault();
  confirmEdit();
}

function buildMessageContent(text: string, attachments: ChatAttachment[]) {
  const parts: string[] = [];
  if (text) parts.push(text);

  // 仅将可读文本内容写入消息体，不可读格式只作为附件卡片展示
  attachments.forEach((file) => {
    if (file.readable && file.content) {
      parts.push(
        `[附件: ${file.name}]\n\`\`\`\n${truncateContent(file.content)}\n\`\`\``
      );
    }
  });

  return parts.join("\n\n");
}

const beforeUpload: UploadProps["beforeUpload"] = async (file) => {
  if (pendingAttachments.value.length >= MAX_ATTACHMENTS) {
    message.warning(`最多上传 ${MAX_ATTACHMENTS} 个附件`);
    return false;
  }

  if (file.size > MAX_FILE_SIZE) {
    message.warning(`文件「${file.name}」超过 5MB，已跳过`);
    return false;
  }

  if (
    pendingAttachments.value.some(
      (item) => item.name === file.name && item.size === file.size
    )
  ) {
    message.warning(`文件「${file.name}」已添加`);
    return false;
  }

  readingFiles.value = true;
  try {
    const attachment: ChatAttachment = {
      id: `f${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name,
      size: file.size,
      type: file.type || getExtension(file.name),
      content: "",
      readable: false,
    };

    // 上传到后端，返回的 ossId 在发送消息时使用
    const uploaded = await uploadFile([file as File]);
    const uploadedFirst = Array.isArray(uploaded) ? uploaded[0] : uploaded;
    attachment.ossId = uploadedFirst?.ossId ?? uploadedFirst;

    if (isTextFile(file as File)) {
      const text = await readFileAsText(file as File);
      attachment.content = text;
      attachment.readable = true;
    } else if (isImageFile(file as File)) {
      attachment.url = await readFileAsDataUrl(file as File);
    }

    pendingAttachments.value.push(attachment);
  } catch {
    message.error(`上传文件「${file.name}」失败`);
  } finally {
    readingFiles.value = false;
  }

  return false;
};

/** 发送消息；传入 editTargetId 时为「编辑后重新生成」 */
async function sendMessage(editTargetId?: string) {
  const editing = editTargetId
    ? activeMessages.value.find((item) => item.id === editTargetId)
    : undefined;
  const text = (editing ? editingContent.value : input.value).trim();
  const attachments = editing
    ? (editing.fileList ?? []).map((item) => ({ ...item }))
    : [...pendingAttachments.value];
  // 空消息不允许发送（附件需配合文本内容一起发送）
  if (
    !text ||
    (!activeSession.value && !isCreating.value) ||
    sending.value
  ) {
    return;
  }

  // 编辑的消息内容已包含附件文本，无需再次拼接
  const content = editing ? text : buildMessageContent(text, attachments);

  // 发送后立即清空输入框和待发送附件，避免创建会话或流式请求异常时残留
  if (!editing) {
    input.value = "";
    pendingAttachments.value = [];
  }

  sending.value = true;
  try {
    // 1. 新建态：先调 sessionAdd 创建会话，并在左侧生成新的对话记录
    if (isCreating.value || !activeSession.value) {
      const title = content.slice(0, 10);
      const created = (await sessionAdd({
        userId: userStore.userInfo?.userId as number,
        sessionContent: content,
        sessionTitle: title,
        remark: title,
      })) as unknown;
      const createdEntity =
        created && typeof created === "object" ? (created as SessionVO) : undefined;
      const createdId =
        createdEntity?.id ??
        (typeof created === "number" || typeof created === "string"
          ? created
          : undefined);

      let newSession: SessionVO | undefined;
      if (createdId != null) {
        newSession = {
          ...(createdEntity ?? {}),
          id: createdId,
          sessionTitle: createdEntity?.sessionTitle ?? title,
        };
      } else {
        // 后端未返回新会话信息时，重新查询列表定位新增的那条
        const data = await sessionList({
          pageNum: 1,
          pageSize: 50,
          orderByColumn: "createTime",
          isAsc: "desc",
        });
        const rows = data.rows ?? [];
        const existingIds = new Set(sessions.value.map((item) => String(item.id)));
        newSession = rows.find((item) => !existingIds.has(String(item.id))) ?? rows[0];
      }

      if (!newSession) {
        message.error("创建会话失败，请稍后重试");
        return;
      }

      sessions.value = [
        newSession,
        ...sessions.value.filter(
          (item) => String(item.id) !== String(newSession?.id)
        ),
      ];
      sessionTotal.value += 1;
      activeId.value = String(newSession.id);
      isCreating.value = false;
    }

    const session = activeSession.value;
    if (!session) return;

    // 2. 乐观插入用户消息（编辑发送时作为新消息追加到末尾，原消息保持不变）
    activeMessages.value.push({
      id: `m${Date.now()}`,
      role: "user",
      content,
      time: nowTime(),
      fileList: attachments.map((item) => ({ ...item })),
    });
    messageTotal.value += 1;

    session.updatedAt = "刚刚";
    await scrollToBottom();

    // 3. 流式调用对话接口，携带选中的智能体和附件 ossId
    const agent = agentOptions.value.find(
      (item) => item.id === selectedAgentId.value
    );

    const assistantId = `m${Date.now() + 1}`;
    streamingMessageId.value = assistantId;
    activeMessages.value.push({
      id: assistantId,
      role: "assistant",
      content: "",
      time: nowTime(),
    });
    messageTotal.value += 1;
    session.updatedAt = "刚刚";
    await scrollToBottom();

    let replyContent = "";
    const updateAssistant = (nextContent: string) => {
      const target = activeMessages.value.find(
        (item) => item.id === assistantId
      );
      if (target) {
        target.content = nextContent;
      }
    };

    try {
      replyContent = await chatSendStream(
        {
          model: agent?.modelName ?? (agent ? String(agent.modelId) : ""),
          content,
          sessionId: String(session.id),
          agentId: selectedAgentId.value,
          isUploadFile: attachments.length > 0,
          ossIds: attachments.map((item) => item.ossId).filter(Boolean),
        },
        {
          onMessage: (_chunk, fullContent) => {
            replyContent = fullContent;
            updateAssistant(fullContent);
            void scrollToBottom();
          },
        }
      );

      if (!replyContent) {
        replyContent = "（未获取到回复内容）";
      }
      updateAssistant(replyContent);
      await scrollToBottom();
    } catch (error) {
      if (!replyContent) {
        replyContent = "（回复失败，请稍后重试）";
        updateAssistant(replyContent);
      }
      throw error;
    } finally {
      streamingMessageId.value = "";
    }

    // 4. 确保消息落库：后端未保存时补写，保证历史记录可回显
    try {
      const latest = await messageList({ sessionId: session.id });
      const rows = extractMessageList(latest);
      const newest = rows[0];
      const persisted =
        newest?.content === content ||
        (!!replyContent && newest?.content === replyContent) ||
        (!!replyContent &&
          rows.some((row) => row.role === "user" && row.content === content) &&
          rows.some(
            (row) => row.role === "assistant" && row.content === replyContent
          ));

      if (!persisted) {
        const userId = userStore.userInfo?.userId as number;
        await messageAddSilent({
          sessionId: session.id,
          userId,
          content,
          role: "user",
          modelName: agent?.modelName,
        });
        if (replyContent) {
          await messageAddSilent({
            sessionId: session.id,
            userId,
            content: replyContent,
            role: "assistant",
            modelName: agent?.modelName,
          });
        }
      }
    } catch {
      // 消息记录同步失败不影响当前对话展示
    }
  } catch {
    message.error("发送失败，请稍后重试");
  } finally {
    // 对话结束后确保输入框自动清空；编辑态不影响底部输入框内容
    if (editing) {
      editingId.value = "";
      editingContent.value = "";
    } else {
      input.value = "";
    }
    sending.value = false;
  }
}

function onPressEnter(event: KeyboardEvent) {
  if (event.shiftKey) return;
  event.preventDefault();
  sendMessage();
}
</script>

<template>
  <Page :auto-content-height="true" content-class="!p-0">
    <div class="chat-page">
      <!-- 左侧：历史会话 -->
      <aside class="session-panel">
        <div class="session-header">
          <Button block type="primary" @click="createSession">
            <template #icon>
              <PlusOutlined />
            </template>
            新建会话
          </Button>
        </div>

        <div class="session-list" @scroll="onSessionScroll">
          <Empty v-if="sessions.length === 0" class="session-empty" description="暂无会话" />

          <div v-for="item in sessions" :key="item.id" class="session-item" :class="{
            active: String(item.id) === String(activeId),
            editing: String(item.id) === renamingId,
          }" @click="selectSession(item.id)">
            <MessageOutlined class="session-icon" />
            <div class="session-meta">
              <Input v-if="String(item.id) === renamingId" v-model:value="renameTitle" autofocus
                class="session-rename-input" size="small" @blur="confirmRename" @click.stop
                @keydown.enter.prevent="confirmRename" @keydown.esc.prevent="cancelRename" />
              <div v-else class="session-title" title="双击重命名" @dblclick="startRename(item.id, $event)">
                {{ getSessionTitle(item) }}
              </div>
              <div v-if="String(item.id) !== renamingId" class="session-time">
                {{ item.updatedAt || item.updateTime || item.createTime }}
              </div>
            </div>
            <div v-if="String(item.id) !== renamingId" class="session-actions">
              <Tooltip title="重命名">
                <Button class="session-action" size="small" type="text" @click="startRename(item.id, $event)">
                  <template #icon>
                    <EditOutlined />
                  </template>
                </Button>
              </Tooltip>
              <Tooltip title="删除会话">
                <Button class="session-action" size="small" type="text" @click="removeSession(item.id, $event)">
                  <template #icon>
                    <DeleteOutlined />
                  </template>
                </Button>
              </Tooltip>
            </div>
          </div>
          <div v-if="sessionsLoadingMore" class="session-load-tip">加载中…</div>
          <div v-else-if="hasMoreSessions" class="session-load-tip load-more-action"
            @click="loadSessions({ reset: false })">
            加载更多会话
          </div>
          <div v-else-if="sessions.length > 0" class="session-load-tip">
            没有更多会话了
          </div>
        </div>
      </aside>

      <!-- 右侧：聊天记录 + 发送窗口 -->
      <section class="chat-panel">
        <template v-if="isCreating || activeSession">
          <header class="chat-header">
            <div class="chat-title">
              {{ isCreating ? "新会话" : getSessionTitle(activeSession) }}
            </div>
            <div v-if="!isCreating" class="chat-subtitle">
              已加载 {{ activeMessages.length }} / {{ messageTotal }} 条消息
            </div>
          </header>

          <div ref="messageListRef" class="message-list" @scroll="onMessageScroll">
            <div v-if="messagesLoading" class="load-more-tip">消息加载中…</div>
            <div v-else-if="messagesLoadingMore" class="load-more-tip">
              正在加载更早消息…
            </div>
            <div v-else-if="hasMoreMessages" class="load-more-tip load-more-action"
              @click="loadMessages(activeId, { reset: false })">
              点击或上滑加载更早消息
            </div>
            <!-- <div v-else-if="activeMessages.length > 0" class="load-more-tip">
              没有更早的消息了
            </div> -->

            <Empty v-if="!messagesLoading && activeMessages.length === 0" class="message-empty" description="暂无聊天记录" />

            <div v-for="msg in activeMessages" :key="msg.id" class="message-row" :class="msg.role">
              <div class="avatar">
                {{ msg.role === "user" ? "我" : "AI" }}
              </div>
              <div class="bubble-wrap">
                <div v-if="msg.id === editingId" class="msg-edit">
                  <TextArea ref="editInputRef" v-model:value="editingContent" :auto-size="{ minRows: 2, maxRows: 8 }"
                    :bordered="false" :disabled="sending" placeholder="编辑消息内容" @press-enter="onEditPressEnter" />
                  <div class="msg-edit-actions">
                    <!-- <span class="msg-edit-hint">Enter 发送，Shift + Enter 换行</span> -->
                    <Button :disabled="sending" @click="cancelEdit">取消</Button>
                    <Button :loading="sending" type="primary" @click="confirmEdit">
                      发送
                    </Button>
                  </div>
                </div>
                <div v-else class="bubble" :class="{
                  typing:
                    !msg.content &&
                    sending &&
                    msg.role === 'assistant' &&
                    msg.id === streamingMessageId,
                }">
                  <div v-if="msg.fileList?.length" class="msg-attachments">
                    <div v-for="file in msg.fileList" :key="file.id" class="msg-attachment">
                      <img v-if="isImageAttachment(file) && file.url" :alt="file.name" :src="file.url"
                        class="msg-attachment-image" />
                      <div v-else class="msg-attachment-file">
                        <component :is="getFileIcon(file.name).icon" :style="{ color: getFileIcon(file.name).color }" />
                        <span>{{ file.name }}</span>
                      </div>
                    </div>
                  </div>
                  <div v-if="msg.content" class="msg-content">
                    {{ msg.content }}
                  </div>
                  <div v-else-if="
                    sending &&
                    msg.role === 'assistant' &&
                    msg.id === streamingMessageId
                  " class="msg-content">
                    正在回复…
                  </div>
                </div>
                <div class="msg-time">{{ msg.time }}</div>
                <div v-if="msg.role === 'user' && msg.id !== editingId" class="msg-actions">
                  <Tooltip :title="msg.id === copiedId ? '已复制' : '复制'">
                    <Button :disabled="sending" class="msg-copy-btn" :class="{ copied: msg.id === copiedId }"
                      size="small" type="text" @click="copyMessage(msg)">
                      <template #icon>
                        <CheckOutlined v-if="msg.id === copiedId" />
                        <CopyOutlined v-else />
                      </template>
                    </Button>
                  </Tooltip>
                  <Tooltip title="修改">
                    <Button :disabled="sending" size="small" type="text" @click="editMessage(msg)">
                      <template #icon>
                        <EditOutlined />
                      </template>
                    </Button>
                  </Tooltip>
                </div>
              </div>
            </div>

          </div>

          <footer class="composer">
            <div class="input-box">
              <div v-if="pendingAttachments.length > 0" class="attachment-list">
                <div v-for="file in pendingAttachments" :key="file.id" class="attachment-chip"
                  :title="`${file.name}（${formatSize(file.size)}）`">
                  <img v-if="isImageAttachment(file) && file.url" :alt="file.name" :src="file.url"
                    class="attachment-chip-preview" />
                  <component :is="getFileIcon(file.name).icon" v-else class="attachment-chip-icon"
                    :style="{ color: getFileIcon(file.name).color }" />
                  <span class="attachment-chip-name">{{ file.name }}</span>
                  <span class="attachment-chip-size">{{
                    formatSize(file.size)
                  }}</span>
                  <button class="attachment-chip-remove" type="button" @click="removeAttachment(file.id)">
                    <CloseOutlined />
                  </button>
                </div>
              </div>

              <TextArea ref="inputRef" v-model:value="input" :auto-size="{ minRows: 2, maxRows: 8 }" :bordered="false"
                :disabled="sending" placeholder="输入消息，Enter 发送，Shift + Enter 换行" @press-enter="onPressEnter" />

              <div class="input-toolbar">
                <div class="toolbar-left">
                  <Select v-model:value="selectedAgentId" class="agent-select" :bordered="false" :disabled="sending"
                    :loading="agentLoading" :options="agentSelectOptions" placeholder="选择智能体" />
                  <Tooltip :title="`上传附件，文本类附件会读取内容并拼入消息；最多 ${MAX_ATTACHMENTS} 个附件，单文件不超过 5MB`">
                    <Upload :before-upload="beforeUpload" :disabled="sending || readingFiles" :show-upload-list="false"
                      multiple>
                      <Button class="upload-btn" :loading="readingFiles" :disabled="sending" shape="circle">
                        <template #icon>
                          <PaperClipOutlined />
                        </template>
                      </Button>
                    </Upload>
                  </Tooltip>
                </div>
                <Tooltip placement="topRight" title="发送（Enter）">
                  <Button :disabled="!canSend" :loading="sending" class="send-btn" shape="circle" type="primary"
                    @click="sendMessage()">
                    <template #icon>
                      <SendOutlined />
                    </template>
                  </Button>
                </Tooltip>
              </div>
            </div>
            <!-- <div class="composer-hint">
              文本类附件会读取内容并拼入消息；最多 {{ MAX_ATTACHMENTS }} 个附件，单文件不超过 5MB
            </div> -->
          </footer>
        </template>

        <div v-else class="chat-empty">
          <Empty description="请选择或新建一个会话">
            <Button type="primary" @click="createSession">新建会话</Button>
          </Empty>
        </div>
      </section>
    </div>
  </Page>
</template>

<style scoped>
.chat-page {
  display: flex;
  height: 100%;
  overflow: hidden;
  background: hsl(var(--background));
  border: 1px solid hsl(var(--border));
  border-radius: 8px;
}

.session-panel {
  display: flex;
  flex-direction: column;
  width: 280px;
  border-right: 1px solid hsl(var(--border));
  background: hsl(var(--muted) / 35%);
}

.session-header {
  padding: 16px;
  border-bottom: 1px solid hsl(var(--border));
}

.session-list {
  flex: 1;
  overflow: auto;
  padding: 8px;
}

.session-empty {
  margin-top: 48px;
}

.session-item {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 10px 12px;
  margin-bottom: 4px;
  cursor: pointer;
  border-radius: 8px;
  transition: background-color 0.2s;
}

.session-item:hover {
  background: hsl(var(--accent));
}

.session-item.active {
  background: hsl(var(--primary) / 12%);
}

.session-icon {
  color: hsl(var(--primary));
  font-size: 16px;
}

.session-meta {
  flex: 1;
  min-width: 0;
}

.session-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
  color: hsl(var(--foreground));
}

.session-time {
  margin-top: 2px;
  font-size: 12px;
  color: hsl(var(--muted-foreground));
}

.session-rename-input {
  width: 100%;
}

.session-actions {
  display: flex;
  flex-shrink: 0;
  gap: 2px;
  opacity: 0;
}

.session-item:hover .session-actions,
.session-item.active .session-actions,
.session-item.editing .session-actions {
  opacity: 1;
}

.session-action {
  color: hsl(var(--muted-foreground));
}

.chat-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.chat-header {
  padding: 16px 20px;
  border-bottom: 1px solid hsl(var(--border));
}

.chat-title {
  font-size: 16px;
  font-weight: 600;
  color: hsl(var(--foreground));
}

.chat-subtitle {
  margin-top: 4px;
  font-size: 12px;
  color: hsl(var(--muted-foreground));
}

.session-load-tip {
  padding: 8px 0;
  font-size: 12px;
  color: hsl(var(--muted-foreground));
  text-align: center;
}

.session-load-tip.load-more-action {
  cursor: pointer;
}

.session-load-tip.load-more-action:hover {
  color: hsl(var(--primary));
}

.message-list {
  flex: 1;
  overflow: auto;
  padding: 20px;
  background: radial-gradient(circle at top right,
      hsl(var(--primary) / 6%),
      transparent 40%),
    hsl(var(--background));
}

.message-row {
  display: flex;
  gap: 12px;
  margin-bottom: 18px;
  max-width: 860px;
}

.message-row.user {
  margin-left: auto;
  flex-direction: row-reverse;
}

.avatar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  font-size: 12px;
  font-weight: 600;
  color: #fff;
  background: hsl(var(--primary));
}

.message-row.user .avatar {
  background: #64748b;
}

.bubble-wrap {
  max-width: min(78%, 640px);
}

.message-row.user .bubble-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}

.bubble {
  padding: 10px 14px;
  line-height: 1.6;
  word-break: break-word;
  border-radius: 12px;
  background: hsl(var(--accent));
  color: hsl(var(--foreground));
  box-shadow: 0 1px 2px rgb(0 0 0 / 4%);
}

.msg-content {
  white-space: pre-wrap;
}

.message-row.user .bubble {
  background: hsl(var(--primary));
  color: #fff;
  border-bottom-right-radius: 4px;
}

.message-row.assistant .bubble {
  border-bottom-left-radius: 4px;
}

.bubble.typing {
  color: hsl(var(--muted-foreground));
}

.msg-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.msg-attachments+.msg-content {
  margin-top: 8px;
}

.msg-attachment-image {
  display: block;
  max-width: 220px;
  max-height: 160px;
  object-fit: cover;
  border-radius: 8px;
}

.msg-attachment-file {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgb(255 255 255 / 16%);
  font-size: 12px;
}

.message-row.assistant .msg-attachment-file {
  background: hsl(var(--background));
}

.msg-time {
  margin-top: 4px;
  font-size: 12px;
  color: hsl(var(--muted-foreground));
}

.msg-actions {
  display: flex;
  gap: 2px;
  margin-top: 2px;
  opacity: 0;
  transition: opacity 0.2s;
}

/* 消息内联编辑框 */
.msg-edit {
  width: 520px;
  max-width: 100%;
  padding: 6px 12px 10px;
  border: 1px solid hsl(var(--primary) / 50%);
  border-radius: 12px;
  background: hsl(var(--background));
  box-shadow: 0 2px 10px rgb(0 0 0 / 6%);
  transition:
    border-color 0.2s,
    box-shadow 0.2s;
}

.msg-edit:focus-within {
  border-color: hsl(var(--primary) / 70%);
  box-shadow: 0 0 0 3px hsl(var(--primary) / 12%);
}

.msg-edit :deep(.ant-input) {
  padding: 8px 4px;
  font-size: 14px;
  background: transparent;
  resize: none;
}

.msg-edit-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
  margin-top: 4px;
}

.msg-edit-hint {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: hsl(var(--muted-foreground));
}

.message-row:hover .msg-actions {
  opacity: 1;
}

.msg-actions .msg-copy-btn.copied {
  color: hsl(var(--primary));
}

.msg-actions :deep(.ant-btn) {
  width: 24px;
  height: 24px;
  padding: 0;
  color: hsl(var(--muted-foreground));
}

.msg-actions :deep(.ant-btn:hover) {
  color: hsl(var(--primary));
}

.composer {
  padding: 12px 20px 16px;
  border-top: 1px solid hsl(var(--border));
  background: hsl(var(--background));
}

/* 输入区：文本框 + 工具栏集成在同一个容器内 */
.input-box {
  padding: 6px 12px 10px;
  border: 1px solid hsl(var(--border));
  border-radius: 16px;
  background: hsl(var(--background));
  box-shadow: 0 2px 10px rgb(0 0 0 / 4%);
  transition:
    border-color 0.2s,
    box-shadow 0.2s;
}

.input-box:focus-within {
  border-color: hsl(var(--primary) / 60%);
  box-shadow: 0 0 0 3px hsl(var(--primary) / 10%);
}

.input-box :deep(.ant-input) {
  padding: 8px 4px;
  font-size: 14px;
  background: transparent;
  resize: none;
}

.input-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.toolbar-left {
  display: flex;
  flex: 1;
  gap: 8px;
  align-items: center;
  min-width: 0;
}

.agent-select {
  flex-shrink: 0;
  width: 150px;
}

.agent-select:deep(.ant-select-selector) {
  padding: 0 8px !important;
  font-size: 13px;
  background: hsl(var(--muted) / 45%) !important;
  border-radius: 999px !important;
}

.upload-btn {
  color: hsl(var(--muted-foreground));
}

.upload-btn:not(:disabled):hover {
  color: hsl(var(--primary));
  background: hsl(var(--accent));
}

.send-btn {
  flex-shrink: 0;
  width: 36px;
  height: 36px;
}

.send-btn:disabled {
  color: hsl(var(--muted-foreground) / 70%) !important;
  background: hsl(var(--muted)) !important;
  border-color: transparent !important;
  box-shadow: none;
}

.send-btn:not(:disabled) {
  box-shadow: 0 2px 8px hsl(var(--primary) / 35%);
}

.composer-hint {
  margin-top: 6px;
  padding-left: 4px;
  font-size: 12px;
  color: hsl(var(--muted-foreground));
  text-align: center;
}

.attachment-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.attachment-chip {
  display: inline-flex;
  max-width: 240px;
  gap: 6px;
  align-items: center;
  padding: 4px 8px 4px 6px;
  border: 1px solid hsl(var(--border));
  border-radius: 999px;
  background: hsl(var(--muted) / 35%);
}

.attachment-chip-preview {
  width: 22px;
  height: 22px;
  object-fit: cover;
  border-radius: 50%;
  flex-shrink: 0;
}

.attachment-chip-icon {
  flex-shrink: 0;
  color: hsl(var(--primary));
  font-size: 13px;
}

.attachment-chip-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: hsl(var(--foreground));
}

.attachment-chip-size {
  flex-shrink: 0;
  font-size: 11px;
  color: hsl(var(--muted-foreground));
}

.attachment-chip-remove {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: hsl(var(--muted-foreground));
  cursor: pointer;
}

.attachment-chip-remove:hover {
  background: hsl(var(--accent));
  color: hsl(var(--foreground));
}

.chat-empty {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
}
</style>
