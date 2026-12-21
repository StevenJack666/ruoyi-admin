import type { SendDTO } from './model';

import { requestClient } from '#/api/request';

/** 发送聊天消息（保留原普通请求，兼容非流式场景） */
export function chatSend(data: SendDTO) {
  return requestClient.post('/chat/send', data);
}

export interface ChatStreamOptions {
  signal?: AbortSignal;
  onMessage?: (chunk: string, fullContent: string) => void;
  onDone?: (fullContent: string) => void;
  onThinking?: (chunk: string) => void;
}

/** 从一帧数据中提取文本增量，兼容纯文本 / 常见 JSON 字段 / OpenAI choices */
function extractDelta(payload: unknown): string | undefined {
  if (payload == null) return undefined;
  if (typeof payload === 'string') return payload;

  if (Array.isArray(payload)) {
    for (const item of payload) {
      const text = extractDelta(item);
      if (text) return text;
    }
    return undefined;
  }

  if (typeof payload === 'object') {
    const obj = payload as Record<string, any>;

    if (obj.error) {
      throw new Error(
        typeof obj.error === 'string'
          ? obj.error
          : obj.error.message || '对话服务返回错误',
      );
    }

    if (obj.code != null && ![0, 200, '0', '200'].includes(obj.code)) {
      throw new Error(obj.msg || obj.message || '对话失败');
    }

    if (
      obj.done === true ||
      obj.type === 'done' ||
      obj.event === '[DONE]' ||
      obj.event === 'done'
    ) {
      return undefined;
    }

    if (Array.isArray(obj.choices)) {
      const choice = obj.choices[0];
      const text = extractDelta(
        choice?.delta ?? choice?.message ?? choice?.text,
      );
      if (text) return text;
    }

    for (const key of [
      'delta',
      'content',
      'text',
      'message',
      'result',
      'answer',
      'data',
    ]) {
      if (key in obj) {
        const text = extractDelta(obj[key]);
        if (text) return text;
      }
    }
  }

  return undefined;
}

/** 流式发送聊天消息，返回完整回复内容 */
export async function chatSendStream(
  data: SendDTO,
  options: ChatStreamOptions = {},
): Promise<string> {
  let buffer = '';
  let fullContent = '';
  let ended = false;

  const finish = () => {
    if (ended) return;
    ended = true;
    options.onDone?.(fullContent);
  };

  const emit = (chunk: string) => {
    if (!chunk) return;
    fullContent += chunk;
    options.onMessage?.(chunk, fullContent);
  };

  const handlePayload = (raw: string) => {
    if (!raw) return;

    let payload = raw;
    if (payload.startsWith('-_wrap_-')) {
      payload = '\n' + payload.slice('-_wrap_-'.length);
    }

    if (payload.trim() === '[DONE]') {
      finish();
      return;
    }

    const trimmed = payload.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      let json: unknown;
      try {
        json = JSON.parse(trimmed);
      } catch {
        emit(payload);
        return;
      }

      if (
        json &&
        typeof json === 'object' &&
        ((json as any).done === true ||
          (json as any).type === 'done' ||
          (json as any).event === '[DONE]')
      ) {
        finish();
        return;
      }

      const chunk = extractDelta(json);
      if (chunk) emit(chunk);
      return;
    }

    emit(payload);
  };

  const handleEvent = (part: string) => {
    const lines = part.split(/\r?\n/);
    let eventName = '';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }

    const data = dataLines.join('\n');

    if (eventName === '[START]') return;
    if (eventName === '[DONE]') {
      finish();
      return;
    }
    if (eventName === '[ERROR]') {
      throw new Error(data || '对话失败');
    }
    if (eventName === '[THINKING]') {
      options.onThinking?.(data);
      return;
    }
    if (eventName === '[AUDIO]' || eventName === '[STATE_CHANGED]') return;

    // 返回的不是标准 SSE 帧，例如后端直接返回了一段 JSON
    if (!data && !eventName) {
      const raw = lines
        .filter((line) => line.trim() && !line.startsWith(':'))
        .join('\n')
        .trim();
      if (raw) handlePayload(raw);
      return;
    }

    if (!data) {
      if (eventName.toLowerCase() === 'done') finish();
      return;
    }

    handlePayload(data);
  };

  await requestClient.postSSE('/chat/send', data, {
    // 关键：SSE 模块不会继承 axios 默认 Content-Type
    headers: {
      'Content-Type': 'application/json',
    },
    signal: options.signal,
    onMessage: (rawChunk) => {
      if (ended) return;
      buffer += rawChunk;
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        handleEvent(part);
      }
    },
    onEnd: () => {
      if (buffer.trim()) {
        handleEvent(buffer);
        buffer = '';
      }
      finish();
    },
  });

  return fullContent;
}

/**
 * 上传聊天附件
 */
export function uploadFile(fileList: File[]) {
  const formData = new FormData();
  fileList.forEach((file) => {
    formData.append('fileList', file);
  });
  return requestClient.post('/chat/upload', formData, {
    timeout: 60_000,
  });
}
